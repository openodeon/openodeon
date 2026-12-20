// The checked-in sprite against the schema's icons, and the version the assets are served under.
import { readFileSync } from "node:fs";
import { MAP_ICONS } from "@openodeon/schema";
import { expect, it } from "vitest";
import { MAP_ASSETS_VERSION } from "../src/index.ts";
import { assetsVersion } from "../src/files.ts";

it("the sprite holds every icon, at both pixel ratios", () => {
  for (const name of ["sprite", "sprite@2x"]) {
    const index = JSON.parse(
      readFileSync(new URL(`../assets/sprite/${name}.json`, import.meta.url), "utf8"),
    ) as Record<string, unknown>;
    expect(Object.keys(index), name).toEqual([...MAP_ICONS]);
  }
});

it("MAP_ASSETS_VERSION is the version of the files under assets/ (node scripts/assets-version.ts writes it)", () => {
  expect(MAP_ASSETS_VERSION).toBe(assetsVersion());
});
