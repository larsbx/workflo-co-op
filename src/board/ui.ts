// The board's DOM. State in one immutable record, replaced on each change;
// render() draws all of it. What to show comes from model.ts; what the ledger
// allows comes from the host (host.ts). Nothing here decides a lifecycle move.

import * as M from "./model";
import * as H from "./host";

type Mode = "table" | "kanban";
type Menu = { taskId: string; items: M.MenuItem[] } | null;
type State = Readonly<{
  me: string | null;
  signer: { pair: CryptoKeyPair; keyId: string } | null;
  enrolled: "enrolled" | "pending" | "none";
  projects: H.Project[];
  scope: H.Scope | null;
  view: M.View | null;
  live: boolean;
  mode: Mode;
  filter: M.Filter;
  collapsed: ReadonlySet<string>;
  open: string | null;
  menu: Menu;
  busy: boolean;
  adding: boolean;
  message: { text: string; error: boolean } | null;
}>;

let state: State = {
  me: null,
  signer: null,
  enrolled: "none",
  projects: [],
  scope: null,
  view: null,
  live: false,
  mode: "table",
  filter: { text: "", states: [] },
  collapsed: new Set(),
  open: null,
  menu: null,
  busy: false,
  adding: false,
  message: null,
};
let root: HTMLElement;
let unfollow: (() => void) | null = null;

// What someone is typing into the add-item fields. Kept out of `state` so a
// feed frame's re-render puts it back instead of wiping it.
const draft = { title: "", date: "", description: "", quick: "" };
type DraftKey = keyof typeof draft;
const drafted = (key: DraftKey, attrs: Attrs = {}) =>
  ({ ...attrs, dataset: { keep: key }, value: draft[key], oninput: (e: Event) => (draft[key] = (e.target as HTMLInputElement).value) });

const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  render();
};

// -- a tiny element helper ----------------------------------------------------

type Attrs = Record<string, unknown>;
type Child = Node | string | null | undefined | false;
function h(tag: string, attrs: Attrs = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k in el && typeof v !== "string") (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  el.append(...(children.filter((c) => c != null && c !== false) as (Node | string)[]));
  return el;
}

