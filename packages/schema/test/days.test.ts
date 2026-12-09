// Runs packages/schema/vectors/days.json, the cases the Rust core and the apps also run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dayStart, festivalDay, nextDate } from "../src/index.ts";

interface Case {
  name: string;
  timeZone: string;
  dayStartsAt: string;
  at: string;
  expectedDay: string;
  expectedStart: string;
  expectedNext: string;
}

const { cases } = JSON.parse(
  readFileSync(new URL("../vectors/days.json", import.meta.url), "utf8"),
) as { cases: Case[] };

describe("festival days", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const at = Date.parse(c.at);
    const day = festivalDay(at, c.timeZone, c.dayStartsAt);
    expect(day).toBe(c.expectedDay);
    expect(dayStart(day, c.timeZone, c.dayStartsAt)).toBe(Date.parse(c.expectedStart));
    expect(dayStart(nextDate(day), c.timeZone, c.dayStartsAt)).toBe(Date.parse(c.expectedNext));
  });

  it("rejects a dayStartsAt that is not HH:MM", () => {
    expect(() => festivalDay(0, "UTC", "6:00")).toThrow(RangeError);
  });
});
