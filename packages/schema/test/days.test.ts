// Runs packages/schema/vectors/days.json, the cases the Rust core and the apps also run.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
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

it("festival days", () => {
  for (const c of cases) {
    const at = Date.parse(c.at);
    const day = festivalDay(at, c.timeZone, c.dayStartsAt);
    expect(day, c.name).toBe(c.expectedDay);
    expect(dayStart(day, c.timeZone, c.dayStartsAt), c.name).toBe(Date.parse(c.expectedStart));
    expect(dayStart(nextDate(day), c.timeZone, c.dayStartsAt), c.name).toBe(
      Date.parse(c.expectedNext),
    );
  }
});
