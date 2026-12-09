// Runs packages/schema/vectors/foregrounds.json, the cases the apps and the web renderers also run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type ThemeColorKey, type ThemeForegrounds, themeForegrounds } from "../src/index.ts";

interface Case {
  name: string;
  palette: Record<ThemeColorKey, string>;
  expected: ThemeForegrounds;
}

const { cases } = JSON.parse(
  readFileSync(new URL("../vectors/foregrounds.json", import.meta.url), "utf8"),
) as { cases: Case[] };

describe("theme foregrounds", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    expect(themeForegrounds(c.palette)).toEqual(c.expected);
  });
});
