// Honesty checks on the built page (run after `astro build`).
// The rule: every figure on the public page is a declared term in
// src/data/membership.ts. Copy can't quote a number that isn't declared there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { declaredAmounts, launchNotice, joinSteps, notYetOffered } from "../src/data/membership.ts";

const html = readFileSync(new URL("../dist/index.html", import.meta.url), "utf8");
const text = html
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "")
  .replace(/<[^>]+>/g, " ")
  .replace(/&#(x?)([0-9a-f]+);/gi, (_: string, hex: string, n: string) => String.fromCodePoint(parseInt(n, hex ? 16 : 10)))
  .replace(/&quot;/g, '"').replace(/&amp;/g, "&")
  .replace(/&nbsp;|\s+/g, " ");

test("every dollar figure on the page is a declared amount", () => {
  const shown = [...text.matchAll(/\$\s?[\d,]+(?:\.\d+)?/g)].map((m) => m[0].replace(/[\s,]/g, ""));
  assert.ok(shown.length > 0, "expected the annual contribution to be shown");
  const allowed = new Set(declaredAmounts.map((a) => `$${a}`));
  assert.deepEqual(shown.filter((s) => !allowed.has(s)), []);
});

test("no percentages: rates and returns are never quoted", () => {
  assert.doesNotMatch(text, /\d\s?%|\bper ?cent\b/i);
});

test("the launch-state notice is shown", () => {
  assert.ok(text.includes(launchNotice), "launch notice missing");
});

test("every joining step is rendered in order", () => {
  const at = joinSteps.map((s) => text.indexOf(s.title));
  assert.ok(at.every((i) => i >= 0), "a step is missing");
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});

test("capital items that aren't offered are labelled as not offered", () => {
  const section = html.slice(html.indexOf('id="not-yet"'));
  for (const item of notYetOffered) {
    assert.ok(section.includes(item.title), `${item.title} missing`);
  }
  assert.equal((section.match(/data-status="not-offered"/g) ?? []).length, notYetOffered.length);
});
