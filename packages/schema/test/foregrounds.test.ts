// Runs packages/schema/vectors/foregrounds.json, the cases the apps and the web renderers also run.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { type ThemeColorKey, type ThemeForegrounds, themeForegrounds } from "../src/index.ts";

interface Case {
  name: string;
  palette: Record<ThemeColorKey, string>;
  expected: ThemeForegrounds;
}

const { cases } = JSON.parse(
  readFileSync(new URL("../vectors/foregrounds.json", import.meta.url), "utf8"),
) as { cases: Case[] };

it("theme foregrounds", () => {
  for (const c of cases) expect(themeForegrounds(c.palette), c.name).toEqual(c.expected);
});
