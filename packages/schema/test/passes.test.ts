// The overlap rule of a pass's bookings (A9): half-open intervals, a session without an end
// running for its activities' lengths, else an instant.
import { expect, it } from "vitest";
import { bookingInterval, sessionsOverlap } from "../src/index.ts";

const at = (hm: string) => `2099-07-08T${hm}:00Z`;

it("lets back-to-back sessions be booked together and refuses overlapping ones", () => {
  const a = { startsAt: at("18:00"), endsAt: at("20:00") };
  expect(sessionsOverlap(a, { startsAt: at("20:00"), endsAt: at("22:00") })).toBe(false);
  expect(sessionsOverlap({ startsAt: at("16:00"), endsAt: at("18:00") }, a)).toBe(false);
  expect(sessionsOverlap(a, { startsAt: at("19:59"), endsAt: at("22:00") })).toBe(true);
  expect(sessionsOverlap(a, { startsAt: at("18:30"), endsAt: at("19:00") })).toBe(true);
  expect(sessionsOverlap(a, { startsAt: at("17:00"), endsAt: at("21:00") })).toBe(true);
});

it("runs a session without an end for its activities' lengths", () => {
  const d = { startsAt: at("20:00"), durationMinutes: 90 };
  expect(bookingInterval(d)).toEqual({
    start: Date.parse(at("20:00")),
    end: Date.parse(at("21:30")),
  });
  expect(sessionsOverlap(d, { startsAt: at("21:29"), endsAt: at("23:00") })).toBe(true);
  expect(sessionsOverlap(d, { startsAt: at("21:30"), endsAt: at("23:00") })).toBe(false);
});

it("takes a session without an end or a length as an instant", () => {
  const e = { startsAt: at("21:00") };
  expect(sessionsOverlap(e, { startsAt: at("21:00") })).toBe(true);
  expect(sessionsOverlap(e, { startsAt: at("21:01") })).toBe(false);
  expect(sessionsOverlap(e, { startsAt: at("20:00"), endsAt: at("22:00") })).toBe(true);
  expect(sessionsOverlap({ startsAt: at("20:00"), endsAt: at("21:00") }, e)).toBe(false);
  expect(sessionsOverlap(e, { startsAt: at("21:00"), endsAt: at("22:00") })).toBe(true);
});

it("overlaps nothing without a start", () => {
  expect(sessionsOverlap({}, { startsAt: at("21:00") })).toBe(false);
  expect(bookingInterval({ endsAt: at("21:00") })).toBeNull();
});
