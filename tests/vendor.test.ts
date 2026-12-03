import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { drift, defaultSource } from "../scripts/vendor-bizkit.mjs";

test("the vendored biz-kit modules are unedited copies (manifest hashes)", async () => {
  assert.deepEqual(await drift(null), []);
});

test("the vendored biz-kit modules match a biz-kit checkout, when one is present", { skip: !existsSync(defaultSource) && "no biz-kit checkout" }, async () => {
  assert.deepEqual(await drift(defaultSource), [], "run `npm run vendor:bizkit` to update the copies");
});
