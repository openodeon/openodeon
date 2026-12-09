// A ticket's dates on the website: the same rule as the apps' (CONTRACT.md, "Dates of tickets").
import { describe, expect, it } from "vitest";
import { ticketDay, ticketWhen } from "../src/ticket-dates.ts";

const now = Date.parse("2026-12-03T10:00:00Z");

describe("a ticket's dates", () => {
  it("name the weekday, day and month in full in the locale's order, in the event's zone", () => {
    expect(ticketWhen("en-GB", "Europe/Madrid", "2026-12-04T20:00:00Z", true, now)).toBe(
      "Friday 4 December, 21:00",
    );
    expect(ticketWhen("en-US", "Europe/Madrid", "2026-12-04T20:00:00Z", true, now)).toBe(
      "Friday, December 4, 9:00 PM",
    );
    expect(ticketWhen("es", "Europe/Madrid", "2026-12-04T20:00:00Z", false, now)).toBe(
      "viernes, 4 de diciembre",
    );
    // The date the event's clock shows: 00:30 in Madrid is the next day.
    expect(ticketWhen("en-GB", "Europe/Madrid", "2026-12-04T23:30:00Z", true, now)).toBe(
      "Saturday 5 December, 00:30",
    );
  });

  it("name the year only when it is not this year on the event's clock", () => {
    expect(ticketWhen("en-GB", "Europe/Madrid", "2027-07-09T19:00:00Z", true, now)).toBe(
      "Friday, 9 July 2027, 21:00",
    );
    expect(ticketDay("en-GB", "Europe/Madrid", "2026-12-04", now)).toBe("Friday 4 December");
    expect(ticketDay("en-GB", "Europe/Madrid", "2027-07-09", now)).toBe("Friday, 9 July 2027");
  });
});
