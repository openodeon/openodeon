// The insights counters (`src/insights.ts`) of a festival of the demo: days up to today,
// rising to the event and falling after it, the whole site's page views written beside each
// page's and each path's, the visitors by country, device, browser and system, and the same SQL at
// every seed of the same day.
import { describe, expect, it } from "vitest";
import { build } from "../src/build.ts";
import { DATASETS } from "../src/datasets/index.ts";
import { demoDays, insightsSql } from "../src/insights.ts";
import type { When } from "../src/time.ts";

const NOW = new Date("2026-11-11T12:00:00Z");
const dataset = Object.values(DATASETS)[0]!();
const days = (sql: string) => [
  ...new Set(
    [...sql.matchAll(/\('web', '(\d{4}-\d{2}-\d{2})', 'page_view', 'page'/g)].map((m) => m[1]!),
  ),
];
const festival = (when: When) => build(dataset, when, NOW);

describe("demoDays", () => {
  it("counts up to today, more on the event's days than before them", () => {
    const days = demoDays("2026-11-10", "2026-11-12", "2026-11-11");
    expect(days[0]!.day).toBe("2026-10-07");
    expect(days.at(-1)!.day).toBe("2026-11-11");
    const before = days.find((d) => d.k === -10)!;
    const during = days.find((d) => d.k === 0)!;
    expect(during.during).toBe(true);
    expect(during.sessions).toBeGreaterThan(before.sessions * 3);
    for (const d of days) {
      expect(d.active).toBeGreaterThan(0);
      expect(d.fresh).toBeLessThanOrEqual(d.active);
      expect(d.visitors).toBeLessThanOrEqual(d.pageViews);
    }
  });

  it("splits each day's visitors by every trait without losing one", () => {
    const b = festival("live");
    const sql = insightsSql(b, "demo", NOW);
    const days = demoDays(b.startsOn, b.endsOn, "2026-11-11");
    const day = days.find((d) => d.k === 0)!;
    for (const kind of ["country", "device", "browser", "os"]) {
      const re = new RegExp(
        `\\('web', '${day.day}', 'visitor', '${kind}', '[A-Za-z]+', (\\d+)`,
        "g",
      );
      const sum = [...sql.matchAll(re)].reduce((n, m) => n + Number(m[1]), 0);
      expect(sum, kind).toBe(day.visitors);
    }
  });

  it("stops some days after an event that is over", () => {
    const days = demoDays("2026-10-01", "2026-10-03", "2026-11-11");
    expect(days.at(-1)!.day).toBe("2026-10-12");
    expect(days.at(-1)!.sessions).toBeLessThan(days.find((d) => d.k === 1)!.sessions);
  });
});

describe("insightsSql", () => {
  it("replaces the event's counters in one transaction, the same at every seed", () => {
    for (const when of ["upcoming", "live", "past"] as const) {
      const b = festival(when);
      const sql = insightsSql(b, "demo", NOW);
      expect(sql.startsWith("BEGIN;")).toBe(true);
      expect(sql.endsWith("COMMIT;")).toBe(true);
      expect(sql).toContain(`DELETE FROM stat_hours WHERE event_id = '${b.eventId}'`);
      expect(sql).toContain("set_config('odeon.org_id'");
      // The website's whole-site row, which carries its visitors, beside each page's.
      expect(sql).toMatch(/\('web', '\d{4}-\d{2}-\d{2}', 'page_view', '', '', \d+, \d+, 0\)/);
      expect(sql).toMatch(/'page_view', 'page', '[0-9a-f-]{36}'/);
      expect(sql).toMatch(/'impression', 'partner', '[0-9a-f-]{36}'/);
      expect(sql).toContain("'push_open', 'push'");
      expect(sql).toContain("'referrer', 'host', 'google.com'");
      // Most visitors from the festival's own country; by device, browser and system; page
      // views by path and locale.
      expect(sql).toMatch(new RegExp(`'visitor', 'country', '${dataset.event.country}', \\d+`));
      expect(sql).toMatch(/'visitor', 'device', 'mobile', \d+/);
      expect(sql).toMatch(/'visitor', 'browser', 'safari', \d+/);
      expect(sql).toMatch(/'visitor', 'os', 'ios', \d+/);
      expect(sql).toContain("'page_view', 'path', share.path");
      expect(sql).toContain("'page_view', 'locale'");
      expect(insightsSql(festival(when), "demo", NOW)).toBe(sql);
      // A page is written twice (without its blocks, then with them) and counted once a day.
      const day = days(sql)[0]!;
      const pages = [
        ...sql.matchAll(new RegExp(`'${day}', 'page_view', 'page', '([0-9a-f-]{36})'`, "g")),
      ];
      expect(pages.length).toBe(new Set(pages.map((m) => m[1])).size);
    }
  });

  it("says the festival starts today once it has begun, in its languages, and not before", () => {
    const live = insightsSql(festival("live"), "demo", NOW);
    const upcoming = insightsSql(festival("upcoming"), "demo", NOW);
    expect(live).toContain('"en":"It starts today"');
    expect(upcoming).not.toContain("It starts today");
    expect(upcoming).toContain("The map is in the app");
    // Only in the event's languages.
    const other = ["es", "fr"].find((l) => !dataset.event.enabledLocales.includes(l));
    if (other) expect(upcoming).not.toContain(`"${other}":`);
  });
});
