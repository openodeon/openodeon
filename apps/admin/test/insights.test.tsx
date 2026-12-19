/**
 * An event's insights: five tabs over a range of the event's days kept in the
 * address, numbers, charts and tables of each section with their CSV, zeros and a sentence for a
 * range with no counts, the partner's printable report with its reach note, and the screen and its
 * sidebar entry only for roles with `insights:read`.
 */
import type {
  InsightsContent,
  InsightsOverview,
  InsightsPartners,
  InsightsPush,
  InsightsWebsite,
} from "@openodeon/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { InsightsScreen } from "../src/insights/insights.tsx";
import {
  addDays,
  lastDays,
  rangeOf,
  readInsightsSearch,
  sessionsByHourOfDay,
  toCsv,
  todayIn,
  validRange,
} from "../src/insights/model.ts";
import { PartnerReportScreen } from "../src/insights/partner-report.tsx";
import { navItems, navPermitted } from "../src/shell/nav.ts";
import "../src/shell/areas.ts";
import { address, event, meFor, renderInApp, venueCtx } from "./render.tsx";

const FROM = "2027-07-01";
const TO = "2027-07-03";
const DAYS = [FROM, "2027-07-02", TO];
const PARTNER = "30000000-0000-4000-8000-000000000001";

const counts = (o: Partial<InsightsPartners["partners"][number]["app"]> = {}) => ({
  impressions: 0,
  views: 0,
  clicks: 0,
  clickRate: null,
  reach: 0,
  ...o,
});

const overview = (busy: boolean): InsightsOverview => ({
  installs: {
    total: busy ? 1200 : 0,
    new: busy ? 300 : 0,
    notificationsEnabled: busy ? 600 : 0,
    platforms: { ios: busy ? 700 : 0, android: busy ? 500 : 0 },
    versions: busy ? [{ value: "1.2.0", installs: 1200 }] : [],
    locales: busy
      ? [
          { value: "fr", installs: 800 },
          { value: "en", installs: 400 },
        ]
      : [],
  },
  reach: busy ? 900 : 0,
  sessions: busy ? 3000 : 0,
  sessionSeconds: busy ? 3000 * 272 : 0,
  averageSessionSeconds: busy ? 272 : null,
  sessionsPerActiveInstall: busy ? 2.5 : null,
  ticketClicks: busy ? 40 : 0,
  mapOpens: busy ? 75 : 0,
  notificationAsks: busy
    ? { shown: 200, allowed: 120, later: 80, allowedShare: 0.6 }
    : { shown: 0, allowed: 0, later: 0, allowedShare: null },
  days: DAYS.map((day, i) => ({
    day,
    newInstalls: busy ? 100 : 0,
    activeInstalls: busy ? 400 * (i + 1) : 0,
    sessions: busy ? 500 * (i + 1) : 0,
    sessionSeconds: busy ? 500 * (i + 1) * 272 : 0,
  })),
  hours: busy
    ? [
        { hour: "2027-07-01T21", sessions: 200, sessionSeconds: 40_000 },
        { hour: "2027-07-02T21", sessions: 300, sessionSeconds: 60_000 },
      ]
    : [],
});

const content: InsightsContent = {
  items: [
    {
      kind: "session",
      id: "40000000-0000-4000-8000-000000000001",
      title: "Closing set",
      views: 50,
      appViews: 40,
      webViews: 10,
      favorites: 12,
    },
    {
      kind: "article",
      id: "40000000-0000-4000-8000-000000000002",
      title: "=cmd",
      views: 5,
      appViews: 5,
      webViews: 0,
      favorites: 0,
    },
  ],
  screens: [{ id: "home", title: "Home", views: 900 }],
  pages: [],
  favoriteDays: DAYS.map((day, i) => ({ day, favorites: i === 1 ? 37 : 0 })),
};

