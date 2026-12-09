// Runs packages/schema/vectors/timetable.json, the cases the web renderers and the apps also run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type TimetableSession,
  timetableAxis,
  timetableLanes,
  timetableOpensAt,
  timetableRows,
} from "../src/index.ts";

interface Case {
  name: string;
  timeZone: string;
  places: string[];
  sessions: (TimetableSession & { id: string })[];
  now?: string;
  expected: {
    lanes: (string | null)[];
    axisStart: string;
    axisEnd: string;
    opensAt: string;
    rows: Record<string, number>;
  };
}

const { cases } = JSON.parse(
  readFileSync(new URL("../vectors/timetable.json", import.meta.url), "utf8"),
) as { cases: Case[] };

describe("timetable", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const now = c.now === undefined ? undefined : Date.parse(c.now);
    expect(timetableLanes(c.sessions, c.places, now)).toEqual(c.expected.lanes);
    const axis = timetableAxis(c.sessions, c.timeZone)!;
    expect(axis).toEqual({
      start: Date.parse(c.expected.axisStart),
      end: Date.parse(c.expected.axisEnd),
    });
    expect(timetableOpensAt(axis.start, axis.end, now)).toBe(Date.parse(c.expected.opensAt));
    const rows: Record<string, number> = {};
    for (const lane of c.expected.lanes) {
      const held = c.sessions.filter(
        (s) => (s.placeId && c.places.includes(s.placeId) ? s.placeId : null) === lane,
      );
      timetableRows(held).forEach((row, i) => {
        rows[held[i]!.id] = row;
      });
    }
    expect(rows).toEqual(c.expected.rows);
  });

  it("has no ruler without a session", () => {
    expect(timetableAxis([], "UTC")).toBeUndefined();
    expect(timetableLanes([], ["a"], undefined)).toEqual([]);
  });
});
