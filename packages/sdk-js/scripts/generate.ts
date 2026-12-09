/* oxlint-disable no-console -- CLI output */
/**
 * Writes the SDK's generated sources from the committed OpenAPI document, or checks that they are
 * current. Run after `pnpm openapi`:
 *
 *   node scripts/generate.ts generate | check      (root: pnpm sdk:generate | pnpm sdk:check)
 *
 * Reads apps/server/openapi/v1.json, this package's version and `PROTOCOL.current` of
 * @openodeon/schema; writes src/generated/api.ts and src/generated/operations.ts, formatted with
 * oxfmt so the same inputs always give the same bytes.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { PROTOCOL } from "@openodeon/schema";
import { format } from "oxfmt";
import { emit, type OpenApiDocument } from "./emit.ts";

const pkg = new URL("../", import.meta.url);
const DOC = new URL("../../apps/server/openapi/v1.json", pkg);
const OUT = new URL("src/generated/", pkg);

const mode = process.argv[2];
if (mode !== "generate" && mode !== "check") {
  console.error("usage: generate.ts generate | check");
  process.exit(2);
}

const doc = JSON.parse(readFileSync(DOC, "utf8")) as OpenApiDocument;
const { version } = JSON.parse(readFileSync(new URL("package.json", pkg), "utf8")) as {
  version: string;
};
const files = emit(doc, {
  version,
  proto: PROTOCOL.current,
  source: "apps/server/openapi/v1.json",
});

let stale = false;
mkdirSync(OUT, { recursive: true });
for (const [name, text] of Object.entries({
  "api.ts": files.api,
  "operations.ts": files.operations,
})) {
  const r = await format(name, text);
  if (r.errors.length) throw new Error(`${name}: ${r.errors.map((e) => e.message).join("; ")}`);
  const file = new URL(name, OUT);
  if (mode === "generate") {
    writeFileSync(file, r.code);
    console.log(`sdk: wrote packages/sdk-js/src/generated/${name}`);
  } else {
    let current = "";
    try {
      current = readFileSync(file, "utf8");
    } catch {
      // missing counts as stale
    }
    if (current !== r.code) {
      console.error(
        `sdk: packages/sdk-js/src/generated/${name} is stale: run \`pnpm sdk:generate\``,
      );
      stale = true;
    }
  }
}
if (stale) process.exit(1);
if (mode === "check") console.log("sdk: generated sources are current");
