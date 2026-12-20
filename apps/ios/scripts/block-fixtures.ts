/**
 * Writes the block fixtures the golden tests draw as screens (BlockGoldenTests), as the schema
 * stores them (translatable props still `{ locale: value }`), with each type's translatable paths:
 *
 *   node apps/ios/scripts/block-fixtures.ts           write OpenodeonSnapshotTests/Resources/block-fixtures.json
 *   node apps/ios/scripts/block-fixtures.ts --check   fail when that file is out of date
 *
 * The tests flatten them to the locale they render. Every app-surface block type is on a screen:
 * a type added to the schema fails here until a screen names one of its fixtures.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blockRegistry } from "../../../packages/schema/src/index.ts";

const out = join(
  import.meta.dirname,
  "..",
  "OpenodeonSnapshotTests",
  "Resources",
  "block-fixtures.json",
);

/** The screens, each a list of `type/fixture name` in the order drawn. */
const SCREENS: Record<string, string[]> = {
  home: [
    "hero@1/image",
    "countdown@1/edition-start",
    "richText@1/prose",
    "button@1/primary",
    "linkList@1/list",
    "image@1/grid",
    "video@1/youtube",
    "cards@1/grid",
    "news@1/default",
    "faq@1/default",
    "form@1/card",
    "promo@1/default",
    "tickets@1/sale",
    "sponsors@1/tiers",
  ],
  programme: [
    "schedule@1/by-day",
    "schedule@1/timetable",
    "lineup@1/default",
    "activities@1/default",
    "places@1/default",
    "collection@1/default",
    "map@1/default",
  ],
};

const types = blockRegistry.all().filter((d) => d.surfaces.includes("app"));
const drawn = new Set(Object.values(SCREENS).flatMap((names) => names.map((n) => n.split("/")[0])));
const missing = types.filter((d) => !drawn.has(d.type)).map((d) => d.type);
if (missing.length > 0) {
  process.stderr.write(`block-fixtures: no screen draws ${missing.join(", ")}\n`);
  process.exit(1);
}

const screens = Object.entries(SCREENS).map(([name, names]) => ({
  name,
  blocks: names.map((n) => {
    const [type, fixture] = n.split("/");
    const found = types.find((d) => d.type === type)?.fixtures.find((f) => f.name === fixture);
    if (!found) {
      process.stderr.write(`block-fixtures: no fixture ${n}\n`);
      process.exit(1);
    }
    return found.block;
  }),
}));
const translatable = Object.fromEntries(
  types.filter((d) => drawn.has(d.type)).map((d) => [d.type, [...d.translatable]]),
);
const json = `${JSON.stringify({ screens, translatable }, null, 2)}\n`;

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(out, "utf8");
  } catch {
    // Missing counts as out of date.
  }
  if (current !== json) {
    process.stderr.write(
      `block-fixtures: ${out} is out of date; run node apps/ios/scripts/block-fixtures.ts\n`,
    );
    process.exit(1);
  }
} else {
  writeFileSync(out, json);
}
