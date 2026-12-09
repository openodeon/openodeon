/* oxlint-disable no-console -- CLI output */
/**
 * `generate`: write every generated file into the repo.
 * `check`: compare the files in the repo with a fresh generation and exit 1 on any difference.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkAll, generateAll, writeAll } from "./generate.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const cmd = process.argv[2] ?? "generate";

if (cmd === "generate") {
  const { written, removed } = writeAll(repoRoot, await generateAll(repoRoot));
  console.log(`codegen: ${written} file(s) written, ${removed.length} stale file(s) removed`);
  for (const r of removed) console.log(`  removed ${r}`);
} else if (cmd === "check") {
  const files = await generateAll(repoRoot);
  const r = checkAll(repoRoot, files);
  if (r.ok) {
    console.log(`codegen check: ${Object.keys(files).length} file(s) up to date`);
  } else {
    for (const f of r.changed) console.error(`  changed  ${f}`);
    for (const f of r.missing) console.error(`  missing  ${f}`);
    for (const f of r.stale) console.error(`  stale    ${f}`);
    console.error("codegen check failed: run `pnpm codegen` and commit the result");
    process.exit(1);
  }
} else {
  console.error("usage: cli.ts generate|check");
  process.exit(2);
}
