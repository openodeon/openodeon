// Checks migrations/*.sql for expand/contract and RLS rules. Exits 1 on any violation.
import { checkMigrations } from "../src/check.ts";
import { readMigrations } from "../src/runner.ts";

const files = readMigrations();
const violations = checkMigrations(files);
for (const v of violations) process.stderr.write(`${v.file}: ${v.rule}: ${v.detail}\n`);
process.stdout.write(`${files.length} migrations checked, ${violations.length} violations\n`);
process.exit(violations.length > 0 ? 1 : 0);