const partners: InsightsPartners = {
  partners: [
    {
      id: PARTNER,
      name: "Lakeside Brewery",
      total: counts({ impressions: 4000, clicks: 80, clickRate: 0.02, reach: 700, views: 30 }),
      app: counts({ impressions: 3000, clicks: 60, clickRate: 0.02, reach: 700, views: 20 }),
      web: counts({ impressions: 1000, clicks: 20, clickRate: 0.02, reach: null, views: 10 }),
      days: DAYS.map((day) => ({
        day,
        app: counts({ impressions: 1000, clicks: 20, clickRate: 0.02, reach: 233 }),
        web: counts({ impressions: 333, reach: null }),
      })),
      promos: [],
    },
  ],
};

const promoCounts = (impressions: number, clicks: number) => ({
  impressions,
  clicks,
  clickRate: impressions ? clicks / impressions : null,
});
const banner = {
  id: "00000000-0000-4000-8000-0000000000b1",
  name: "Brewery, all weekend",
  total: promoCounts(900, 27),
  app: promoCounts(600, 18),
  web: promoCounts(300, 9),
};
const promos = {
  promos: [
    {
      ...banner,
      partnerId: PARTNER,
      slots: [
        {
          slot: "lineup",
          total: promoCounts(500, 20),
          app: promoCounts(500, 20),
          web: promoCounts(0, 0),
        },
        {
          slot: "block",
          total: promoCounts(400, 7),
          app: promoCounts(100, 1),
          web: promoCounts(300, 6),
        },
      ],
      days: DAYS.map((day) => ({ day, total: promoCounts(300, 9) })),
    },
  ],
};

const push: InsightsPush = {
  installs: 1200,
  notificationsEnabled: 600,
  notificationsShare: 0.5,
  notifications: [
    {
      id: "50000000-0000-4000-8000-000000000001",
      title: "Doors open at 16:00",
      state: "sent",
      startedAt: "2027-07-02T14:00:00.000Z",
      recipients: 600,
      opens: 210,
      openedInstalls: 180,
      openRate: 0.3,
      sessionsHourBefore: 40,
      sessionsHourOf: 160,
      sessionsHourAfter: 90,
    },
  ],
};

const website: InsightsWebsite = {
  pageViews: 0,
  visitors: 0,
  ticketClicks: 0,
  mapOpens: 0,
  days: DAYS.map((day) => ({ day, pageViews: 0, visitors: 0, ticketClicks: 0, mapOpens: 0 })),
  referrers: [],
  paths: [],
  locales: [],
  countries: [],
  devices: [],
  browsers: [],
  operatingSystems: [],
};

const visited: InsightsWebsite = {
  ...website,
  pageViews: 900,
  visitors: 400,
  days: DAYS.map((day) => ({ day, pageViews: 300, visitors: 133, ticketClicks: 2, mapOpens: 4 })),
  paths: [
    { path: "/programme", title: "Programme", views: 500 },
    { path: "/fr/artistes/b%C3%A9b%C3%A9", title: "Bébé", views: 300 },
    { path: "other", title: null, views: 100 },
  ],
  locales: [
    { locale: "en", views: 600 },
    { locale: "fr", views: 300 },
  ],
  countries: [
    { code: "FR", visitors: 300 },
    { code: "ZZ", visitors: 100 },
  ],
  devices: [
    { value: "mobile", visitors: 300 },
    { value: "desktop", visitors: 100 },
  ],
  browsers: [
    { value: "safari", visitors: 250 },
    { value: "other", visitors: 150 },
  ],
  operatingSystems: [{ value: "ios", visitors: 400 }],
};

