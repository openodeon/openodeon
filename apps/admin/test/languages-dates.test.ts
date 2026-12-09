// Languages a form accepts, zone names, and edition dates.
import { createI18n } from "@openodeon/i18n";
import { Event } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { describeEntity } from "../src/forms/describe.ts";
import { outsideEdition, sessionDay } from "../src/forms/edition-days.ts";
import { formatter } from "../src/i18n/format.ts";
import {
  canonicalLanguageTag,
  isKnownLanguage,
  languageOptions,
  searchLanguages,
} from "../src/forms/languages.ts";
import { currentZoneName, timeZones } from "../src/forms/time.ts";
import { validateEntity } from "../src/forms/validate.ts";

const t = createI18n("admin", "en").t;
const uuid = "00000000-0000-4000-8000-000000000001";

describe("languages", () => {
  it("tells real languages from well-formed tags that name none", () => {
    for (const tag of ["fr", "pt-BR", "zh-Hant", "sr-Latn-RS", "es-419", "fil", "pt-br"])
      expect(isKnownLanguage(tag), tag).toBe(true);
    for (const tag of [
      "klingon",
      "xx",
      "french",
      "French",
      "fr-XX",
      "x-klingon",
      "und",
      "",
      "fr_FR",
    ])
      expect(isKnownLanguage(tag), tag).toBe(false);
  });

  it("gives the canonical tag", () => {
    expect(canonicalLanguageTag("pt-br")).toBe("pt-BR");
    expect(canonicalLanguageTag(" ZH-hant ")).toBe("zh-Hant");
    expect(canonicalLanguageTag("iw")).toBe("he");
    expect(canonicalLanguageTag("not a tag")).toBeNull();
  });

  it("lists languages by name, the common ones first, each once and canonical", () => {
    const options = languageOptions("en");
    expect(options[0]).toEqual({ value: "en", label: "English" });
    expect(options.length).toBeGreaterThan(150);
    expect(new Set(options.map((o) => o.value)).size).toBe(options.length);
    for (const o of options) {
      expect(canonicalLanguageTag(o.value), o.value).toBe(o.value);
      expect(isKnownLanguage(o.value), o.value).toBe(true);
    }
    expect(languageOptions("fr").find((o) => o.value === "de")?.label).toBe("allemand");
  });

  it("searches by name and by code, and offers a real tag typed in full", () => {
    const options = languageOptions("en");
    const found = (q: string) => searchLanguages(options, q, "en").map((o) => o.value);
    expect(found("fr")[0]).toBe("fr");
    expect(found("german")[0]).toBe("de");
    expect(found("Brazil")).toContain("pt-BR");
    expect(found("norwegian bokmal")).toEqual(["nb"]);
    // Not in the list, but a real language of a real country.
    expect(options.some((o) => o.value === "fr-BE")).toBe(false);
    expect(found("fr-be")[0]).toBe("fr-BE");
    expect(found("klingon xx")).toEqual([]);
  });
});

describe("event languages", () => {
  const fields = describeEntity(Event.schema);
  const event = (locales: unknown) => ({
    id: uuid,
    schemaVersion: 1,
    orgId: "org1",
    name: { en: "Fest" },
    slug: "fest",
    perpetual: false,
    locales,
  });
  const check = (locales: unknown, stored?: unknown) =>
    validateEntity(
      Event.schema,
      "Event",
      fields,
      event(locales),
      stored ? event(stored) : undefined,
    );
  const text = (e: ReturnType<typeof check>) =>
    e.locales ? t(e.locales.message, e.locales.values) : undefined;

  it("accepts real languages", () => {
    expect(check({ defaultLocale: "en", enabledLocales: ["en", "fr", "pt-BR"] })).toEqual({});
  });

  it("refuses a tag that is not a language, an empty row and a language listed twice", () => {
    expect(text(check({ defaultLocale: "en", enabledLocales: ["en", "klingon"] }))).toBe(
      "“klingon” is not a known language. Choose one from the list.",
    );
    expect(text(check({ defaultLocale: "en", enabledLocales: ["en", "xx"] }))).toContain("“xx”");
    expect(text(check({ defaultLocale: "en", enabledLocales: ["en", ""] }))).toBe(
      "Choose a language from the list.",
    );
    expect(text(check({ defaultLocale: "en", enabledLocales: ["en", "fr", "fr"] }))).toBe(
      "“fr” is listed twice. Remove one of them.",
    );
  });

  it("keeps a tag the stored event already has, and refuses a new one", () => {
    const stored = { defaultLocale: "en", enabledLocales: ["en", "klingon"] };
    expect(check({ defaultLocale: "en", enabledLocales: ["en", "klingon", "fr"] }, stored)).toEqual(
      {},
    );
    expect(
      text(check({ defaultLocale: "en", enabledLocales: ["en", "klingon", "xx"] }, stored)),
    ).toContain("“xx”");
  });

  it("names the rule when the default language is not in the list", () => {
    expect(text(check({ defaultLocale: "de", enabledLocales: ["en", "fr"] }))).toMatch(
      /^The default language must be one of the event's languages\./,
    );
  });
});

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

describe("date ranges", () => {
  it("writes two calendar dates as one range, with the year", () => {
    const f = formatter("en");
    // Intl puts thin spaces around the dash.
    const plain = (v: string) => v.replace(/\s/gu, " ");
    expect(plain(f.dateRange("2026-11-26", "2026-11-28"))).toBe("Nov 26 – 28, 2026");
    expect(plain(f.dateRange("2026-12-30", "2027-01-02"))).toBe("Dec 30, 2026 – Jan 2, 2027");
  });
});
