// A stand-in biz-kit task host for end-to-end runs: serves the built site and
// the host's REAL browser modules (view.js, device.js, cbor.js from a biz-kit
// checkout), with a scripted feed and command endpoints. Commands are prepared
// with the real CBOR encoder, so the page's decode-check-sign path is the
// production one. `fix-sign`'s propose is deliberately tampered: the page must
// refuse to sign it. `create` adds a task to the inbox, as the host does under an
// operator grant; POST /__enrolment {status} sets what the device check answers.
//
//   BIZKIT_APP_DIR=…/biz-kit/apps/task_host/priv/static/app node tests/e2e/mock-host.mjs
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const dist = join(here, "../../dist");
const appDir = process.env.BIZKIT_APP_DIR ?? join(here, "../../../biz-kit/apps/task_host/priv/static/app");
const { encode } = await import(pathToFileURL(join(appDir, "cbor.js")).href);
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 3, 15);
const ulid = (ms) => {
  const c = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let s = "";
  for (let n = ms, i = 0; i < 10; i++, n = Math.floor(n / 32)) s = c[n % 32] + s;
  return s + "0000000000000000";
};
const orders = (definition_id) => ({ roadmap_key: "sales", workflow_id: "orders", definition_id, run_event_id: "run-1" });
const task = (fields) => ({ version: 1, description: null, timing: { schedule: null, due_ms: null }, todos: [], dod: null, readiness: null, ...fields });

const tasks = {
  "pallets-quote": task({
    state: "in_progress", title: "Quote the pallet order", version: 6, started_by: "p-amina",
    timing: { schedule: null, due_ms: now + 2 * DAY }, last_event_id: ulid(now - 3_600_000), blueprint: orders("quote"),
    description: "Price 40 pallets for the Eastside bakery and send the quote.",
    dod: { event_id: "dod1", criteria: ["quote sent"], submission: { event_id: "sub1", principal_id: "p-amina" }, review: { event_id: "rev1", decision: "accept", submission_event_id: "sub1" } },
    todos: [
      { id: "price-it", title: "Price it", depends_on: [], state: "completed", version: 2 },
      { id: "send-it", title: "Send it", depends_on: ["price-it"], state: "open", version: 1 },
    ],
  }),
  "pallets-ship": task({ state: "proposed", title: "Book the truck", version: 2, timing: { schedule: null, due_ms: now + 5 * DAY }, last_event_id: ulid(now - 2 * DAY), blueprint: orders("ship") }),
  "pallets-invoice": task({ state: "completed", title: "Invoice the bakery", version: 9, started_by: "p-omar", last_event_id: ulid(now - 6 * DAY), blueprint: orders("invoice") }),
  "fix-sign": task({ state: "inbox", title: "Fix the yard sign", last_event_id: ulid(now - DAY) }),
  "group-buy-tape": task({ state: "inbox", title: "Join the packing-tape group buy", last_event_id: ulid(now - 5 * 3_600_000), timing: { schedule: null, due_ms: now + DAY } }),
  "old-idea": task({ state: "cancelled", title: "Second forklift", version: 3, last_event_id: ulid(now - 9 * DAY) }),
};
// The feed's first frame: the tasks as they stand now, plus the fixed entities.
const snapshot = () => [
  ...Object.entries(tasks).map(([id, value]) => ({ kind: "tasks", id, value })),
  { kind: "workflows", id: "sales/orders", value: { name: "Pallet orders" } },
  { kind: "suggestions", id: "sug-1", value: { kind: "create", status: "pending", principal_id: "p-assistant", change: { title: "Order shipping labels" } } },
];

const types = { propose: "TaskProposedV1", complete_todo: "TaskTodoCompletedV1", add_todo: "TaskTodoAddedV1", cancel: "TaskCancelledV1" };
const held = new Map();
export const submitted = [];
const feeds = new Set();
let seq = 1;
let enrolment = "enrolled";

const push = (frame) => {
  for (const res of feeds) res.write(`event: changes\nid: ${++seq}\ndata: ${JSON.stringify(frame)}\n\n`);
};

// What the host holds for a direct create: the person's fields plus the grant it rests on.
const created = ({ action, key_id, ...task }, tenant_id, project_id) => ({
  type: "TaskCreatedV1",
  payload: { tenant_id, project_id, ...task, principal_id: "p-amina", authorization_event_id: "grant-1", lifecycle_version: 1 },
});

