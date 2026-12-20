import { scheduleBlock, type BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { filtersOf, fixtureContext } from "../harness.ts";

const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;

const timetable = (props: Record<string, unknown> = {}, variant = "timetable"): BlockJson =>
  ({ id: "s", type: scheduleBlock.type, variant, props }) as BlockJson;
const at = (query?: string, now?: string) =>
  renderBlock(
    fixtureContext("en", { query, ...(now ? { now: new Date(now) } : {}) }),
    timetable({ heading: "Timetable" }),
  );
const selected = (html: string) => /data-day="([^"]*)" aria-current="true"/.exec(html)?.[1];
/** The titles drawn in each lane, by lane name. */
const lanes = (html: string) =>
  Object.fromEntries(
    html
      .split('<div class="schedule-lane"')
      .slice(1)
      .map((lane) => [
        /<h[34] class="schedule-lane-name">(?:<a [^>]*>)?([^<]*)/.exec(lane)![1],
        [...lane.matchAll(/<span class="schedule-slot-name">([^<]*)/g)].map((m) => m[1]),
      ]),
  );

describe("schedule@1 timetable", () => {
  it("draws the day's sessions in a lane per place under an hour ruler", () => {
    const html = at();
    expect(html).toMatch(/^<section data-block-id="s" class="band schedule schedule-timetable">/);
    expect(html).toContain('<h2 class="block-heading">Timetable</h2>');
    expect(lanes(html)).toEqual({
      "Main stage": ["Midnight Choir"],
      "Talks tent": ["Exhibition match", "Sound engineering 101"],
    });
    // 14:00 to 00:30 in Paris: eleven hours, the first on the hour of the first session.
    expect(html).toContain('style="--minutes:660"');
    expect(count(html, /class="schedule-hour"/g)).toBe(11);
    expect(html).toContain(
      '<span class="schedule-hour" style="--m:0"><time datetime="2027-07-10T12:00:00Z">2:00 PM</time></span>',
    );
    // A session sits at its start, as long as it lasts.
    expect(html).toContain(
      '<li class="schedule-slot" data-session-id="5e550000-0000-4000-8000-000000000007" style="--m:120;--d:60;--row:0">',
    );
    expect(html).toContain(
      '<time class="schedule-slot-time" datetime="2027-07-10T14:00:00Z" data-odeon-time-end="2027-07-10T15:00:00Z">4:00',
    );
  });

  it("shows the day `?day=` names, and ignores one the schedule does not have", () => {
    expect(selected(at("day=2027-07-11"))).toBe("2027-07-11");
    expect(lanes(at("day=2027-07-11"))).toEqual({
      "Main gate": ["Last shuttle"],
      "Main stage": ["Les Étoiles", "Midnight Choir"],
    });
    expect(selected(at("day=2027-07-12"))).toBe("2027-07-10");
    expect(selected(at("day=nope"))).toBe("2027-07-10");
  });

  it("keeps a festival day until the event's day boundary: a set after midnight is the evening's", () => {
    // Aurore starts at 00:30 on Saturday in Paris; the day starts at 06:00.
    const friday = at("day=2027-07-09");
    expect(lanes(friday)["The Club"]).toEqual(["Night Shift", "Aurore"]);
    expect(lanes(at("day=2027-07-10"))["The Club"]).toBeUndefined();
    // At 04:00 on Saturday the festival's Friday is still on.
    expect(selected(at(undefined, "2027-07-10T02:00:00Z"))).toBe("2027-07-09");
    expect(selected(at(undefined, "2027-07-10T04:00:00Z"))).toBe("2027-07-10");
  });
});

