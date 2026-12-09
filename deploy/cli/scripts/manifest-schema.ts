// Writes deploy/releases/manifest.schema.json from the zod schema in src/manifest.ts.
// `--check` exits 1 when the file is out of date instead of writing it. The check compares content,
// not text, since oxfmt lays the file out its own way.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { manifestJsonSchema } from "../src/manifest.ts";

const file = join(import.meta.dirname, "..", "..", "releases", "manifest.schema.json");
const text = JSON.stringify(manifestJsonSchema(), null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (!isDeepStrictEqual(JSON.parse(readFileSync(file, "utf8")), manifestJsonSchema())) {
    process.stderr.write(
      `${file} is out of date: run pnpm --filter @openodeon/cli manifest-schema\n`,
    );
    process.exit(1);
  }
} else {
  writeFileSync(file, text);
  process.stdout.write(`wrote ${file}\n`);
}
