/* oxlint-disable no-console -- CLI output */
/**
 * Writes the OpenAPI 3.1 document of `/v1` to `openapi/v1.json`, or checks that the committed file
 * is current. The document is built from the route definitions without a database, so the same
 * code always produces the same bytes (formatted with oxfmt). The SDK and the oasdiff CI job read
 * the committed file. Both modes first check that every operation has an operation id,
 * `<SDK group>.<SDK method>`, unique in the document.
 *
 *   node scripts/openapi.ts generate | check
 */
import { readFileSync, writeFileSync } from "node:fs";
import { format } from "oxfmt";
import { openApiDocument } from "../src/v1/index.ts";

const FILE = new URL("../openapi/v1.json", import.meta.url);
const mode = process.argv[2];
if (mode !== "generate" && mode !== "check") {
  console.error("usage: openapi.ts generate | check");
  process.exit(2);
}

const doc = openApiDocument();
const ids = new Set<string>();
for (const [path, item] of Object.entries(doc.paths ?? {})) {
  const group = path.split("/")[1]!.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  for (const [method, op] of Object.entries(item ?? {})) {
    const id = (op as { operationId?: string }).operationId;
    if (id?.split(".")[0] !== group || ids.has(id)) {
      console.error(
        `openapi: ${method} ${path} needs a unique operation id \`${group}.<method>\`, has ${id}`,
      );
      process.exit(1);
    }
    ids.add(id);
  }
}

const r = await format("v1.json", JSON.stringify(doc, null, 2));
if (r.errors.length) throw new Error(r.errors.map((e) => e.message).join("; "));
if (mode === "generate") {
  writeFileSync(FILE, r.code);
  console.log("openapi: wrote apps/server/openapi/v1.json");
} else {
  let current = "";
  try {
    current = readFileSync(FILE, "utf8");
  } catch {
    // missing counts as stale
  }
  if (current !== r.code) {
    console.error("openapi: apps/server/openapi/v1.json is stale: run `pnpm openapi`");
    process.exit(1);
  }
  console.log("openapi: apps/server/openapi/v1.json is current");
}
