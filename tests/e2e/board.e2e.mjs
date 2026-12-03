// End-to-end: the built board against the mock task host (real host modules).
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

  // The signature verifies under this browser's device key.
  const verified = await page.evaluate(async ({ sig, bytes }) => {
    const device = await import("/app/device.js");
    const pair = await device.load();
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

  assert.deepEqual(errors, []);
  step("no page errors");
} finally {
  await browser.close();
  server.close();
}
