/**
 * The schedule in the app screen: the screen that is one schedule (`ScheduleScreen`, which has no
 * golden image), the picks it reads from the screen's query, and what is on now.
 */
import { scheduleBlock, type SessionItem, type StoredBlock } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderAppScreen } from "../../src/app/index.ts";
import { timetableLayout, TIMETABLE_METRICS } from "../../src/app/blocks/schedule-timetable.tsx";
import { appPromoRequests } from "../../src/app/blocks/index.tsx";
import { appContext } from "../../src/app/render.tsx";
import { dataWithPromos, promoItem } from "../harness.ts";
import { STAGE_NOW, stageInput } from "./harness.ts";

const fixture = (name: string) =>
  scheduleBlock.fixtures.find((f) => f.name === name)!.block as StoredBlock;
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("schedule screen", () => {
  it("is the whole screen, with the days pinned under the bar and its buttons for the bar", () => {
    const { html, layout, bar, errors } = renderAppScreen(stageInput([fixture("timetable")]));
    expect(errors).toEqual([]);
    expect(layout).toBe("schedule");
    expect(html).toContain('class="oa-schedule-screen"');
    expect(html).toMatch(
      /\.oa-schedule-pinned\{position:sticky;inset-block-start:var\(--safe-top\)/,
    );
    const pinned = html.slice(
      html.indexOf('class="oa-schedule-pinned"'),
      html.indexOf('class="oa-schedule oa-schedule-whole"'),
    );
    expect(pinned).toContain('href="/screens/golden?day=2027-07-10"');
    expect(pinned).toContain(
      'data-day="2027-07-09" aria-label="Friday, July 9" aria-current="true"',
    );
    // The favorites filter and the switch to the list are the title bar's, which the frame draws.
    expect(pinned).not.toContain("oa-schedule-control");
    expect(bar).toEqual([
      {
        id: "favorites",
        icon: "heart",
        label: "My favorites",
        query: "favorites=1",
        on: false,
      },
      { id: "view", icon: "list", label: "List view", query: "view=list" },
    ]);
    // The first day's grid, and the session without a day under it.
    expect(html).toContain('class="oa-schedule-grid"');
    expect(html).toContain("Time to be announced");
  });

  it("keeps clear of what the frame's bars cover, and has no bar buttons among other blocks", () => {
    const whole = renderAppScreen({
      ...stageInput([fixture("timetable")]),
      insets: { top: 98, bottom: 83 },
    });
    expect(whole.html).toContain(":root{--safe-top:98px;--safe-bottom:83px}");
    expect(whole.html).toContain('data-app-screen="golden"');
    const plain = renderAppScreen(stageInput([fixture("timetable"), fixture("by-day")]));
    expect(plain.html).toContain(":root{--safe-top:0px;--safe-bottom:0px}");
    expect(plain.layout).toBe("blocks");
    expect(plain.bar).toEqual([]);
  });

  it("shows the picked day, as a list when asked", () => {
    const { html } = renderAppScreen(
      stageInput(
        [fixture("timetable")],
        { locale: "en" },
        { query: { day: "2027-07-10", view: "list" } },
      ),
    );
    expect(html).toContain(
      'data-day="2027-07-10" aria-label="Saturday, July 10" aria-current="true"',
    );
    expect(html).not.toContain('class="oa-schedule-grid"');
    expect(html).toContain("Midnight Choir");
    expect(html).not.toContain("Doors open");
  });

  it("leads back to the grid from the list, and off the favorites from them", () => {
    const { bar } = renderAppScreen(
      stageInput(
        [fixture("timetable")],
        { locale: "en" },
        { query: { day: "2027-07-10", view: "list", favorites: "1" } },
      ),
    );
    expect(bar.map((b) => [b.id, b.icon, b.query, b.on])).toEqual([
      ["favorites", "heart", "day=2027-07-10&view=list", true],
      ["view", "grid", "day=2027-07-10&favorites=1", undefined],
    ]);
  });

  it("shows one day at a time for a list grouped by day", () => {
    const { html, layout } = renderAppScreen(stageInput([fixture("by-day")]));
    expect(layout).toBe("schedule");
    expect(count(html, 'class="oa-schedule-days"')).toBe(1);
    expect(html).not.toContain('class="oa-schedule-group"');
    expect(html).toContain("Doors open");
    expect(html).not.toContain("Midnight Choir");
    // No timetable: no switch.
    expect(html).not.toContain("view=list");
  });

  it("keeps only the favorites, and says so when a day has none", () => {
    const some = renderAppScreen(
      stageInput([fixture("timetable")], { locale: "en" }, { query: { favorites: "1" } }),
    );
    expect(count(some.html, "data-session-id=")).toBe(1);
    expect(some.html).toContain("Night Shift");
    const none = renderAppScreen(
      stageInput(
        [fixture("timetable")],
        { locale: "en" },
        { query: { favorites: "1", day: "2027-07-11" } },
      ),
    );
    expect(none.html).toContain("None of your favorites here");
    expect(none.html).toContain('href="/screens/golden?day=2027-07-11"');
  });

  it("marks what is on now, dims what is over and draws the now line", () => {
    const now = new Date("2027-07-09T19:15:00Z");
    const list = renderAppScreen(stageInput([fixture("by-day")], { locale: "en" }, { now }));
    expect(count(list.html, 'data-odeon-now=""')).toBe(1);
    expect(list.html).toMatch(/data-session-id="[^"]+" data-odeon-now=""[^]*?Les Étoiles/);
    expect(count(list.html, "oa-schedule-row oa-schedule-over")).toBe(2);
    const grid = renderAppScreen(stageInput([fixture("timetable")], { locale: "en" }, { now }));
    expect(grid.html).toContain('data-odeon-axis="2027-07-09T14:00:00Z"');
    expect(grid.html).toContain('class="schedule-now" aria-hidden="true" style="--m:315"');
    // Places whose sessions are over go last.
    const lanes = [...grid.html.matchAll(/<h4>([^<]+)<\/h4>/g)].map((m) => m[1]);
    expect(lanes).toEqual(["Main stage", "The Club", "Main gate", "Talks tent"]);
  });
});

describe("promos on the schedule screen", () => {
  // 13 sessions on July 10 and 12 without a time: 25 rows, two promos.
  const sessions = Array.from({ length: 25 }, (_, i) => ({
    id: `5e550000-0000-4000-8000-${String(700 + i).padStart(12, "0")}`,
    title: `S${i}`,
    ...(i < 13 ? { startsAt: `2027-07-10T${String(10 + i).padStart(2, "0")}:00:00Z` } : {}),
    schemaVersion: 1,
  })) as unknown as SessionItem[];
  const input = (view?: string) =>
    stageInput(
      [fixture("timetable")],
      { locale: "en" },
      {
        data: dataWithPromos([promoItem(1, [{ slot: "schedule", weight: 1 }])], {
          now: STAGE_NOW,
          feeds: { sessions },
        }),
        query: { day: "2027-07-10", ...(view ? { view } : {}) },
      },
    );

  it("one day's list asks for a unit per timed session and one for those without a time", () => {
    const ctx = appContext(input("list"));
    expect(appPromoRequests(ctx, ctx.screen!.blocks).map((r) => r.request)).toEqual([
      { slot: "schedule", groups: [...Array.from({ length: 13 }, () => 1), 12] },
    ]);
  });

  it("one day's list shows them before a timed session and before the Time TBA heading", () => {
    const { html, errors } = renderAppScreen(input("list"));
    expect(errors).toEqual([]);
    expect(count(html, 'data-odeon-promo-slot="schedule"')).toBe(2);
    const body = html.slice(html.indexOf('class="oa-schedule oa-schedule-whole"'));
    expect(body.indexOf("oa-promo")).toBeLessThan(body.indexOf("data-session-id="));
    const tba = body.indexOf('class="oa-schedule-tba"');
    expect(body.lastIndexOf('class="oa-promo"', tba)).toBeGreaterThan(
      body.lastIndexOf("data-session-id=", tba),
    );
  });

  it("a block that shows the next few sessions or the lineup's first holds no slot", () => {
    const upNext = {
      id: "up-next",
      type: "schedule@1",
      props: {
        query: {
          source: "sessions",
          filter: { when: "next" },
          sort: "start",
          limit: 5,
        },
      },
    } as StoredBlock;
    const preview = {
      id: "lineup-preview",
      type: "lineup@1",
      variant: "grid",
      props: { query: { source: "participants", sort: "position", limit: 6 } },
    } as StoredBlock;
    const list = {
      ...fixture("timetable"),
      id: "whole",
      variant: "list",
    } as StoredBlock;
    const ctx = appContext({
      ...input("list"),
      snapshot: stageInput([upNext, preview, list]).snapshot,
    });
    expect(appPromoRequests(ctx, ctx.screen!.blocks).map((r) => r.key)).toEqual(["whole"]);
  });

  it("one day's grid shows none and keeps its slot in the draw, for no row", () => {
    const ctx = appContext(input());
    expect(appPromoRequests(ctx, ctx.screen!.blocks).map((r) => r.request)).toEqual([
      { slot: "schedule", rows: 0 },
    ]);
    const { html } = renderAppScreen(input());
    expect(html).toContain('class="oa-schedule-grid"');
    expect(html).not.toContain("data-odeon-promo");
  });
});

describe("cancelled sessions on the schedule screen", () => {
  /** The stage input with every session cancelled. */
  const cancelled = (block: StoredBlock, now: Date) => {
    const input = stageInput([block], { locale: "en" }, { now });
    const data = Object.create(input.data) as typeof input.data;
    data.query = (q) =>
      input.data
        .query(q)
        .map((s) =>
          q.source === "sessions" ? { ...(s as object), cancelledAt: "2027-07-01T10:00:00Z" } : s,
        );
    return { ...input, data };
  };
  const now = new Date("2027-07-09T19:15:00Z");

  it("marks each cancelled row with data-cancelled, so the page never puts it on now", () => {
    const { html } = renderAppScreen(cancelled(fixture("by-day"), now));
    const rows = count(html, "data-session-id=");
    expect(rows).toBeGreaterThan(0);
    expect(count(html, 'data-cancelled="true"')).toBe(rows);
    expect(html).not.toContain('data-odeon-now=""');
  });

  it("marks each cancelled slot of the timetable with data-cancelled", () => {
    const { html } = renderAppScreen(cancelled(fixture("timetable"), now));
    expect(html).toMatch(
      /class="oa-schedule-slot[^"]*" data-session-id="[^"]+" data-cancelled="true"/,
    );
    expect(html).not.toContain('data-odeon-now=""');
  });
});

describe("timetableLayout", () => {
  const session = (id: string, placeId: string | undefined, startsAt: string, endsAt?: string) =>
    ({ id, title: id, placeId, startsAt, endsAt }) as never;
  const places = [
    { id: "a", name: "A" },
    { id: "b", name: "B" },
  ] as never;
  const plan = timetableLayout({
    sessions: [
      session("1", "b", "2027-07-09T14:30:00Z", "2027-07-09T15:30:00Z"),
      session("2", "b", "2027-07-09T15:00:00Z", "2027-07-09T15:10:00Z"),
      session("3", "x", "2027-07-09T15:30:00Z"),
      session("4", "b", "2027-07-09T15:30:00Z", "2027-07-09T16:15:00Z"),
    ],
    places,
    noPlace: "Other places",
    favorites: new Set(["session:2"]),
    now: undefined,
    timeZone: "Europe/Paris",
    metrics: TIMETABLE_METRICS,
  });

  it("gives a lane to each place with a session, and one to the rest", () => {
    expect(plan.lanes.map((l) => [l.name, l.y, l.favorites])).toEqual([
      ["B", 34, 1],
      ["Other places", 34 + 30 + 2 * 62 + 10, 0],
    ]);
    expect(plan.height).toBe(34 + 30 + 2 * 62 + 10 + 30 + 62);
  });

  it("starts on the hour, and puts a session on the first row free at its start", () => {
    expect(new Date(plan.axisStart).toISOString()).toBe("2027-07-09T14:00:00.000Z");
    expect(plan.hours).toBe(3);
    expect(plan.width).toBe(14 + 3 * 240 + 14);
    const frames = Object.fromEntries(plan.cards.map((c) => [c.session.id, c]));
    expect(frames["1"]).toMatchObject({ x: 14 + 120, y: 64 + 4, width: 236, height: 52 });
    // Ten minutes are drawn as twenty, on the second row.
    expect(frames["2"]).toMatchObject({ x: 14 + 240, y: 64 + 62 + 4, width: 76 });
    expect(frames["4"]).toMatchObject({ y: 64 + 4 });
    // Without an end: 45 minutes.
    expect(frames["3"]).toMatchObject({ width: 176 });
  });
});

describe("schedule over many dates", () => {
  const venue = (name: string, query: Record<string, string> = {}, now?: string) =>
    renderAppScreen(
      stageInput(
        [fixture(name)],
        { locale: "en", venue: true },
        {
          query,
          ...(now ? { now: new Date(now) } : {}),
        },
      ),
    ).html;

  it("lists the agenda by month, each day's number beside its first row, with the season chips", () => {
    const html = venue("agenda");
    expect(
      [...html.matchAll(/class="oa-schedule-group oa-agenda-month" data-month="([^"]*)"/g)].map(
        (m) => m[1],
      ),
    ).toEqual(["2027-07", "2027-08", "2027-09", "2027-10", "2027-11"]);
    expect(count(html, 'class="oa-agenda-date" aria-hidden="true"><b>')).toBe(9);
    expect(html).toContain('<span class="oa-agenda-doors">Doors 7:30 PM</span>');
    expect(html).toContain(
      'href="/screens/golden?season=5ea50000-0000-4000-8000-000000000002" data-odeon-filter-value="5ea50000-0000-4000-8000-000000000002">2027/28</a>',
    );
    const autumn = venue("agenda", { season: "5ea50000-0000-4000-8000-000000000002" });
    expect(autumn).not.toContain('data-month="2027-07"');
  });

  it("keeps the favorites filter on the agenda", () => {
    const html = venue("archive", { favorites: "1" });
    expect(html).toContain("None of your favorites here");
  });

  it("opens the calendar on the next session's day of today's month, and steps through months with sessions", () => {
    const html = venue("calendar");
    expect(html).toContain('<div class="oa-calendar" data-month="2027-07">');
    expect(html).toMatch(/aria-label="Friday, July 9, 5 sessions" aria-current="true"/);
    expect(html).toContain(
      'href="/screens/golden?month=2027-06" role="button" aria-label="Previous month"',
    );
    expect(venue("calendar", { month: "2027-05" })).toContain(
      'class="oa-schedule-control oa-schedule-control-off" aria-hidden="true"',
    );
    expect(venue("calendar", { month: "2027-10", day: "2027-10-01" })).toContain(
      "Nothing on this day",
    );
    expect(venue("calendar", {}, "2027-07-25T10:00:00Z")).toContain('data-month="2027-08"');
  });

  it("gives a timetable of more than 14 days the compact day picker", () => {
    const html = venue("long-timetable");
    expect(html).not.toContain('class="oa-schedule-days"');
    expect(html).toContain('<summary aria-label="Pick a day: Friday, July 9">');
    expect(html).toContain(
      'href="/screens/golden?day=2027-06-25" role="button" aria-label="Previous day"',
    );
    expect(count(html, 'class="oa-daypick-month"')).toBe(7);
  });
});