describe("schedule@1 visitor filter", () => {
  const ELECTRONIC = "7a900000-0000-4000-8000-000000000001";
  const POP = "7a900000-0000-4000-8000-000000000002";
  /** The fixtures with a genre on every session: electronic on the even ones, pop on the others. */
  const tagged = (query?: string) => {
    const ctx = fixtureContext("en", { query });
    const data = ctx.data;
    ctx.data = {
      ...data,
      get: data.get.bind(data),
      bySlug: data.bySlug.bind(data),
      query: (q) => {
        const items = data.query(q);
        return q.source === "sessions"
          ? items.map((s, i) => ({ ...(s as object), tagIds: [i % 2 ? POP : ELECTRONIC] }))
          : items;
      },
    };
    return ctx;
  };
  const list = (query?: string, props: Record<string, unknown> = {}) =>
    renderBlock(tagged(query), {
      id: "s",
      type: scheduleBlock.type,
      props: { groupBy: "day", filterByTagKind: "genre", ...props },
    } as BlockJson);

  it("offers the tags as chips and hides what the pick leaves out, groups included", () => {
    const html = list();
    expect(html).toContain(
      '<section data-block-id="s" class="band schedule schedule-list" data-odeon-filtered="">',
    );
    expect(html).toContain('role="group" aria-label="Genre" data-odeon-filter="tag"');
    expect(filtersOf(html).tag!.map((o) => [o.label, o.href, o.checked])).toEqual([
      ["Electronic", `/?tag=${ELECTRONIC}`, false],
      ["French pop", `/?tag=${POP}`, false],
    ]);
    // The status line and the empty state.
    expect(count(html, / hidden=""/g)).toBe(2);
    expect(list(undefined, { filterLabel: "Style" })).toContain('aria-label="Style"');
    // Both picked keep every session.
    expect(count(list(`tag=${ELECTRONIC},${POP}`), /<li class="session"[^>]* hidden=""/g)).toBe(0);
    const picked = list(`tag=${POP}`);
    const sessions = [...picked.matchAll(/<li class="session"[^>]*>/g)].map((m) => m[0]);
    expect(sessions.filter((li) => li.includes("hidden")).length).toBe(
      sessions.filter((li) => li.includes(`data-odeon-tags="${ELECTRONIC}"`)).length,
    );
    expect(sessions.some((li) => li.includes("hidden"))).toBe(true);
  });
});

describe("schedule@1 session states", () => {
  const CANCELLED = "5e550000-0000-4000-8000-000000000007";
  /** The fixture context with sessions changed by id. */
  const changedContext = (changes: Record<string, object>) => {
    const ctx = fixtureContext("en");
    const data = Object.create(ctx.data) as typeof ctx.data;
    data.query = (q) =>
      ctx.data.query(q).map((s) => {
        const change = q.source === "sessions" ? changes[(s as { id: string }).id] : undefined;
        return change ? { ...(s as object), ...change } : s;
      });
    return { ...ctx, data };
  };
  const cancelledContext = () =>
    changedContext({ [CANCELLED]: { cancelledAt: "2027-07-09T10:00:00Z" } });

  it("keeps a cancelled session in the list, labelled and marked", () => {
    const html = renderBlock(cancelledContext(), timetable({}, "list"));
    expect(html).toMatch(
      new RegExp(`<li class="session" data-session-id="${CANCELLED}" data-cancelled="[^"]*"`),
    );
    expect(html).toContain(
      '<span class="session-cancelled" data-status="cancelled">Cancelled</span>',
    );
    expect(count(html, /data-cancelled=/g)).toBe(1);
  });
});

