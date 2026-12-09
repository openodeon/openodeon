/**
 * Writes `src/assets-version.ts`: `MAP_ASSETS_VERSION`, the first 10 hex digits of the sha256 of
 * every sprite and glyph file (their paths and bytes, sorted by path). A server serves the files
 * under it (`/_/assets/map/<version>/...`), so they can be cached as immutable and a style that
 * names them changes when they do. `pnpm sprite` and `pnpm glyphs` run it; a test fails when it
 * is stale.
 *
 *   node scripts/assets-version.ts
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assetsVersion } from "../src/files.ts";

const out = fileURLToPath(new URL("../src/assets-version.ts", import.meta.url));
const version = assetsVersion();
writeFileSync(
  out,
  [
    "// Written by scripts/assets-version.ts from the files under assets/: do not edit.",
    "",
    "/**",
    " * The version of the sprite and glyph files: the first 10 hex digits of their sha256. A server",
    " * serves them under it (`/_/assets/map/<version>/sprite/...`, `.../glyphs/...`), as immutable.",
    " */",
    `export const MAP_ASSETS_VERSION = "${version}";`,
    "",
  ].join("\n"),
);
process.stdout.write(`map assets version ${version}\n`);
