import { describe, expect, it } from "vitest";
import { eventTimeFormat } from "../src/time.ts";

const paris = { timeZone: "Europe/Paris", dayStartsAt: "06:00" };
const venue = { ...paris, perpetual: true as const };
const festival = { ...paris, perpetual: false as const };

describe("eventTimeFormat", () => {
  it("names the year of a venue's day of another year, in the locale's words", () => {
    const now = Date.parse("2026-11-24T12:00:00Z");
    const en = eventTimeFormat("en", venue, now);
    expect(en.dateLabel("2026-12-05")).toBe("Saturday, December 5");
    expect(en.dateLabel("2027-01-15")).toBe("Friday, January 15, 2027");
    expect(en.dateLabel("2025-10-03")).toBe("Friday, October 3, 2025");
    expect(en.dayLabel("2027-01-15T19:00:00Z")).toBe("Friday, January 15, 2027");
    expect(eventTimeFormat("fr", venue, now).dateLabel("2027-01-15")).toBe(
      "vendredi 15 janvier 2027",
    );
    expect(eventTimeFormat("de", venue, now).dateLabel("2026-12-05")).toBe("Samstag, 5. Dezember");
  });

  it("takes the year of the festival day of now: before the day starts on 1 January", () => {
    // 05:00 in Paris on 1 January 2027 is still 31 December 2026.
    const early = eventTimeFormat("en", venue, Date.parse("2027-01-01T04:00:00Z"));
    expect(early.dateLabel("2026-12-31")).toBe("Thursday, December 31");
    expect(early.dateLabel("2027-01-01")).toBe("Friday, January 1, 2027");
    const later = eventTimeFormat("en", venue, Date.parse("2027-01-01T05:00:00Z"));
    expect(later.dateLabel("2027-01-01")).toBe("Friday, January 1");
  });

  it("never names the year of a festival's day", () => {
    const f = eventTimeFormat("en", festival, Date.parse("2026-11-24T12:00:00Z"));
    expect(f.dateLabel("2027-07-09")).toBe("Friday, July 9");
    expect(f.dayLabel("2027-07-09T18:00:00Z")).toBe("Friday, July 9");
  });
});
