import { describe, expect, it } from "vitest";
import { firstWeekday, monthGrid } from "../src/index.ts";

describe("calendar dates", () => {
  it("lays a month out in weeks from the locale's first weekday", () => {
    // August 2026 starts on a Saturday and has 31 days: six rows from Monday, six from Sunday.
    const monday = monthGrid("2026-08", 1);
    expect(monday).toHaveLength(6);
    expect(monday[0]).toEqual([null, null, null, null, null, "2026-08-01", "2026-08-02"]);
    expect(monday[5]).toEqual(["2026-08-31", null, null, null, null, null, null]);
    const sunday = monthGrid("2026-08", 7);
    expect(sunday[0]!.slice(5)).toEqual([null, "2026-08-01"]);
    expect(sunday.flat().filter(Boolean)).toHaveLength(31);
    // February 2027 from Monday: exactly four rows.
    expect(monthGrid("2027-02", 1)).toHaveLength(4);
    expect(firstWeekday("de")).toBe(1);
    expect(firstWeekday("en-US")).toBe(7);
  });
});
