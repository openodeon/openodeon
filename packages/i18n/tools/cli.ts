// Usage: node tools/cli.ts update|check
//   update  extract ids from the tree into the PO catalogs, regenerate pseudo-locales and compiled catalogs
//   check   fail on missing, unused or outdated keys and on hardcoded user-facing strings
import { check, repoLayout, update } from "./catalogs.ts";
import type { Problem } from "./scan.ts";

const print = (problems: Problem[]) => {
  for (const p of problems) {
    process.stderr.write(`${p.kind.padEnd(8)} ${p.file}${p.line ? `:${p.line}` : ""}  ${p.text}\n`);
  }
};

const command = process.argv[2];
if (command === "update") {
  const problems = await update(repoLayout());
  print(problems);
  process.exitCode = problems.length > 0 ? 1 : 0;
} else if (command === "check") {
  const problems = await check(repoLayout());
  print(problems);
  if (problems.length > 0) {
    process.stderr.write(
      `\n${problems.length} i18n problem(s). Run \`pnpm --filter @openodeon/i18n run update\` to sync the catalogs, ` +
        "then fill in the empty msgstr entries in packages/i18n/catalogs. Mark an intentional literal with an `i18n-ignore` comment on its line.\n",
    );
    process.exitCode = 1;
  } else {
    process.stdout.write("i18n: catalogs complete, no hardcoded strings\n");
  }
} else {
  process.stderr.write("usage: cli.ts update|check\n");
  process.exitCode = 2;
}