describe("schedule@1 over many dates", () => {
  const venue = (variant: string, props: Record<string, unknown>, query?: string, now?: string) =>
    renderBlock(
      fixtureContext("en", { venue: true, query, ...(now ? { now: new Date(now) } : {}) }),
      { id: "v", type: scheduleBlock.type, variant, props } as BlockJson,
    );
  const ids = (html: string) =>
    [...html.matchAll(/class="agenda-row" data-session-id="[^"]*0(\d{3})"/g)].map((m) =>
      Number(m[1]),
    );

  const AGENDA = {
    heading: "Programme",
    query: { source: "sessions", filter: { from: "2027-07-12" }, sort: "start" },
    pageSize: 6,
  };

  it("filters by season and by tag on the server, back to the first page", () => {
    const props = { ...AGENDA, filterBySeason: true, filterByTagKind: "genre" };
    const html = venue("agenda", props, "page=2");
    // Not filtered in place: the runtime follows the options' links.
    expect(html).not.toContain("data-odeon-filtered");
    expect(html).not.toContain("data-odeon-item");
    expect(html).toContain('<nav class="chips" aria-label="Seasons">');
    expect(html).toContain('<a href="/?season=5ea50000-0000-4000-8000-000000000002">2027/28</a>');
    // The summer holds no season: picking one leaves something out, so it is offered.
    const season = venue("agenda", props, "season=5ea50000-0000-4000-8000-000000000002");
    expect(ids(season)).toEqual([110, 111, 112, 113, 114]);
    expect(season).toContain(
      'href="/?season=5ea50000-0000-4000-8000-000000000002" aria-current="true"',
    );
    const june = { ...props, query: { ...AGENDA.query, filter: { from: "2027-06-01" } } };
    // A session holds its own tags, its activities' and its participants'.
    expect(ids(venue("agenda", june, "tag=7a900000-0000-4000-8000-000000000001"))).toEqual([
      5, 8, 13, 9, 108, 114,
    ]);
    expect(ids(venue("agenda", june, "tag=7a900000-0000-4000-8000-000000000002"))).toEqual([
      104, 3, 5, 8, 13, 9,
    ]);
    // Several tags keep a session holding either; each option toggles its tag.
    const tags = "tag=7a900000-0000-4000-8000-000000000002,7a900000-0000-4000-8000-000000000001";
    const either = venue("agenda", june, tags);
    expect(ids(either)).toEqual([104, 3, 5, 8, 13, 9]);
    expect(ids(venue("agenda", june, `${tags}&page=2`))).toEqual([108, 114]);
    expect(filtersOf(either).tag!.map((o) => [o.checked, o.href])).toEqual([
      [true, "/?tag=7a900000-0000-4000-8000-000000000002"],
      [true, "/?tag=7a900000-0000-4000-8000-000000000001"],
    ]);
    expect(either).toContain('<a href="/" data-odeon-filter-clear-all="">Clear all</a>');
    // A season it does not offer picks nothing.
    expect(ids(venue("agenda", props, "season=nope"))).toEqual([105, 106, 107, 108, 109, 110]);
  });

  const CALENDAR = { query: { source: "sessions", sort: "start" } };
  const month = (html: string) => /class="calendar-month"[^>]*data-month="([^"]*)"/.exec(html)?.[1];
  const picked = (html: string) =>
    /<td[^>]*data-day="([^"]*)">\n?<a [^>]*aria-current="true"/.exec(html)?.[1];

  it("opens the calendar on today's month and day, weeks starting on the locale's first weekday", () => {
    const html = venue("calendar", CALENDAR);
    expect(month(html)).toBe("2027-07");
    expect(picked(html)).toBe("2027-07-10");
    expect(html).toContain('<table class="calendar-grid" aria-labelledby="calendar-v">');
    expect(html).toMatch(/<thead>\s*<tr>\s*<th scope="col" abbr="Sunday">Sun<\/th>/);
    const de = renderBlock(fixtureContext("de", { venue: true }), {
      id: "v",
      type: scheduleBlock.type,
      variant: "calendar",
      props: CALENDAR,
    } as BlockJson);
    expect(de).toMatch(/<thead>\s*<tr>\s*<th scope="col" abbr="Montag">Mo\.?<\/th>/);
    // Every day is a link with its whole date, and the picked day's sessions are listed.
    expect(html).toContain(
      '<a href="/?month=2027-07&amp;day=2027-07-16" rel="nofollow" aria-label="Friday, July 16: 2 sessions">',
    );
    expect(html).toContain(
      '<a href="/?month=2027-07&amp;day=2027-07-12" rel="nofollow" aria-label="Monday, July 12: nothing on">',
    );
    expect(html).toContain('<h3 class="calendar-day-name">Saturday, July 10</h3>');
    expect(html).toContain('data-session-id="5e550000-0000-4000-8000-000000000007"');
  });
});
