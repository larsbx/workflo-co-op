// The biz-kit task host, as the board sees it. The only module that touches
// the network or the host's own browser code.
//
// Workflo is served from the same origin as the task host (a reverse proxy in
// production, Vite's proxy in development: astro.config.mjs). That is what lets
// it use the host's sign-in cookie, and import the host's own client modules at
// runtime instead of copying them: one implementation of the feed view, the
// lifecycle's next step, CBOR decoding and device signing.
//
// Signing discipline (the host's own): decode what the server prepared, refuse
// unless it is exactly the command asked for, then sign with this browser's
// non-extractable device key. The ledger admits it only under the person's grant.

import type { View, Step, OtherStep } from "./model";

export type Scope = { chapter: string; tenant: string; project: string };
export type Project = { chapter_id: string; tenant_id: string; project_id: string; name: string | null };
type Pair = CryptoKeyPair;

// Runtime modules served by the task host at /app (biz-kit apps/task_host/priv/static/app).
const hostModule = (name: string) => import(/* @vite-ignore */ `/app/${name}.js`);
const libs = Promise.all([hostModule("view"), hostModule("device"), hostModule("cbor")]).then(
  ([view, device, cbor]) => ({ view, device, cbor }),
);

// The command type each lifecycle action prepares (mirrors the host's app.js).
const stepTypes: Readonly<Record<string, string>> = {
  propose: "TaskProposedV1",
  acknowledge_sop: "TaskSOPAcknowledgedV1",
  queue: "TaskQueuedV1",
  ready: "TaskReadyV1",
  start: "TaskStartedV1",
  complete: "TaskCompletedV1",
  cancel: "TaskCancelledV1",
  reopen: "TaskReopenedV1",
  add_todo: "TaskTodoAddedV1",
  complete_todo: "TaskTodoCompletedV1",
  drop_todo: "TaskTodoDroppedV1",
};

const enc = encodeURIComponent;
export const projectPath = ({ chapter, tenant, project }: Scope) =>
  `/api/v1/chapters/${enc(chapter)}/tenants/${enc(tenant)}/projects/${enc(project)}`;

/** The full task host page for this project: for steps the board can't take. */
export const hostAppUrl = ({ chapter, tenant, project }: Scope) =>
  `/app?${new URLSearchParams({ chapter, tenant, project })}`;

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as T;
}

const postJSON = <T>(path: string, body: unknown) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(
    (res) => json<T>(res),
  );

/** The signed-in principal, or null. */
export const session = async (): Promise<string | null> => {
  const res = await fetch("/auth/me");
  return res.ok ? ((await res.json()).principal ?? null) : null;
};

export const signInUrl = (provider = "workos") => `/auth/${enc(provider)}/login`;

export const projects = () =>
  fetch("/api/v1/projects?limit=200").then((res) => json<{ projects: Project[] }>(res)).then((r) => r.projects);

/** This browser's device key; it must be enrolled (in the task host) before the ledger accepts what it signs. */
export async function deviceKey(): Promise<{ pair: Pair; keyId: string } | null> {
  const { device } = await libs;
  try {
    const pair: Pair = await device.load();
    return { pair, keyId: device.keyId(await device.publicKey(pair)) };
  } catch {
    return null;
  }
}

/** Whether this device's key may sign for the person in this project: "enrolled", "pending" or "none". */
export const enrolment = (scope: Scope, keyId: string) =>
  fetch(`${projectPath(scope)}/devices/${enc(keyId)}`)
    .then((res) => json<{ status: "enrolled" | "pending" | "none" }>(res))
    .then((r) => r.status)
    .catch(() => "none" as const);

export const emptyView = async (): Promise<View> => (await libs).view.emptyView();

/** What the host says comes next for a task, and the other moves open to it. */
export async function steps(taskId: string, view: View, me: string, keyId: string | null) {
  const { view: v } = await libs;
  return {
    step: v.nextStep(taskId, view, me, keyId) as Step,
    others: v.otherSteps(taskId, view) as OtherStep[],
    todos: v.todoRows(view.tasks[taskId]) as Array<{ id: string; title: string; state: string; complete: boolean; drop: boolean }>,
  };
}