/** Answers `GET /v1/insights` by its section, and records each query. */
function serve(sections: Partial<Record<string, unknown>>) {
  const reads: URLSearchParams[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    let body: unknown = { items: [], nextCursor: null };
    if (url.pathname.startsWith("/v1/insights")) {
      reads.push(url.searchParams);
      const section = url.searchParams.get("section")!;
      body = {
        event: event.id,
        section,
        from: url.searchParams.get("from"),
        to: url.searchParams.get("to"),
        timeZone: "Europe/Paris",
        [section]: sections[section],
      };
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return reads;
}

const at = (tab: string) => `/?tab=${tab}&from=${FROM}&to=${TO}`;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the range and the address", () => {
  it("reads the tab and the days of the address, else the overview of the last 30 days", () => {
    expect(readInsightsSearch({ tab: "push", from: FROM, to: TO })).toEqual({
      tab: "push",
      from: FROM,
      to: TO,
    });
    expect(readInsightsSearch({ tab: "nope", from: "July" })).toEqual({
      tab: "overview",
      from: undefined,
      to: undefined,
    });
    const now = new Date("2027-07-10T23:30:00Z");
    // Already the 11th in Paris.
    expect(todayIn("Europe/Paris", now)).toBe("2027-07-11");
    expect(lastDays("Europe/Paris", 30, now)).toEqual({ from: "2027-06-12", to: "2027-07-11" });
    expect(rangeOf({ from: FROM, to: TO }, "Europe/Paris")).toEqual({ from: FROM, to: TO });
  });

  it("accepts a range in order of at most a year", () => {
    expect(validRange({ from: FROM, to: FROM })).toBe(true);
    expect(validRange({ from: TO, to: FROM })).toBe(false);
    expect(validRange({ from: FROM, to: addDays(FROM, 365) })).toBe(true);
    expect(validRange({ from: FROM, to: addDays(FROM, 366) })).toBe(false);
    expect(validRange({ from: "", to: TO })).toBe(false);
  });

  it("folds the hourly curve into hours of the day", () => {
    const h = sessionsByHourOfDay(overview(true).hours);
    expect(h).toHaveLength(24);
    expect(h[21]).toBe(500);
    expect(h.reduce((a, b) => a + b, 0)).toBe(500);
  });

  it("writes CSV that a spreadsheet does not run as a formula", () => {
    expect(
      toCsv(
        ["Title", "Views"],
        [
          ["=cmd", 5],
          ['A "quoted", title', 1],
          [null, 0],
        ],
      ),
    ).toBe(`Title,Views\r\n'=cmd,5\r\n"A ""quoted"", title",1\r\n,0\r\n`);
  });
});