const date = (ms: number | null, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium" }) =>
  ms == null ? "" : new Intl.DateTimeFormat(undefined, opts).format(ms);
const pill = (s: M.State, attrs: Attrs = {}) =>
  h("span", { class: `pill tone-${M.status[s].tone}`, ...attrs }, M.status[s].label);

// -- actions --------------------------------------------------------------------

async function run(what: () => Promise<{ global_seq: number }>): Promise<boolean> {
  if (state.busy) return false;
  set({ busy: true, menu: null, message: { text: "Signing…", error: false } });
  try {
    const r = await what();
    set({ busy: false, message: { text: `Recorded on the ledger at #${r.global_seq}.`, error: false } });
    return true;
  } catch (e) {
    set({ busy: false, message: { text: (e as Error).message, error: true } });
    return false;
  }
}

const canSign = () => state.signer && state.enrolled === "enrolled" && state.scope && !state.busy;

// Adding needs exactly what signing does: this browser's key enrolled under the
// person's operator grant for the board, the authority the ledger checks.
const notAllowed = "Adding items needs an operator grant on this board, with this browser's key enrolled.";

/** Add a task to the board's inbox. Returns whether the ledger recorded it. */
async function addItem(title: string, date: string, description: string) {
  const timing = M.dueTiming(date);
  if (!title.trim()) return set({ message: { text: "An item needs a title.", error: true } }), false;
  if (!timing) return set({ message: { text: "That due date isn't a date.", error: true } }), false;
  if (!canSign()) return set({ message: { text: notAllowed, error: true } }), false;
  const task_id = M.newTaskId(title, Object.keys(state.view!.tasks));
  return run(() =>
    H.createTask(state.scope!, state.signer!, {
      task_id,
      title: title.trim(),
      timing,
      ...(description.trim() ? { description: description.trim() } : {}),
    }),
  );
}

async function submitNewItem(e: Event) {
  e.preventDefault();
  if (await addItem(draft.title, draft.date, draft.description)) {
    Object.assign(draft, { title: "", date: "", description: "" });
    set({ adding: false });
  }
}

async function quickAdd(e: Event) {
  e.preventDefault();
  if (await addItem(draft.quick, "", "")) {
    draft.quick = "";
    render();
  }
}

async function openMenu(taskId: string) {
  if (state.menu?.taskId === taskId) return set({ menu: null });
  const { step, others } = await H.steps(taskId, state.view!, state.me!, state.signer?.keyId ?? null);
  set({ menu: { taskId, items: M.statusMenu(step, others) } });
}

function choose(taskId: string, item: M.MenuItem) {
  if (item.kind === "open") return window.open(H.hostAppUrl(state.scope!), "_blank");
  if (item.kind !== "act" || !canSign()) return;
  const t = state.view!.tasks[taskId];
  const reason = item.question ? prompt(item.question)?.trim() : undefined;
  if (item.question && !reason) return;
  const fields = { ...item.fields, ...(reason ? { reason } : {}) };
  run(() => H.act(state.scope!, state.signer!, item.action, taskId, fields, { expected_version: t.version }));
}

async function selectProject(p: H.Project) {
  unfollow?.();
  const scope = { chapter: p.chapter_id, tenant: p.tenant_id, project: p.project_id };
  history.replaceState(null, "", `?${new URLSearchParams(scope)}`);
  set({ scope, view: await H.emptyView(), live: false, open: null, menu: null, message: null });
  if (state.signer) set({ enrolled: await H.enrolment(scope, state.signer.keyId) });
  unfollow = H.follow(scope, (view) => set({ view }), (live) => set({ live }));
}

// -- rendering --------------------------------------------------------------------

function sidebar() {
  const current = state.scope;
  return h(
    "nav",
    { class: "side" },
    h("a", { class: "brand", href: "/" }, h("span", { class: "logo" }), "Workflo"),
    h("p", { class: "side-label" }, "Boards"),
    ...state.projects.map((p) =>
      h(
        "button",
        {
          class: `board-link${current?.project === p.project_id && current?.tenant === p.tenant_id ? " active" : ""}`,
          onclick: () => selectProject(p),
        },
        p.name ?? p.project_id,
      ),
    ),
    state.projects.length === 0 && h("p", { class: "muted small" }, "No boards you can read yet."),
  );
}

function toolbar() {
  const toggle = (s: M.State) => {
    const states = state.filter.states.includes(s)
      ? state.filter.states.filter((x) => x !== s)
      : [...state.filter.states, s];
    set({ filter: { ...state.filter, states } });
  };
  return h(
    "div",
    { class: "toolbar" },
    h(
      "button",
      {
        class: "primary new-item",
        disabled: !canSign(),
        title: canSign() ? "" : notAllowed,
        "aria-expanded": String(state.adding),
        onclick: () => set({ adding: !state.adding }),
      },
      "New item",
    ),
    h(
      "div",
      { class: "tabs", role: "tablist" },
      ...(["table", "kanban"] as const).map((m) =>
        h("button", { role: "tab", "aria-selected": String(state.mode === m), onclick: () => set({ mode: m }) }, m === "table" ? "Table" : "Kanban"),
      ),
    ),
    h("input", {
      type: "search",
      placeholder: "Search items",
      dataset: { keep: "search" },
      value: state.filter.text,
      oninput: (e: Event) => set({ filter: { ...state.filter, text: (e.target as HTMLInputElement).value } }),
    }),
    h(
      "div",
      { class: "chips" },
      ...M.STATES.map((s) =>
        pill(s, {
          role: "button",
          tabindex: "0",
          class: `pill chip tone-${M.status[s].tone}${state.filter.states.includes(s) ? " on" : ""}`,
          onclick: () => toggle(s),
        }),
      ),
    ),
  );
}

function statusCell(r: M.Row) {
  const menu = state.menu?.taskId === r.id ? state.menu : null;
  return h(
    "div",
    { class: "status-cell" },
    h("button", { class: `pill tone-${M.status[r.state].tone} wide`, onclick: () => openMenu(r.id), "aria-haspopup": "menu" }, M.status[r.state].label),
    menu &&
      h(
        "div",
        { class: "menu", role: "menu" },
        ...(menu.items.length
          ? menu.items.map((item) =>
              item.kind === "wait"
                ? h("p", { class: "menu-note" }, item.label)
                : h(
                    "button",
                    { role: "menuitem", disabled: item.kind === "act" && !canSign(), onclick: () => choose(r.id, item) },
                    item.label,
                  ),
            )
          : [h("p", { class: "menu-note" }, "Nothing more to do: this item is finished.")]),
        !canSign() && menu.items.some((i) => i.kind === "act") && h("p", { class: "menu-note" }, "Enrol this browser to sign moves."),
      ),
  );
}

const todoCell = ({ done, total }: M.Row["todos"]) =>
  total === 0
    ? h("span", { class: "muted" }, "—")
    : h(
        "span",
        { class: "todo-meter", title: `${done} of ${total} done` },
        h("span", { class: "bar" }, h("span", { style: `width:${(100 * done) / total}%` })),
        `${done}/${total}`,
      );

function batteryBar(rows: M.Row[]) {
  const total = rows.length || 1;
  return h(
    "div",
    { class: "battery", "aria-label": "Status mix" },
    ...M.battery(rows).map(({ state: s, count }) =>
      h("span", { class: `tone-${M.status[s].tone}`, style: `flex:${count / total}`, title: `${M.status[s].label}: ${count}` }),
    ),
  );
}

function newItemForm() {
  if (!state.adding) return null;
  return h(
    "form",
    { class: "new-item-form", "aria-label": "New item", onsubmit: submitNewItem },
    h("label", {}, "Title", h("input", drafted("title", { name: "title", required: true, placeholder: "What needs doing?" }))),
    h("label", {}, "Due", h("input", drafted("date", { name: "date", type: "date" }))),
    h("label", { class: "wide" }, "Description", h("textarea", drafted("description", { name: "description", rows: 2 }))),
    h(
      "div",
      { class: "actions" },
      h("button", { class: "primary", type: "submit", disabled: !canSign() }, "Add to board"),
      h("button", { type: "button", onclick: () => set({ adding: false }) }, "Cancel"),
    ),
    h("p", { class: "muted small wide" }, "It's added to Other tasks as New. Governance still has to define what done means before it can be queued."),
  );
}

const quickAddRow = () =>
  h(
    "tfoot",
    {},
    h(
      "tr",
      {},
      h(
        "td",
        { colspan: "6" },
        h("form", { class: "quick-add", onsubmit: quickAdd }, h("input", drafted("quick", { name: "quick", placeholder: "+ Add item", "aria-label": "Add item" }))),
      ),
    ),
  );

const HEAD = ["Item", "Status", "Due", "Todos", "Started by", "Updated"];

function groupTable(g: M.Group, i: number) {
  const rows = g.rows.filter((r) => M.matches(r, state.filter));
  const collapsed = state.collapsed.has(g.key);
  const flip = () => {
    const next = new Set(state.collapsed);
    collapsed ? next.delete(g.key) : next.add(g.key);
    set({ collapsed: next });
  };
  return h(
    "section",
    { class: `group accent-${i % 6}` },
    h(
      "header",
      {},
      h("button", { class: "caret", "aria-expanded": String(!collapsed), onclick: flip }, collapsed ? "▸" : "▾"),
      h("h2", {}, g.name),
      h("span", { class: "muted small" }, `${rows.length} item${rows.length === 1 ? "" : "s"}`),
    ),
    !collapsed &&
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, ...HEAD.map((c) => h("th", {}, c)))),
        h(
          "tbody",
          {},
          ...rows.map((r) =>
            h(
              "tr",
              { dataset: { id: r.id } },
              h("td", {}, h("div", { class: "item" }, h("button", { class: "link", onclick: () => set({ open: r.id }) }, r.title), h("span", { class: "muted small" }, r.id))),
              h("td", {}, statusCell(r)),
              h("td", {}, date(r.due_ms)),
              h("td", {}, todoCell(r.todos)),
              h("td", {}, r.startedBy ?? h("span", { class: "muted" }, "—")),
              h("td", { class: "muted" }, date(r.updated_ms, { dateStyle: "short", timeStyle: "short" })),
            ),
          ),
        ),
        g.key === M.OTHER && canSign() && quickAddRow(),
      ),
    !collapsed && batteryBar(rows),
  );
}

