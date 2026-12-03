// End-to-end: the built board against the mock task host.
//   npm run build && node tests/e2e/board.e2e.mjs [screenshot-dir]
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { server, submitted } from "./mock-host.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const shots = process.argv[2];
const port = await new Promise((ok) => server.listen(0, () => ok(server.address().port)));
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const step = (name) => console.log(`ok - ${name}`);

try {
  await page.goto(`${base}/board`);
  await page.getByText("Quote the pallet order").waitFor();
  assert.equal(await page.locator(".group h2").allTextContents().then((t) => t.join("|")), "Suggested items|Pallet orders|Other tasks");
  assert.ok(await page.locator(".live.on").isVisible());
  step("board renders groups from the feed, live");
  if (shots) await page.screenshot({ path: `${shots}/board-table.png` });

  // A tampered prepared command is refused before signing.
  await page.locator('tr[data-id="fix-sign"] .status-cell > button').click();
  await page.getByRole("menuitem", { name: "Propose" }).click();
  await page.getByText("The server prepared a different command; nothing was signed.").waitFor();
  assert.equal(submitted.length, 0);
  step("a tampered command is refused and nothing is submitted");

  // Waiting steps are shown, not offered.
  await page.locator('tr[data-id="pallets-ship"] .status-cell > button').click();
  await page.getByText("Waiting for a Definition of Done").waitFor();
  assert.equal(await page.getByRole("menuitem", { name: "Cancel…" }).count(), 1);
  if (shots) await page.screenshot({ path: `${shots}/board-menu.png` });
  await page.locator('tr[data-id="pallets-ship"] .status-cell > button').click();
  step("the status menu shows what the host says is next");

  // Completing a subitem signs the exact command, bound to the version seen.
  await page.getByRole("button", { name: "Quote the pallet order" }).click();
  await page.locator(".panel .todos li.open button", { hasText: "Done" }).click();
  await page.getByText(/Recorded on the ledger at #101/).waitFor();
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].type, "TaskTodoCompletedV1");
  assert.deepEqual(submitted[0].payload, { task_id: "pallets-quote", todo_id: "send-it", expected_todo_version: 1 });
  await page.locator(".panel .todos li.completed", { hasText: "Send it" }).waitFor();
  step("completing a subitem signs it and the feed updates the panel");
  if (shots) await page.screenshot({ path: `${shots}/board-panel.png` });

  // The signature verifies under the key in the task host's own key store
  // ("bizkit" in IndexedDB): the board signs with the same device key as the host page.
  const verified = await page.evaluate(async ({ sig, bytes }) => {
    const ask = (req) => new Promise((ok, no) => ((req.onsuccess = () => ok(req.result)), (req.onerror = () => no(req.error))));
    const db = await ask(indexedDB.open("bizkit"));
    const pair = await ask(db.transaction("keys").objectStore("keys").get("device"));
    const b = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    return crypto.subtle.verify({ name: "Ed25519" }, pair.publicKey, b(sig), b(bytes));
  }, { sig: submitted[0].signature, bytes: submitted[0].signing_bytes });
  assert.ok(verified, "signature does not verify");
  step("the submitted signature verifies under the device key");

  await page.locator(".panel .close").click();
  await page.getByRole("tab", { name: "Kanban" }).click();
  await page.locator(".lane").first().waitFor();
  assert.equal(await page.locator(".lane").count(), 7);
  if (shots) await page.screenshot({ path: `${shots}/board-kanban.png` });
  step("kanban shows a lane per lifecycle state");

  await page.getByRole("tab", { name: "Table" }).click();
  await page.getByPlaceholder("Search items").fill("truck");
  assert.deepEqual(await page.locator("tbody tr").evaluateAll((rs) => rs.map((r) => r.dataset.id)), ["pallets-ship"]);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("placeholder")), "Search items");
  step("search filters rows and keeps focus while typing");

  await page.getByPlaceholder("Search items").fill("");

  // An operator with an enrolled key adds an item: signed TaskCreatedV1, ID from the title.
  await page.getByRole("button", { name: "New item" }).click();
  const form = page.getByRole("form", { name: "New item" });
  await form.getByLabel("Title").fill("Order shipping labels");
  await form.getByLabel("Due").fill("2026-12-10");
  await form.getByLabel("Description").fill("Two rolls, thermal.");
  await form.getByRole("button", { name: "Add to board" }).click();
  await page.locator('tr[data-id="order-shipping-labels"]').waitFor();
  const made = submitted.at(-1);
  assert.equal(made.type, "TaskCreatedV1");
  assert.equal(made.payload.task_id, "order-shipping-labels");
  assert.equal(made.payload.title, "Order shipping labels");
  assert.equal(made.payload.description, "Two rolls, thermal.");
  assert.equal(made.payload.timing.schedule, null);
  assert.equal(new Date(made.payload.timing.due_ms).getDate(), 10);
  assert.equal(await form.count(), 0);
  assert.equal(await page.locator('tr[data-id="order-shipping-labels"] .status-cell').innerText(), "New");
  step("the New item form signs TaskCreatedV1 and the item lands in Other tasks");

  // Quick add, with a taken title: the ID gets a suffix, and no due date means unscheduled.
  await page.getByRole("textbox", { name: "Add item" }).fill("Order shipping labels");
  await page.getByRole("textbox", { name: "Add item" }).press("Enter");
  await page.locator('tr[data-id="order-shipping-labels-2"]').waitFor();
  assert.deepEqual(submitted.at(-1).payload.timing, { schedule: null, due_ms: null });
  assert.equal(submitted.at(-1).payload.description, undefined);
  assert.equal(await page.getByRole("textbox", { name: "Add item" }).inputValue(), "");
  if (shots) await page.screenshot({ path: `${shots}/board-added.png` });
  step("quick add signs an unscheduled item with a unique ID");

  // Without an enrolled key nothing offers to add.
  await fetch(`${base}/__enrolment`, { method: "POST", body: JSON.stringify({ status: "pending" }) });
  await page.reload();
  await page.getByText("Quote the pallet order").waitFor();
  assert.ok(await page.getByRole("button", { name: "New item" }).isDisabled());
  assert.equal(await page.getByRole("textbox", { name: "Add item" }).count(), 0);
  step("adding is offered only to an enrolled operator key");

  assert.deepEqual(errors, []);
  step("no page errors");
} finally {
  await browser.close();
  server.close();
}