describe("the insights screen", () => {
  it("shows the overview's numbers, its charts and its tables for the days of the address", async () => {
    const reads = serve({ overview: overview(true) });
    renderInApp(<InsightsScreen />, { router: at("overview") });
    expect((await screen.findByTestId("insight-installs")).textContent).toBe("1,200");
    expect(reads[0]!.get("from")).toBe(FROM);
    expect(reads[0]!.get("to")).toBe(TO);
    expect(reads[0]!.get("event")).toBe(event.id);
    expect(screen.getByTestId("insight-sessions").textContent).toBe("3,000");
    expect(screen.getByTestId("insight-average").textContent).toBe("4 min 32 s");
    expect(screen.getByTestId("insight-per-active").textContent).toBe("2.5");
    expect(screen.getByTestId("insight-notifications").textContent).toBe("600 (50%)");
    const charts = screen.getAllByTestId("insights-chart");
    expect(charts).toHaveLength(2);
    expect(within(charts[0]!).getByRole("img").getAttribute("aria-label")).toContain(
      "3,000 in all, 1,500 at most",
    );
    const days = within(screen.getByTestId("insights-days")).getAllByRole("row");
    expect(days).toHaveLength(4);
    expect(days[3]!.textContent).toContain("1,500");
    expect(screen.getByRole("button", { name: "Export Per day as CSV" })).toBeTruthy();
    expect(screen.getByText("Phone languages")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("offers a venue the last 12 months in place of an edition's days", async () => {
    serve({ overview: overview(true) });
    renderInApp(<InsightsScreen />, { router: at("overview"), ctx: venueCtx });
    await screen.findByTestId("insight-installs");
    const period = screen.getByRole("combobox", { name: "Period" });
    const options = within(period)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toContain("Last 12 months");
    expect(options.some((o) => o?.startsWith("Fest:"))).toBe(false);
  });

  it("reads as zeros and a sentence, with no chart, before anything is counted", async () => {
    serve({ overview: overview(false) });
    renderInApp(<InsightsScreen />, { router: at("overview") });
    expect((await screen.findByTestId("insight-sessions")).textContent).toBe("0");
    expect(screen.getByTestId("insight-average").textContent).toBe("–");
    expect(screen.queryByTestId("insights-chart")).toBeNull();
    expect(screen.getAllByText(/No app use counted in these days/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("No install yet.")).toHaveLength(3);
  });

  it("moves between tabs in the address, reading only the open one", async () => {
    const reads = serve({ overview: overview(true), push });
    renderInApp(<InsightsScreen />, { router: at("overview") });
    await screen.findByTestId("insight-installs");
    await userEvent.click(screen.getByRole("tab", { name: "Notifications" }));
    const table = await screen.findByTestId("insights-notifications");
    expect(address.href).toContain("tab=push");
    expect(reads.map((r) => r.get("section"))).toEqual(["overview", "push"]);
    expect(table.textContent).toContain("Doors open at 16:00");
    expect(table.textContent).toContain("30%");
    expect(screen.getByTestId("insight-push-share").textContent).toBe("50%");
  });

  it("shows views and favorites per item, filtered by kind", async () => {
    serve({ content });
    renderInApp(<InsightsScreen />, { router: at("content") });
    const items = await screen.findByTestId("insights-items");
    expect(within(items).getAllByRole("row")).toHaveLength(3);
    await userEvent.click(within(items).getByRole("radio", { name: "Sessions" }));
    expect(within(items).getAllByRole("row")).toHaveLength(2);
    expect(items.textContent).toContain("Closing set");
    expect(screen.getByText("No page of the website was viewed in these days.")).toBeTruthy();
    const favorites = within(screen.getByTestId("insights-favorite-days")).getAllByRole("row");
    expect(favorites).toHaveLength(4);
    expect(favorites[2]!.textContent).toContain("37");
  });

  it("lists the partners with reach in the app and a link to each one's report", async () => {
    serve({ partners });
    renderInApp(<InsightsScreen />, { router: at("partners") });
    const table = await screen.findByTestId("insights-partners");
    expect(table.textContent).toContain("Lakeside Brewery");
    expect(table.textContent).toContain("4,000");
    expect(table.textContent).toContain("700");
    expect(table.textContent).toContain("Reach is exact in the app");
    const report = within(table).getByRole("link", { name: "Report of Lakeside Brewery" });
    expect(report.getAttribute("href")).toBe(
      `/o/test/e/fest/insights/partners/${PARTNER}?from=${FROM}&to=${TO}`,
    );
  });

  it("lists the banners and their numbers by place", async () => {
    serve({ promos });
    renderInApp(<InsightsScreen />, { router: at("promos") });
    const table = await screen.findByTestId("insights-promos");
    expect(table.textContent).toContain("Brewery, all weekend");
    expect(table.textContent).toContain("900");
    expect(table.textContent).toContain("3%");
    const slots = within(screen.getByTestId("insights-promo-slots")).getAllByRole("row");
    expect(slots[1]!.textContent).toContain("In the lineup");
    expect(slots[1]!.textContent).toContain("500");
    expect(slots[2]!.textContent).toContain("Where a block is placed");
  });

  it("says where website counts come from when there are none", async () => {
    serve({ website });
    renderInApp(<InsightsScreen />, { router: at("website") });
    expect((await screen.findByTestId("insight-page-views")).textContent).toBe("0");
    expect(screen.getAllByText(/usage statistics are on/).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("insights-chart")).toBeNull();
  });

  it("shows pages by path, languages, countries, devices, browsers and systems", async () => {
    serve({ website: visited });
    renderInApp(<InsightsScreen />, { router: at("website") });
    const paths = await screen.findByTestId("insights-paths");
    const rows = within(paths).getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(rows[1]!.textContent).toContain("/programme");
    expect(rows[1]!.textContent).toContain("Programme");
    // Shown decoded; the CSV keeps the path as served.
    expect(rows[2]!.textContent).toContain("/fr/artistes/bébé");
    expect(rows[3]!.textContent).toContain("Other paths");
    expect(screen.getByRole("button", { name: "Export Pages by path as CSV" })).toBeTruthy();
    const countries = screen.getByTestId("insights-countries");
    expect(countries.textContent).toContain("France");
    expect(countries.textContent).toContain("Unknown");
    expect(countries.textContent).toContain("75%");
    expect(screen.getByRole("button", { name: "Export Countries as CSV" })).toBeTruthy();
    expect(screen.getByTestId("insights-locales").textContent).toContain("French");
    expect(screen.getByTestId("insights-devices").textContent).toContain("Phone");
    const browsers = screen.getByTestId("insights-browsers").textContent;
    expect(browsers).toContain("Safari");
    expect(browsers).toContain("Other");
    expect(screen.getByTestId("insights-systems").textContent).toContain("iOS");
  });

  it("changes the days from a preset", async () => {
    serve({ overview: overview(true) });
    renderInApp(<InsightsScreen />, { router: at("overview") });
    await screen.findByTestId("insight-installs");
    const period = screen.getByRole("combobox", { name: "Period" });
    expect((period as HTMLSelectElement).value).toBe("");
    // The edition of the test event: July 9 to 11, 2027.
    await userEvent.selectOptions(period, "edition:00000000-0000-4000-8000-000000000002");
    await waitFor(() => expect(address.href).toContain("from=2027-07-09"));
    expect(address.href).toContain("to=2027-07-11");
  });

  it("is not shown to a role without insights:read", async () => {
    serve({ overview: overview(true) });
    renderInApp(<InsightsScreen />, { router: at("overview"), role: "viewer" });
    expect(
      await screen.findByText(
        "Insights are open to the organization's owners, admins and editors.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
  });
});

describe("the partner's report", () => {
  it("is one page of the partner's counts, saying beside reach where it is exact", async () => {
    const reads = serve({ partners });
    renderInApp(<PartnerReportScreen partnerId={PARTNER} />, {
      router: `/?from=${FROM}&to=${TO}`,
    });
    const report = await screen.findByTestId("partner-report");
    expect(reads[0]!.get("partner")).toBe(PARTNER);
    expect(reads[0]!.get("section")).toBe("partners");
    expect(screen.getByTestId("insight-reach").textContent).toBe("700");
    expect(screen.getByTestId("insight-click-rate").textContent).toBe("2%");
    expect(report.textContent).toContain("Exact: each phone counted once.");
    expect(report.textContent).toContain("Not available on the website");
    const surfaces = within(screen.getByTestId("partner-surfaces")).getAllByRole("row");
    expect(surfaces[2]!.textContent).toContain("Not available");
    expect(screen.getByRole("button", { name: "Print" })).toBeTruthy();
    expect(report.textContent).toContain("Lakeside Brewery at 2027");
    expect(screen.queryByTestId("partner-promos")).toBeNull();
  });

  it("lists the partner's banners on their own lines", async () => {
    serve({ partners: { partners: [{ ...partners.partners[0]!, promos: [banner] }] } });
    renderInApp(<PartnerReportScreen partnerId={PARTNER} />, {
      router: `/?from=${FROM}&to=${TO}`,
    });
    const lines = await screen.findByTestId("partner-promos");
    expect(lines.textContent).toContain("Brewery, all weekend");
    expect(lines.textContent).toContain("600");
    expect(lines.textContent).toContain("not part of the logo's");
  });
});

describe("the sidebar", () => {
  it("lists Insights in the event's section for owners, admins and editors only", () => {
    const item = navItems().find((i) => i.id === "insights")!;
    expect(item.area).toBe("event");
    expect(item.to({ org: "o", event: "e", edition: "x" })).toBe("/o/o/e/e/insights");
    const can = (role: string) => (p: string) => (meFor(role).permissions as string[]).includes(p);
    expect(navPermitted(item, can("owner"))).toBe(true);
    expect(navPermitted(item, can("editor"))).toBe(true);
    expect(navPermitted(item, can("viewer"))).toBe(false);
  });
});