function incoming() {
  const items = M.newItems(state.view!);
  if (!items.length) return null;
  const decide = (id: string, d: Parameters<typeof H.decide>[3]) =>
    canSign() && run(() => H.decide(state.scope!, state.signer!, id, d));
  return h(
    "section",
    { class: "group incoming" },
    h("header", {}, h("h2", {}, "Suggested items"), h("span", { class: "muted small" }, "Accept one to add it to the board")),
    ...items.map((s) =>
      h(
        "div",
        { class: "suggestion" },
        h("div", {}, h("strong", {}, s.change.title ?? "Untitled"), h("p", { class: "muted small" }, `Suggested by ${s.principal_id ?? "someone"}`)),
        h("div", { class: "actions" },
          h("button", { class: "primary", disabled: !canSign(), onclick: () => decide(s.id, { decision: "accept" }) }, "Accept"),
          h("button", {
            disabled: !canSign(),
            onclick: () => {
              const reason = prompt("Why decline? The reason is recorded on the ledger.")?.trim();
              if (reason) decide(s.id, { decision: "decline", reason });
            },
          }, "Decline"),
        ),
      ),
    ),
  );
}

function kanban(rows: M.Row[]) {
  return h(
    "div",
    { class: "kanban" },
    ...M.columns(rows.filter((r) => M.matches(r, state.filter))).map(({ state: s, rows }) =>
      h(
        "section",
        { class: `lane tone-${M.status[s].tone}` },
        h("header", {}, M.status[s].label, h("span", {}, String(rows.length))),
        ...rows.map((r) =>
          h("article", { class: "card", onclick: () => set({ open: r.id }) },
            h("strong", {}, r.title),
            h("div", { class: "card-meta" }, r.due_ms ? `Due ${date(r.due_ms)}` : "", todoCell(r.todos)),
          ),
        ),
      ),
    ),
  );
}