export const newTodoId = async (title: string, todos: unknown[]) => (await libs).view.newTodoId(title, todos) as string;

/**
 * Follow the project's change feed. Calls `onView` with each new view and
 * `onLive` as the connection comes and goes; reconnects with backoff from the
 * last frame seen. Returns a function that stops following.
 */
export function follow(scope: Scope, onView: (v: View) => void, onLive: (live: boolean) => void): () => void {
  let cursor = 0;
  let backoff = 1000;
  let feed: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let view: View | null = null;

  const open = async () => {
    const { view: v } = await libs;
    view ??= v.emptyView();
    if (stopped) return;
    const f = (feed = new EventSource(`${projectPath(scope)}/feed?cursor=${cursor}`));

    f.addEventListener("changes", (event) => {
      view = v.applyFrame(view, JSON.parse((event as MessageEvent).data));
      cursor = Number((event as MessageEvent).lastEventId);
      backoff = 1000;
      onView(view!);
    });
    f.onopen = () => onLive(true);
    const lost = () => {
      f.close();
      onLive(false);
      view = v.emptyView();
      cursor = 0;
      onView(view!);
      if (!stopped) timer = setTimeout(open, backoff);
      backoff = Math.min(backoff * 2, 30_000);
    };
    f.addEventListener("revoked", lost);
    f.onerror = () => (f.readyState === EventSource.CLOSED ? lost() : onLive(false));
  };

  open();
  return () => {
    stopped = true;
    clearTimeout(timer);
    feed?.close();
  };
}

type Signer = { pair: Pair; keyId: string };
type Expected = { type: string; payload: Record<string, unknown> };

// Prepare, decode, check, sign, submit: the host's discipline, one command.
async function signed(scope: Scope, { pair, keyId }: Signer, body: Record<string, unknown>, expected: Expected) {
  const { view: v, device, cbor } = await libs;
  const prepared = await postJSON<{ id: string; signing_bytes: string }>(`${projectPath(scope)}/commands`, {
    ...body,
    key_id: keyId,
  });
  const bytes = v.base64url.decode(prepared.signing_bytes);
  if (!device.isExpectedCommand(cbor.decode(bytes), { keyId, ...expected })) {
    throw new Error("The server prepared a different command; nothing was signed.");
  }
  const signature = v.base64url.encode(await device.sign(pair, bytes));
  return postJSON<{ event_id: string; global_seq: number }>(`/api/v1/commands/${enc(prepared.id)}`, { signature });
}

/**
 * A lifecycle or todo move on a task. `seen` is what the person was looking at
 * and must sign but doesn't send: `expected_version` for a lifecycle move,
 * `expected_todo_version` for completing or dropping a todo. The server fills
 * them in; a task that changed since the click makes the check refuse.
 */
export const act = (
  scope: Scope,
  signer: Signer,
  action: string,
  taskId: string,
  fields: Record<string, unknown> = {},
  seen: Record<string, unknown> = {},
) =>
  signed(scope, signer, { action, task_id: taskId, ...fields }, {
    type: stepTypes[action],
    payload: { task_id: taskId, ...fields, ...seen },
  });

export type NewTask = { task_id: string; title: string; timing: { schedule: null; due_ms: number | null }; description?: string };

/**
 * Add a task to the board's inbox (`TaskCreatedV1`). The ledger admits it only
 * under the person's operator grant, with a free ID, a title and valid timing.
 */
export const createTask = (scope: Scope, signer: Signer, task: NewTask) =>
  signed(scope, signer, { action: "create", ...task }, { type: "TaskCreatedV1", payload: { ...task } });

/** Accept or decline a suggested new task. */
export const decide = (
  scope: Scope,
  signer: Signer,
  suggestionId: string,
  decision: { decision: "accept" } | { decision: "decline"; reason: string },
) =>
  signed(scope, signer, { ...decision, suggestion_event_id: suggestionId }, {
    type: decision.decision === "decline" ? "TaskSuggestionDeclinedV1" : "TaskCreatedV1",
    payload: { suggestion_event_id: suggestionId },
  });
