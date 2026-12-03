import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STATES,
  status,
  ulidTime,
  row,
  groups,
  matches,
  columns,
  battery,
  statusMenu,
  newItems,
  type View,
} from "../src/board/model.ts";

// A ULID whose first 10 characters encode 2026-12-03T12:00:00Z.
const at = (ms: number, tail = "0000000000000000") => {
  const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let s = "";
  for (let n = ms, i = 0; i < 10; i++, n = Math.floor(n / 32)) s = crockford[n % 32] + s;
  return s + tail;
};
const noon = Date.UTC(2026, 11, 3, 12);

const view: View = {
  tasks: {
    "run1-quote": {
      state: "in_progress",
      title: "Quote the pallet order",
      version: 4,
      timing: { schedule: null, due_ms: noon + 86_400_000 },
      started_by: "p-amina",
      last_event_id: at(noon),
      blueprint: { roadmap_key: "sales", workflow_id: "orders", definition_id: "quote", run_event_id: "r1" },
      todos: [
        { id: "price", title: "Price it", depends_on: [], state: "completed", version: 1 },
        { id: "send", title: "Send it", depends_on: ["price"], state: "open", version: 1 },
      ],
    },
    "run1-ship": {
      state: "queued",
      title: "Book the truck",
      version: 2,
      timing: { schedule: null, due_ms: null },
      blueprint: { roadmap_key: "sales", workflow_id: "orders", definition_id: "ship", run_event_id: "r1" },
      todos: [],
    },
    "fix-sign": { state: "inbox", title: "Fix the yard sign", version: 1, todos: [] },
    "old": { state: "cancelled", title: "Old idea", version: 3, todos: [] },
  },
  suggestions: {
    s1: { kind: "create", status: "pending", principal_id: "p-bot", change: { title: "Order labels" } },
    s2: { kind: "timing", status: "pending", task_id: "run1-ship", change: {} },
    s3: { kind: "create", status: "accepted", change: { title: "Done already" } },
  },
  workflows: { "sales/orders": { name: "Orders" } },
};

test("every lifecycle state has a label and a tone", () => {
  assert.deepEqual(STATES, ["inbox", "proposed", "queued", "ready", "in_progress", "completed", "cancelled"]);
  for (const s of STATES) assert.ok(status[s].label && status[s].tone, s);
});

test("ulidTime reads the millisecond timestamp, and refuses non-ULIDs", () => {
  assert.equal(ulidTime(at(noon)), noon);
  assert.equal(ulidTime("not-a-ulid"), null);
  assert.equal(ulidTime(undefined), null);
});

test("a row carries what the board's columns show", () => {
  assert.deepEqual(row("run1-quote", view.tasks["run1-quote"]), {
    id: "run1-quote",
    title: "Quote the pallet order",
    state: "in_progress",
    due_ms: noon + 86_400_000,
    todos: { done: 1, total: 2 },
    startedBy: "p-amina",
    updated_ms: noon,
  });
});

test("tasks group by workflow name; ad-hoc tasks come last; empty groups are omitted", () => {
  const g = groups(view);
  assert.deepEqual(
    g.map((x) => [x.name, x.rows.map((r) => r.id)]),
    [
      ["Orders", ["run1-quote", "run1-ship"]],
      ["Other tasks", ["fix-sign", "old"]],
    ],
  );
  assert.deepEqual(groups({ ...view, tasks: {} }), []);
});

test("a workflow with no name in the feed falls back to its ID", () => {
  assert.equal(groups({ ...view, workflows: {} })[0].name, "orders");
});

test("filtering matches title or ID text, case-insensitively, and the chosen states", () => {
  const r = row("run1-quote", view.tasks["run1-quote"]);
  assert.ok(matches(r, { text: "PALLET", states: [] }));
  assert.ok(matches(r, { text: "run1", states: ["in_progress"] }));
  assert.ok(!matches(r, { text: "", states: ["completed"] }));
  assert.ok(!matches(r, { text: "truck", states: [] }));
});

test("kanban columns follow lifecycle order and include empty states", () => {
  const rows = Object.entries(view.tasks).map(([id, t]) => row(id, t));
  const c = columns(rows);
  assert.deepEqual(c.map((x) => x.state), [...STATES]);
  assert.deepEqual(c.find((x) => x.state === "queued")!.rows.map((r) => r.id), ["run1-ship"]);
});

test("the battery counts each state in lifecycle order, skipping zeros", () => {
  const rows = Object.entries(view.tasks).map(([id, t]) => row(id, t));
  assert.deepEqual(battery(rows), [
    { state: "inbox", count: 1 },
    { state: "queued", count: 1 },
    { state: "in_progress", count: 1 },
    { state: "cancelled", count: 1 },
  ]);
});

test("the status menu offers the next step, then the other steps", () => {
  const menu = statusMenu(
    { action: "queue", label: "Queue" },
    [{ action: "cancel", label: "Cancel…", question: "Why cancel?" }],
  );
  assert.deepEqual(menu, [
    { kind: "act", action: "queue", label: "Queue", fields: {} },
    { kind: "act", action: "cancel", label: "Cancel…", fields: {}, question: "Why cancel?" },
  ]);
});

test("a step's extra fields ride along to the command", () => {
  const [item] = statusMenu({ action: "complete", label: "Complete", review_event_id: "ev9" }, []);
  assert.deepEqual(item, { kind: "act", action: "complete", label: "Complete", fields: { review_event_id: "ev9" } });
});

test("waiting and evidence steps can't be signed from the board", () => {
  assert.deepEqual(statusMenu({ waiting: "a review of the evidence" }, []), [
    { kind: "wait", label: "Waiting for a review of the evidence" },
  ]);
  assert.deepEqual(statusMenu({ waiting: "a stored copy of the SOP", upload: "ab12" }, []), [
    { kind: "wait", label: "Waiting for a stored copy of the SOP" },
    { kind: "open", label: "Upload it in the task host" },
  ]);
  assert.deepEqual(statusMenu({ evidence: ["works"], label: "Submit evidence…" }, []), [
    { kind: "open", label: "Submit evidence in the task host" },
  ]);
  assert.deepEqual(statusMenu(null, []), []);
});

test("new items are pending create suggestions only", () => {
  assert.deepEqual(newItems(view).map((s) => s.id), ["s1"]);
});

test("newTaskId slugs the title, stays one stream segment, and avoids taken IDs", async () => {
  const { newTaskId, TASK_ID } = await import("../src/board/model.ts");
  assert.equal(newTaskId("Order shipping labels!", []), "order-shipping-labels");
  assert.equal(newTaskId("Order shipping labels", ["order-shipping-labels", "order-shipping-labels-2"]), "order-shipping-labels-3");
  assert.equal(newTaskId("  ***  ", []), "item");
  assert.equal(newTaskId("Ünïcode / paths", []), "n-code-paths");
  const long = newTaskId("x".repeat(300), []);
  assert.ok(long.length <= 60);
  for (const id of [long, newTaskId("a/b", []), newTaskId("-lead", [])]) assert.match(id, TASK_ID);
});

test("dueTiming: no date is unscheduled; a date is due at the end of that day", async () => {
  const { dueTiming } = await import("../src/board/model.ts");
  const utc = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 23, 59, 59, 999);
  assert.deepEqual(dueTiming("", utc), { schedule: null, due_ms: null });
  assert.deepEqual(dueTiming("2026-12-10", utc), { schedule: null, due_ms: Date.UTC(2026, 11, 10, 23, 59, 59, 999) });
  assert.equal(dueTiming("10/12/2026", utc), null);
  assert.equal(dueTiming("2026-02-30", utc), null);
});