function panel() {
  const id = state.open;
  const t = id && state.view?.tasks[id];
  if (!id || !t) return null;
  const todos = (t.todos ?? []).filter((x) => x.state !== "dropped");
  const live = !["completed", "cancelled"].includes(t.state);

  const addTodo = async (e: Event) => {
    e.preventDefault();
    const input = (e.target as HTMLFormElement).elements.namedItem("title") as HTMLInputElement;
    const title = input.value.trim();
    if (!title || !canSign()) return;
    const todo_id = await H.newTodoId(title, t.todos ?? []);
    run(() => H.act(state.scope!, state.signer!, "add_todo", id, { todo_id, title, depends_on: [] }));
  };
  const blocked = (x: M.Todo) => x.depends_on.some((d) => todos.some((y) => y.id === d && y.state === "open"));

  return h(
    "aside",
    { class: "panel", "aria-label": "Item details" },
    h("button", { class: "close", onclick: () => set({ open: null }), "aria-label": "Close" }, "×"),
    h("p", { class: "muted small" }, id),
    h("h2", {}, t.title),
    pill(t.state),
    t.description && h("p", {}, t.description),
    h("dl", {},
      h("dt", {}, "Due"), h("dd", {}, date(t.timing?.due_ms ?? null) || "—"),
      h("dt", {}, "Started by"), h("dd", {}, t.started_by ?? "—"),
    ),
    h("h3", {}, "Subitems"),
    h(
      "ul",
      { class: "todos" },
      ...todos.map((x) =>
        h("li", { class: x.state },
          h("span", {}, x.title),
          x.state === "open" && live
            ? h("button", {
                disabled: !canSign() || blocked(x),
                title: blocked(x) ? "Waiting on another subitem" : "",
                onclick: () => run(() => H.act(state.scope!, state.signer!, "complete_todo", id, { todo_id: x.id }, { expected_todo_version: x.version })),
              }, "Done")
            : h("span", { class: "muted small" }, x.state === "completed" ? "Done" : ""),
        ),
      ),
    ),
    live && h("form", { class: "add", onsubmit: addTodo }, h("input", { name: "title", placeholder: "Add a subitem", disabled: !canSign() }), h("button", { disabled: !canSign() }, "Add")),
    h("p", {}, h("a", { href: H.hostAppUrl(state.scope!), target: "_blank" }, "Open in the task host ↗")),
  );
}