function prepare(body, scope, tenant, project) {
  if (body.action === "create") return hold(body, created(body, tenant, project), scope);
  const { action, key_id, task_id, ...fields } = body;
  const t = tasks[task_id];
  const seen = action === "complete_todo"
    ? { expected_todo_version: t.todos.find((x) => x.id === fields.todo_id)?.version }
    : action === "add_todo" ? {} : { expected_version: t.version };
  // The tamper case: the server "prepares" a command on another task.
  const payload = { task_id: task_id === "fix-sign" ? "old-idea" : task_id, ...fields, ...seen };
  const core = body.suggestion_event_id
    ? { type: body.decision === "decline" ? "TaskSuggestionDeclinedV1" : "TaskCreatedV1", payload: { suggestion_event_id: body.suggestion_event_id } }
    : { type: types[action], payload };
  return hold(body, core, scope);
}

function hold(body, core, scope) {
  const id = `held-${held.size + 1}`;
  const bytes = b64url(encode({ ...core, chapter_id: scope, signers: [{ key_id: body.key_id }] }));
  held.set(id, { body, core, bytes });
  return { id, type: core.type, payload: core.payload, signing_bytes: bytes, expires_at: now + 60_000 };
}

function apply({ body }) {
  const t = tasks[body.task_id];
  if (body.action === "create") {
    const { task_id, title, timing, description = null } = body;
    tasks[task_id] = task({ state: "inbox", title, timing, description, last_event_id: ulid(now) });
  } else if (body.action === "complete_todo") {
    const todos = t.todos.map((x) => (x.id === body.todo_id ? { ...x, state: "completed", version: x.version + 1 } : x));
    tasks[body.task_id] = { ...t, todos, version: t.version + 1 };
  } else return;
  push({ changes: [{ kind: "tasks", id: body.task_id, value: tasks[body.task_id] }] });
}

const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const send = (res, code, body, type = "application/json") => {
  res.writeHead(code, { "content-type": type });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
};
const readBody = (req) => new Promise((ok) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => ok(s ? JSON.parse(s) : {})); });

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (p.startsWith("/app/")) return send(res, 200, await readFile(join(appDir, normalize(p.slice(5)).replace(/^(\.\.[/\\])+/, ""))), "text/javascript");
    if (p === "/auth/me") return send(res, 200, { principal: "p-amina" });
    if (p === "/api/v1/projects") return send(res, 200, { projects: [{ chapter_id: "detroit", tenant_id: "eastside", project_id: "pallets", name: "Eastside pallet co" }, { chapter_id: "detroit", tenant_id: "eastside", project_id: "yard", name: "Shared yard" }] });
    if (p === "/__submitted") return send(res, 200, submitted);
    if (p === "/__enrolment" && req.method === "POST") return send(res, 200, ({ status: enrolment } = await readBody(req)));
    const m = p.match(/^\/api\/v1\/chapters\/([^/]+)\/tenants\/([^/]+)\/projects\/([^/]+)\/(.*)$/);
    if (m && m[4].startsWith("devices/")) return send(res, 200, { status: enrolment });
    if (m && m[4] === "feed") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const frame = m[3] === "pallets" ? { changes: snapshot() } : { changes: [] };
      res.write(`event: changes\nid: ${seq}\ndata: ${JSON.stringify(frame)}\n\n`);
      feeds.add(res);
      req.on("close", () => feeds.delete(res));
      return;
    }
    if (m && m[4] === "commands" && req.method === "POST") return send(res, 201, prepare(await readBody(req), m[1], m[2], m[3]));
    const s = p.match(/^\/api\/v1\/commands\/(.+)$/);
    if (s && req.method === "POST") {
      const h = held.get(s[1]);
      const { signature } = await readBody(req);
      submitted.push({ ...h.core, signature, signing_bytes: h.bytes });
      apply(h);
      return send(res, 201, { event_id: ulid(now), global_seq: 100 + submitted.length });
    }
    const file = p === "/" ? "index.html" : p.endsWith("/") ? `${p}index.html` : extname(p) ? p : `${p}/index.html`;
    return send(res, 200, await readFile(join(dist, file)), mime[extname(file)] ?? "application/octet-stream");
  } catch {
    send(res, 404, { error: "not_found" });
  }
});

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4321);
  server.listen(port, () => console.log(`mock task host on http://127.0.0.1:${port}/board`));
}
