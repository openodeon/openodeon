// What the website's hits read from a visitor without keeping it: the device class,
// browser family and operating system family of a user agent, the country of an address in the
// local database, and the path and locale of a page view.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyAgent,
  countryIn,
  createCountryLookup,
  parseCountryCsv,
  pathLocale,
  pathRefId,
} from "../src/index.ts";

describe("a user agent", () => {
  it.each([
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      "mobile",
      "safari",
      "ios",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
      "mobile",
      "chrome",
      "ios",
    ],
    [
      "Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1",
      "tablet",
      "safari",
      "ios",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      "mobile",
      "chrome",
      "android",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Safari/537.36",
      "tablet",
      "samsung",
      "android",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "desktop",
      "edge",
      "windows",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0",
      "desktop",
      "opera",
      "windows",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      "desktop",
      "safari",
      "macos",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
      "desktop",
      "firefox",
      "linux",
    ],
    [
      "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "desktop",
      "chrome",
      "chromeos",
    ],
    ["SomeBrowser/1.0 (KaiOS)", "desktop", "other", "other"],
  ])("%s", (ua, device, browser, os) => {
    expect(classifyAgent(ua)).toEqual({ device, browser, os });
  });
});

const CSV = [
  "1.0.0.0,1.0.0.255,AU",
  "203.0.113.0,203.0.113.255,FR",
  "2001:db8::,2001:db8:0:ffff:ffff:ffff:ffff:ffff,DE",
  "2001:db8:1::,2001:db8:1::ff,NL",
  "not,a,range",
  "",
].join("\n");

describe("an address", () => {
  const table = parseCountryCsv(CSV);

  it("is looked up in IPv4 and IPv6 ranges, mapped IPv4 as IPv4", () => {
    expect(countryIn(table, "203.0.113.7")).toBe("FR");
    expect(countryIn(table, "1.0.0.255")).toBe("AU");
    expect(countryIn(table, "2001:db8::42")).toBe("DE");
    expect(countryIn(table, "2001:db8:1::80")).toBe("NL");
    expect(countryIn(table, "::ffff:203.0.113.7")).toBe("FR");
    expect(countryIn(table, "[2001:db8::1]")).toBe("DE");
  });

  it("is unknown outside every range, private, or not an address", () => {
    for (const a of ["10.0.0.1", "127.0.0.1", "1.0.1.0", "::1", "2001:db8:1::100", "x", null]) {
      expect(countryIn(table, a), String(a)).toBe("ZZ");
    }
  });

  it("is read from the file on the first lookup, and a file that cannot be is reported once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odeon-country-"));
    const file = join(dir, "user-country.csv");
    writeFileSync(file, CSV);
    expect(await createCountryLookup(file).country("203.0.113.9")).toBe("FR");
    const errors: unknown[] = [];
    const missing = createCountryLookup(join(dir, "none.csv"), (e) => errors.push(e));
    expect(await missing.country("203.0.113.9")).toBeNull();
    expect(await missing.country("1.0.0.1")).toBeNull();
    expect(errors).toHaveLength(1);
  });
});

describe("a page view's path", () => {
  const locales = { defaultLocale: "en", enabledLocales: ["en", "fr", "pt-BR"] };

  it.each([
    ["/", "/"],
    ["/programme", "/programme"],
    ["/programme/", "/programme"],
    ["/programme?day=2027-07-10#late", "/programme"],
    ["//artists///nina", "/artists/nina"],
    ["/fr", "/fr/"],
    ["/fr/", "/fr/"],
    ["/pt-BR/artistas/b%C3%A9b%C3%A9", "/pt-BR/artistas/b%C3%A9b%C3%A9"],
    ["programme", "other"],
    ["/a b", "other"],
    ["/%zz", "other"],
    ["/../etc", "other"],
    ["/_/hit", "other"],
    [`/${"a".repeat(200)}`, "other"],
    [`/${"a".repeat(199)}`, `/${"a".repeat(199)}`],
  ])("%s counts as %s", (raw, path) => {
    expect(pathRefId(raw, locales)).toBe(path);
  });

  it("names its locale by its first segment, else the default", () => {
    expect(pathLocale("/fr/artistes/nina", locales)).toBe("fr");
    expect(pathLocale("/fr", locales)).toBe("fr");
    expect(pathLocale("/pt-BR/", locales)).toBe("pt-BR");
    expect(pathLocale("/programme", locales)).toBe("en");
    expect(pathLocale("/de/x", locales)).toBe("en");
    expect(pathLocale("/", locales)).toBe("en");
  });
});
