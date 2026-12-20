import { describe, expect, it } from "vitest";
import { festivalDay, sessionBoundaries, withBoundaries } from "../src/time.ts";

// Europe/Paris, days start at 06:00, the edition runs from 9 to 11 July 2027.

describe("festivalDay", () => {
  const paris = { timeZone: "Europe/Paris", dayStartsAt: "06:00" };

  it("is the day that started at dayStartsAt in the edition's zone", () => {
    // 03:59Z is 05:59 in Paris: still the day before.
    expect(festivalDay(paris, Date.parse("2027-07-10T03:59:00Z"))).toEqual({
      day: "2027-07-09",
      next: Date.parse("2027-07-10T04:00:00Z"),
    });
    expect(festivalDay(paris, Date.parse("2027-07-10T04:00:00Z"))).toEqual({
      day: "2027-07-10",
      next: Date.parse("2027-07-11T04:00:00Z"),
    });
  });
});

describe("session boundaries", () => {
  const boundaries = sessionBoundaries([
    { startsAt: "2027-07-10T12:00:00Z", endsAt: "2027-07-10T13:00:00Z" },
    { startsAt: "2027-07-10T13:00:00Z", endsAt: "2027-07-10T14:30:00Z" },
    { startsAt: null },
    {},
  ]);
  const clock = {
    key: "during.2027-07-10",
    next: Date.parse("2027-07-11T04:00:00Z"),
  };
  const ms = (iso: string) => Date.parse(iso);

  it("add the last boundary passed to the key, and the next one bounds the page", () => {
    const early = withBoundaries(clock, boundaries, ms("2027-07-10T11:00:00Z"));
    expect(early).toEqual({
      key: "during.2027-07-10.0",
      next: ms("2027-07-10T12:00:00Z"),
    });
    const started = withBoundaries(clock, boundaries, ms("2027-07-10T12:00:00Z"));
    expect(started).toEqual({
      key: `during.2027-07-10.${ms("2027-07-10T12:00:00Z")}`,
      next: ms("2027-07-10T13:00:00Z"),
    });
    expect(withBoundaries(clock, boundaries, ms("2027-07-10T12:59:59Z")).key).toBe(started.key);
    // Past the last session, the day boundary is what is left.
    expect(withBoundaries(clock, boundaries, ms("2027-07-10T15:00:00Z")).next).toBe(clock.next);
    expect(withBoundaries({ key: "after.x", next: null }, [], 0)).toEqual({
      key: "after.x.0",
      next: null,
    });
  });
});
