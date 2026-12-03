// Copies biz-kit's browser modules into src/board/bizkit, unchanged, and
// records where they came from. `--check` copies nothing: it exits 1 if the
// copies differ from the source, or from the hashes in the manifest.
//
//   node scripts/vendor-bizkit.mjs [--check] [biz-kit/apps/task_host/priv/static/app]
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const FILES = ["view.js", "device.js", "cbor.js"];
export const vendorDir = fileURLToPath(new URL("../src/board/bizkit/", import.meta.url));
export const defaultSource =
  process.env.BIZKIT_APP_DIR ?? fileURLToPath(new URL("../../biz-kit/apps/task_host/priv/static/app", import.meta.url));

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const hashes = async (dir) =>
  Object.fromEntries(await Promise.all(FILES.map(async (f) => [f, sha256(await readFile(join(dir, f)))])));
const commitOf = (dir) => {
  try {
    return execFileSync("git", ["-C", dir, "log", "-1", "--format=%H", "--", ...FILES], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
};

/** Differences between the copies, the manifest and (if given) the source, as messages. */
export async function drift(source) {
  const manifest = JSON.parse(await readFile(join(vendorDir, "manifest.json"), "utf8"));
  const here = await hashes(vendorDir);
  const there = source ? await hashes(source) : null;
  return FILES.flatMap((f) => [
    ...(here[f] !== manifest.files[f] ? [`${f}: edited here (doesn't match manifest.json)`] : []),
    ...(there && there[f] !== here[f] ? [`${f}: differs from ${source}`] : []),
  ]);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes("--check");
  const source = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? defaultSource;
  if (check) {
    if (!existsSync(source)) console.warn(`no biz-kit checkout at ${source}: checking against manifest.json only`);
    const found = await drift(existsSync(source) ? source : null);
    found.forEach((m) => console.error(m));
    process.exit(found.length ? 1 : 0);
  }
  for (const f of FILES) await writeFile(join(vendorDir, f), await readFile(join(source, f)));
  const manifest = { source: "larsbx/biz-kit apps/task_host/priv/static/app", commit: commitOf(source), files: await hashes(vendorDir) };
  await writeFile(join(vendorDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`vendored ${FILES.join(", ")} from ${manifest.commit ?? source}`);
}
