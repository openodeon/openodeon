// Zone names and edition dates.
import { describe, expect, it } from "vitest";
import { outsideEdition, sessionDay } from "../src/forms/edition-days.ts";
import { currentZoneName, timeZones } from "../src/forms/time.ts";

describe("zone names", () => {
  it("uses the current IANA name of a zone browsers list under an old one", () => {
    expect(currentZoneName("Asia/Saigon")).toBe("Asia/Ho_Chi_Minh");
    expect(currentZoneName("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(currentZoneName("Europe/Paris")).toBe("Europe/Paris");
    const zones = timeZones();
    expect(zones).toContain("Asia/Ho_Chi_Minh");
    expect(zones).not.toContain("Asia/Saigon");
    expect(zones).toContain("UTC");
    expect(new Set(zones).size).toBe(zones.length);
  });
});

describe("edition dates", () => {
  const paris = "Europe/Paris";
  const edition = { startsOn: "2027-07-09", endsOn: "2027-07-11", timeZone: paris };
  const nights = { ...edition, dayStartsAt: "06:00" };

  it("finds a session's day in the edition's time zone", () => {
    // 23:30 UTC on the 9th is 01:30 on the 10th in Paris.
    expect(sessionDay({ startsAt: "2027-07-09T23:30:00Z" }, paris)).toBe("2027-07-10");
    expect(sessionDay({ startsAt: "2027-07-09T23:30:00Z" }, "UTC")).toBe("2027-07-09");
    expect(sessionDay({ day: "2027-07-10" }, paris)).toBe("2027-07-10");
    expect(sessionDay({}, paris)).toBeNull();
    expect(sessionDay({ startsAt: "soon" }, paris)).toBeNull();
  });

  it("counts a start before the day's start on the day before", () => {
    expect(sessionDay({ startsAt: "2027-07-09T23:30:00Z" }, paris, "06:00")).toBe("2027-07-09");
    // 06:00 in Paris exactly is the new day.
    expect(sessionDay({ startsAt: "2027-07-10T04:00:00Z" }, paris, "06:00")).toBe("2027-07-10");
    expect(sessionDay({ startsAt: "2027-07-01T00:30:00Z" }, paris, "06:00")).toBe("2027-06-30");
  });

  it("tells whether a session is outside the edition", () => {
    expect(outsideEdition({ startsAt: "2027-07-10T19:00:00Z" }, edition)).toBe(false);
    expect(outsideEdition({ day: "2027-07-12" }, edition)).toBe(true);
    expect(outsideEdition({ startsAt: "2029-07-10T19:00:00Z" }, edition)).toBe(true);
    // Not scheduled yet: nothing to be outside of.
    expect(outsideEdition({}, edition)).toBe(false);
    // 02:00 on the 12th closes the night of the 11th when days start at 06:00, and not otherwise.
    const late = { startsAt: "2027-07-12T00:00:00Z" };
    expect(outsideEdition(late, nights)).toBe(false);
    expect(outsideEdition(late, edition)).toBe(true);
    // 05:00 on the first day still belongs to the day before it.
    expect(outsideEdition({ startsAt: "2027-07-09T03:00:00Z" }, nights)).toBe(true);
  });
});