function banner() {
  if (!state.me) return h("div", { class: "banner" }, "Sign in to see your boards. ", h("a", { href: H.signInUrl() }, "Sign in"));
  if (!state.signer) return h("div", { class: "banner" }, "This browser can't hold a signing key, so you can read boards but not move items.");
  if (state.scope && state.enrolled !== "enrolled")
    return h(
      "div",
      { class: "banner" },
      `This browser's key ${state.signer.keyId} ${state.enrolled === "pending" ? "is waiting for approval" : "isn't enrolled for this board"}. `,
      h("a", { href: H.hostAppUrl(state.scope), target: "_blank" }, "Enrol it in the task host"),
    );
  return null;
}

function render() {
  const groups = state.view ? M.groups(state.view) : [];
  const rows = groups.flatMap((g) => g.rows);
  const name = state.projects.find((p) => p.project_id === state.scope?.project && p.tenant_id === state.scope?.tenant)?.name ?? state.scope?.project;

  // Whole-tree renders would drop focus mid-typing: put it back by key.
  const active = document.activeElement as HTMLInputElement | null;
  const keep = active?.dataset?.keep;
  const caret = keep ? active!.selectionStart : null;

  root.replaceChildren(
    sidebar(),
    h(
      "main",
      { class: "workspace" },
      h(
        "header",
        { class: "top" },
        h("h1", {}, name ?? "Workflo"),
        h("span", { class: `live ${state.live ? "on" : ""}` }, state.live ? "Live" : state.scope ? "Connecting…" : ""),
        h("span", { class: "who muted small" }, state.me ? `Signed in as ${state.me}` : ""),
      ),
      banner(),
      state.message && h("p", { class: `status ${state.message.error ? "error" : ""}`, role: "status" }, state.message.text),
      state.scope && state.view && toolbar(),
      state.scope && state.view && newItemForm(),
      state.scope && state.view && incoming(),
      state.scope && state.view && (state.mode === "table" ? h("div", {}, ...groups.map(groupTable)) : kanban(rows)),
      state.scope && state.view && rows.length === 0 && h("p", { class: "empty" }, "No items yet. Add one, accept a suggestion or run a workflow."),
      !state.scope && state.me && h("p", { class: "empty" }, "Choose a board on the left."),
    ),
    ...[panel()].filter((x): x is HTMLElement => x !== null),
  );

  const again = keep ? root.querySelector<HTMLInputElement>(`[data-keep="${keep}"]`) : null;
  if (again) {
    again.focus();
    if (caret != null) again.setSelectionRange(caret, caret);
  }
}

export async function start(el: HTMLElement) {
  root = el;
  render();
  const me = await H.session().catch(() => null);
  if (!me) return set({ me: null });
  set({ me, signer: await H.deviceKey(), projects: await H.projects().catch(() => []) });

  const q = new URLSearchParams(location.search);
  const wanted = state.projects.find((p) => p.chapter_id === q.get("chapter") && p.tenant_id === q.get("tenant") && p.project_id === q.get("project"));
  if (wanted ?? state.projects[0]) selectProject((wanted ?? state.projects[0])!);
}
