// The board, as pure functions of the task host's project view (the feed's
// entities: tasks, suggestions, workflows). Nothing here talks to the network
// or the DOM, so all of it is tested in tests/board.test.ts.
//
// A board is a lens on biz-kit's ledger, never a second copy of it. Status is
// the signed task lifecycle, so the status menu offers only the moves the host
// says are next (its `nextStep` and `otherSteps`); the board never edits state.

export const STATES = ["inbox", "proposed", "queued", "ready", "in_progress", "completed", "cancelled"] as const;
export type State = (typeof STATES)[number];

export const status: Readonly<Record<State, { label: string; tone: string }>> = {
  inbox: { label: "New", tone: "slate" },
  proposed: { label: "Proposed", tone: "violet" },
  queued: { label: "Queued", tone: "blue" },
  ready: { label: "Ready", tone: "teal" },
  in_progress: { label: "Working on it", tone: "amber" },
  completed: { label: "Done", tone: "green" },
  cancelled: { label: "Cancelled", tone: "rose" },
};

export type Todo = { id: string; title: string; depends_on: string[]; state: string; version: number };
export type Task = {
  state: State;
  title: string;
  version: number;
  description?: string | null;
  timing?: { schedule: unknown; due_ms: number | null } | null;
  started_by?: string | null;
  last_event_id?: string | null;
  blueprint?: { roadmap_key: string; workflow_id: string; definition_id: string; run_event_id: string } | null;
  todos?: Todo[];
};
export type Suggestion = {
  kind: string;
  status: string;
  principal_id?: string;
  task_id?: string;
  rationale?: string;
  change: { title?: string; description?: string; timing?: unknown };
};
export type View = {
  tasks: Record<string, Task>;
  suggestions: Record<string, Suggestion>;
  workflows: Record<string, { name?: string }>;
};

export type Row = {
  id: string;
  title: string;
  state: State;
  due_ms: number | null;
  todos: { done: number; total: number };
  startedBy: string | null;
  updated_ms: number | null;
};
export type Group = { key: string; name: string; rows: Row[] };

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** The timestamp a ULID encodes in its first 10 characters, or null. */
export function ulidTime(id: string | null | undefined): number | null {
  if (!id || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return null;
  return [...id.slice(0, 10)].reduce((ms, c) => ms * 32 + CROCKFORD.indexOf(c), 0);
}

export const row = (id: string, t: Task): Row => ({
  id,
  title: t.title,
  state: t.state,
  due_ms: t.timing?.due_ms ?? null,
  todos: {
    done: (t.todos ?? []).filter((x) => x.state === "completed").length,
    total: (t.todos ?? []).filter((x) => x.state !== "dropped").length,
  },
  startedBy: t.started_by ?? null,
  updated_ms: ulidTime(t.last_event_id),
});

const byId = (a: Row, b: Row) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** The group key of tasks no workflow made: where directly added items land. */
export const OTHER = "~other";

/** Tasks grouped by the workflow that made them, by name; ad-hoc tasks last. */
export function groups(view: View): Group[] {
  const keyOf = (t: Task) =>
    t.blueprint ? `${encodeURIComponent(t.blueprint.roadmap_key)}/${encodeURIComponent(t.blueprint.workflow_id)}` : OTHER;
  const nameOf = (key: string, t: Task) =>
    key === OTHER ? "Other tasks" : (view.workflows[key]?.name ?? t.blueprint!.workflow_id);

  const byKey = new Map<string, Group>();
  for (const [id, t] of Object.entries(view.tasks)) {
    const key = keyOf(t);
    const g = byKey.get(key) ?? { key, name: nameOf(key, t), rows: [] };
    byKey.set(key, { ...g, rows: [...g.rows, row(id, t)] });
  }

  return [...byKey.values()]
    .map((g) => ({ ...g, rows: [...g.rows].sort(byId) }))
    .sort((a, b) => (a.key === OTHER ? 1 : b.key === OTHER ? -1 : a.name.localeCompare(b.name)));
}

export type Filter = { text: string; states: readonly State[] };

export const matches = (r: Row, { text, states }: Filter) =>
  (states.length === 0 || states.includes(r.state)) &&
  `${r.title} ${r.id}`.toLowerCase().includes(text.trim().toLowerCase());

/** Kanban columns, one per lifecycle state in order, empty ones included. */
export const columns = (rows: readonly Row[]) =>
  STATES.map((state) => ({ state, rows: rows.filter((r) => r.state === state) }));

/** A group's state mix, in lifecycle order, for the summary bar. */
export const battery = (rows: readonly Row[]) =>
  columns(rows)
    .map(({ state, rows }) => ({ state, count: rows.length }))
    .filter((x) => x.count > 0);

// The host's `nextStep` result: an action to sign, something to wait for, or
// evidence to submit; `otherSteps` adds cancel or send-back.
export type Step =
  | { action: string; label: string; [field: string]: unknown }
  | { waiting: string; upload?: string }
  | { evidence: unknown; label: string; refused?: unknown }
  | null;
export type OtherStep = { action: string; label: string; question: string };

export type MenuItem =
  | { kind: "act"; action: string; label: string; fields: Record<string, unknown>; question?: string }
  | { kind: "wait"; label: string }
  | { kind: "open"; label: string };

/** What the status cell's menu offers: only moves the host says are next. */
export function statusMenu(step: Step, others: readonly OtherStep[]): MenuItem[] {
  const first: MenuItem[] = !step
    ? []
    : "action" in step
      ? [(({ action, label, ...fields }) => ({ kind: "act" as const, action, label, fields }))(step)]
      : "waiting" in step
        ? [
            { kind: "wait", label: `Waiting for ${step.waiting}` },
            ...(step.upload ? [{ kind: "open" as const, label: "Upload it in the task host" }] : []),
          ]
        : [{ kind: "open", label: "Submit evidence in the task host" }];

  return [
    ...first,
    ...others.map(({ action, label, question }) => ({ kind: "act" as const, action, label, fields: {}, question })),
  ];
}

/** Suggested new tasks waiting for a decision: the board's incoming items. */
export const newItems = (view: View) =>
  Object.entries(view.suggestions)
    .filter(([, s]) => s.kind === "create" && s.status === "pending")
    .map(([id, s]) => ({ id, ...s }));

/** What the task host accepts as a new task's ID: one stream-key segment. */
export const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** A new task's ID from its title: lower-case words joined by "-", unique among `taken`. */
export function newTaskId(title: string, taken: Iterable<string>): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56).replace(/-+$/, "") || "item";
  const used = new Set(taken);
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

export type Timing = { schedule: null; due_ms: number | null };

const localEndOfDay = (y: number, m: number, d: number) => new Date(y, m - 1, d, 23, 59, 59, 999).getTime();

/**
 * A due date as the ledger's timing: an empty date is unscheduled; `YYYY-MM-DD`
 * is due at the end of that day (local time by default). Anything else is null.
 */
export function dueTiming(date: string, endOfDay = localEndOfDay): Timing | null {
  if (date === "") return { schedule: null, due_ms: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return { schedule: null, due_ms: endOfDay(y, mo, d) };
}
