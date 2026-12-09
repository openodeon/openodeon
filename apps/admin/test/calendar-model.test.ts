// The sessions calendar's rules: days by the day-start rule, overlaps at a place, moves with their
// doors, and the wall clock across a change of the clocks.
import { describe, expect, it } from "vitest";
import {
  byDay,
  byHour,
  findClashes,
  instantAt,
  monthRange,
  moveToDay,
  moveToTime,
  overlapping,
  place,
  snap,
  undoPatch,
  wallMinutes,
  weekDays,
  type DayRules,
} from "../src/calendar/model.ts";
import type { Resource } from "../src/content/resources.ts";

const paris: DayRules = { timeZone: "Europe/Paris", dayStartsAt: "06:00" };
let n = 0;
const session = (extra: Partial<Resource>): Resource => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  updatedAt: "2026-01-01T00:00:00Z",
  createdAt: "2026-01-01T00:00:00Z",
  ...extra,
});

describe("calendar days", () => {
  it("puts a 02:00 show on the night it belongs to, and a day-only session on its day", () => {
    // 02:00 in Paris on Saturday 12 December 2026 is 01:00 UTC.
    const late = session({ startsAt: "2026-12-12T01:00:00Z" });
    const evening = session({
      startsAt: "2026-12-11T19:00:00Z",
      endsAt: "2026-12-11T21:00:00Z",
    });
    const dayOnly = session({ day: "2026-12-11" });
    const none = session({});
    const days = byDay([late, evening, dayOnly, none], paris);
    expect([...days.keys()]).toEqual(["2026-12-11"]);
    expect(days.get("2026-12-11")!.map((p) => p.item.id)).toEqual([
      dayOnly.id,
      evening.id,
      late.id,
    ]);
    // 20 hours after 06:00.
    expect(wallMinutes(Date.parse(late.startsAt as string), "2026-12-11", paris)).toBe(1200);
    // Without an end, an hour.
    expect(place(late, paris)!.end! - place(late, paris)!.start!).toBe(3_600_000);
  });

  it("keeps the wall clock across the change of the clocks", () => {
    // Sunday 29 March 2026: Paris moves from 02:00 to 03:00. With days from midnight, 10:00 is
    // still 600 minutes into the day, though only nine hours have passed.
    const rules: DayRules = { timeZone: "Europe/Paris", dayStartsAt: "00:00" };
    expect(instantAt("2026-03-29", 600, rules)).toBe("2026-03-29T08:00:00Z");
    expect(wallMinutes(Date.parse("2026-03-29T08:00:00Z"), "2026-03-29", rules)).toBe(600);
    // 02:30 does not exist that night: it moves on to 03:30.
    expect(instantAt("2026-03-29", 150, rules)).toBe("2026-03-29T01:30:00Z");
    // A Saturday 20:00 show moved to the Sunday keeps 20:00, one hour less in UTC.
    const show = session({
      startsAt: "2026-03-28T19:00:00Z",
      endsAt: "2026-03-28T21:00:00Z",
    });
    expect(moveToDay(show, "2026-03-29", rules)).toEqual({
      startsAt: "2026-03-29T18:00:00Z",
      endsAt: "2026-03-29T20:00:00Z",
    });
  });

  it("lays out weeks and months", () => {
    expect(weekDays("2026-12-28")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(monthRange("2027-02")).toEqual({
      from: "2027-02-01",
      to: "2027-02-28",
    });
    expect(snap(52)).toBe(45);
    expect(snap(-10)).toBe(0);
    expect(snap(2000)).toBe(1425);
  });
});

describe("moving a session", () => {
  const show = session({
    startsAt: "2026-12-11T19:00:00Z",
    endsAt: "2026-12-11T21:00:00Z",
    doorsAt: "2026-12-11T18:30:00Z",
  });

  it("to another day keeps its time, its duration and its doors", () => {
    const patch = moveToDay(show, "2026-12-15", paris);
    expect(patch).toEqual({
      startsAt: "2026-12-15T19:00:00Z",
      endsAt: "2026-12-15T21:00:00Z",
      doorsAt: "2026-12-15T18:30:00Z",
    });
    expect(moveToDay(show, "2026-12-11", paris)).toBeNull();
    expect(undoPatch(show, patch!)).toEqual({
      startsAt: show.startsAt,
      endsAt: show.endsAt,
      doorsAt: show.doorsAt,
    });
  });

  it("an after-midnight show moved to another night stays after midnight", () => {
    const late = session({ startsAt: "2026-12-12T01:00:00Z" });
    expect(moveToDay(late, "2026-12-18", paris)).toEqual({
      startsAt: "2026-12-19T01:00:00Z",
    });
  });

  it("to another time shifts its end and doors by as much", () => {
    // 21:15 is 915 minutes after 06:00.
    expect(moveToTime(show, "2026-12-11", 915, paris)).toEqual({
      startsAt: "2026-12-11T20:15:00Z",
      endsAt: "2026-12-11T22:15:00Z",
      doorsAt: "2026-12-11T19:45:00Z",
    });
    // A day-only session given a time loses its day.
    expect(moveToTime(session({ day: "2026-12-11" }), "2026-12-11", 840, paris)).toEqual({
      startsAt: "2026-12-11T19:00:00Z",
      day: null,
    });
    // A day-only session moved to another day.
    expect(moveToDay(session({ day: "2026-12-11" }), "2026-12-12", paris)).toEqual({
      day: "2026-12-12",
    });
  });
});

describe("overlaps", () => {
  const room = "11111111-1111-4111-8111-111111111111";
  const other = "22222222-2222-4222-8222-222222222222";

  it("flags sessions at one place whose times overlap, not cancelled or postponed ones", () => {
    const a = session({
      placeId: room,
      startsAt: "2026-12-11T19:00:00Z",
      endsAt: "2026-12-11T21:00:00Z",
    });
    const b = session({ placeId: room, startsAt: "2026-12-11T20:30:00Z" });
    // Starts when the first ends: no overlap.
    const c = session({
      placeId: room,
      startsAt: "2026-12-11T21:00:00Z",
      endsAt: "2026-12-11T22:00:00Z",
    });
    const elsewhere = session({
      placeId: other,
      startsAt: "2026-12-11T19:30:00Z",
    });
    const cancelled = session({
      placeId: room,
      startsAt: "2026-12-11T19:00:00Z",
      cancelledAt: "2026-12-01T00:00:00Z",
    });
    const postponed = session({
      placeId: room,
      startsAt: "2026-12-11T19:00:00Z",
      postponedAt: "2026-12-01T00:00:00Z",
    });
    const dayOnly = session({ placeId: room, day: "2026-12-11" });
    const found = findClashes([a, b, c, elsewhere, cancelled, postponed, dayOnly], paris);
    // b without an end takes an hour, to 21:30: it overlaps c too.
    expect(found.clashes.map((x) => [x.a.item.id, x.b.item.id])).toEqual([
      [a.id, b.id],
      [b.id, c.id],
    ]);
    expect(found.with.get(b.id)).toEqual([a.id, c.id]);
    expect(found.with.has(cancelled.id)).toBe(false);
    // The form's warning: the session itself is left out of what it overlaps.
    expect(overlapping(a, [a, b, c], paris).map((x) => x.id)).toEqual([b.id]);
  });

  it("puts a day's sessions in the hour of the festival day they start in", () => {
    // Paris, days from 06:00: 20:15 is hour 14, 02:30 the next night is hour 20.
    const a = session({ startsAt: "2026-12-11T19:30:00Z" });
    const b = session({
      startsAt: "2026-12-11T19:15:00Z",
      endsAt: "2026-12-11T20:00:00Z",
    });
    const c = session({ startsAt: "2026-12-12T01:30:00Z" });
    const out = byHour(
      [a, b, c].map((s) => place(s, paris)!),
      "2026-12-11",
      paris,
    );
    expect([...out.keys()]).toEqual([14, 20]);
    expect(out.get(14)!.map((p) => p.item.id)).toEqual([b.id, a.id]);
    expect(out.get(20)!.map((p) => p.item.id)).toEqual([c.id]);
  });
});
