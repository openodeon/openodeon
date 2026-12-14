import {
  FIXTURE_CATEGORIES,
  FIXTURE_PLACES,
  fixturePages,
  scheduleBlock,
  type BlockJson,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { addPage, filtersOf, fixtureContext, goldenBlock, render } from "../harness.ts";

goldenBlock("schedule");

const LEGAL = fixturePages[1]!.id;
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

  it("offers every festival day as a link, and opens today's without a script", () => {
    const html = at();
    expect(html).toContain('<nav class="schedule-days" aria-label="Days" data-odeon-param="day">');
    expect(html).toContain('<a href="/?day=2027-07-09" data-day="2027-07-09">Friday, July 9</a>');
    expect(html).toContain(
      '<a href="/?day=2027-07-10" data-day="2027-07-10" aria-current="true">Saturday, July 10</a>',
    );
    expect(count(html, /<a href="\/\?day=/g)).toBe(3);
    // The day is named for screen readers; the tabs name it for the eye.
    expect(html).toContain(
      '<h3 class="schedule-group visually-hidden" data-group="2027-07-10">Saturday, July 10</h3>',
    );
    expect(html).toContain('role="region" aria-label="Saturday, July 10" tabindex="0"');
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

  it("opens the first day before the edition and after it", () => {
    expect(selected(at(undefined, "2027-02-01T12:00:00Z"))).toBe("2027-07-09");
    expect(selected(at(undefined, "2027-08-01T12:00:00Z"))).toBe("2027-07-09");
  });

  it("stacks sessions that overlap in one lane", () => {
    const friday = at("day=2027-07-09");
    const club = friday.split('<div class="schedule-lane"').find((l) => l.includes("The Club"))!;
    expect(club).toContain('style="--rows:2"');
    expect(club).toMatch(/--m:420;--d:120;--row:0">.*Night Shift/);
    expect(club).toMatch(/--m:510;--d:120;--row:1">.*Aurore/);
  });

  it("lists the day's sessions without a time under the lanes, and leaves out those without a day", () => {
    const html = at();
    expect(html).toContain('<h4 class="small-heading">Time to be announced</h4>');
    expect(html).toContain(
      '<span class="schedule-untimed-name">Secret set</span> <span class="schedule-untimed-place">Main stage</span>',
    );
    expect(at("day=2027-07-09")).not.toContain("schedule-untimed");
    for (const day of ["2027-07-09", "2027-07-10", "2027-07-11"]) {
      expect(at(`day=${day}`)).not.toContain("Silent disco");
    }
  });

  it("links a session with one participant to their page, and a place to its page", () => {
    const ctx = fixtureContext("en", {
      query: "day=2027-07-09",
      change: (s) => (s.site!.detailPages = { participants: LEGAL, places: addPage(s, "places") }),
    });
    const html = renderBlock(ctx, timetable({ heading: "Timetable" }));
    expect(html).toContain(
      '<a href="/legal/les-etoiles"><span class="schedule-slot-name">Les Étoiles</span>',
    );
    expect(html).toContain(
      '<h4 class="schedule-lane-name"><a href="/places/main-stage">Main stage</a></h4>',
    );
    // Without detail pages nothing is a link: no dead address.
    expect(at("day=2027-07-09")).not.toMatch(/<a (?!href="\/\?day=)/);
  });

  it("puts sessions whose place is not known in a lane of their own, by its first start", () => {
    const ctx = fixtureContext("en", { query: "day=2027-07-09" });
    const data = {
      ...ctx.data,
      query: (q: Parameters<typeof ctx.data.query>[0]) =>
        q.source === "places"
          ? ctx.data.query(q).filter((p) => (p as { id: string }).id !== FIXTURE_PLACES.club)
          : ctx.data.query(q),
    };
    const names = Object.keys(lanes(renderBlock({ ...ctx, data }, timetable())));
    // 16:00, 17:00 and 21:00 in Paris, then The Club's 23:00, now at no known place.
    expect(names).toEqual(["Main gate", "Talks tent", "Main stage", "Place to be announced"]);
  });

  it("shows one day without tabs, under a visible heading", () => {
    const html = renderBlock(
      fixtureContext(),
      timetable({ query: { source: "sessions", filter: { day: "2027-07-11" }, sort: "start" } }),
    );
    expect(html).not.toContain("schedule-days");
    // Without a heading of its own the block is right under the page's h1: no level is skipped.
    expect(html).toContain(
      '<h2 class="schedule-group" data-group="2027-07-11">Sunday, July 11</h2>',
    );
    expect(html).toContain('<h3 class="schedule-lane-name">Main gate</h3>');
  });

  it("renders nothing for a query that resolves to nothing, the heading included", () => {
    const html = renderBlock(
      fixtureContext(),
      timetable({
        heading: "Timetable",
        query: { source: "sessions", filter: { day: "1999-01-01" } },
      }),
    );
    expect(html).toBe("");
  });

  it("shows the list when no session has a day", () => {
    const ctx = fixtureContext();
    const data = {
      ...ctx.data,
      query: (q: Parameters<typeof ctx.data.query>[0]) =>
        ctx.data.query(q).filter((s) => (s as { title?: string }).title === "Silent disco"),
    };
    const html = renderBlock({ ...ctx, data }, timetable());
    expect(html).toContain('class="band schedule schedule-list"');
    expect(html).toContain("Silent disco");
  });

  it("keys the page cache on the day", () => {
    const result = render("/", { query: "utm_source=x&day=2027-07-09" });
    expect(result.cacheQuery).toBe("day=2027-07-09");
    expect(selected(result.html)).toBe("2027-07-09");
  });
});

describe("schedule@1 list", () => {
  const list = (props: Record<string, unknown> = {}) =>
    renderBlock(fixtureContext(), {
      id: "s",
      type: scheduleBlock.type,
      props: { heading: "Programme", groupBy: "day", ...props },
    } as BlockJson);
  /** The titles under each group, by the group's `data-group`. */
  const sets = (html: string) =>
    Object.fromEntries(
      html
        .split('<div class="schedule-set"')
        .slice(1)
        .map((set) => [
          /data-group="([^"]*)"/.exec(set)![1],
          [...set.matchAll(/<span class="session-title">(?:<a [^>]*>)?([^<]*)/g)].map((m) => m[1]),
        ]),
    );

  it("groups by festival day: a set after midnight stays with the evening before", () => {
    const html = list();
    const days = sets(html);
    // Aurore starts at 00:30 on Saturday in Paris; the day starts at 06:00.
    expect(days["2027-07-09"]).toContain("Aurore");
    expect(days["2027-07-10"]).not.toContain("Aurore");
    expect(html).toContain(
      '<h3 class="schedule-group" data-group="2027-07-09">Friday, July 9</h3>',
    );
    // The same days as the timetable's tabs, and one group for what has no day.
    expect(Object.keys(days)).toEqual(["2027-07-09", "2027-07-10", "2027-07-11", ""]);
  });

  it("says a session of a day has no time yet, in its day's group", () => {
    const html = list();
    expect(sets(html)["2027-07-10"]).toContain("Secret set");
    expect(html).toContain(
      '<span class="session-tba">Time to be announced</span><span class="session-title">Secret set</span>',
    );
  });

  it("marks a session that names no activity and no participant, and no other", () => {
    const marked = [
      ...list().matchAll(
        /<li class="session" data-session-id="[^"]*" data-label-only="true">.*?<span class="session-title">([^<]*)</g,
      ),
    ].map((m) => m[1]);
    expect(marked).toContain("Doors open");
    expect(marked).not.toContain("Les Étoiles");
    expect(marked).not.toContain("Making of the festival");
  });

  it("puts sessions without any day last, under a heading that says so once", () => {
    const html = list();
    expect(sets(html)[""]).toEqual(["Silent disco"]);
    expect(html).toContain(
      '<h3 class="schedule-group" data-group="">Time to be announced</h3><ol class="sessions"><li class="session" data-session-id="5e550000-0000-4000-8000-000000000012" data-label-only="true"><span class="session-title">Silent disco</span>',
    );
    // Without groups, each row says it.
    expect(list({ groupBy: undefined })).toContain(
      '<span class="session-tba">Time to be announced</span><span class="session-title">Silent disco</span>',
    );
  });

  it("moves its group headings up when it has no heading of its own", () => {
    expect(list({ heading: undefined })).toContain(
      '<h2 class="schedule-group" data-group="2027-07-09">Friday, July 9</h2>',
    );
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

  it("offers no filter when the sessions hold fewer than two tags of the kind", () => {
    // The talks: neither they nor their activities hold a genre.
    const html = renderBlock(fixtureContext(), {
      id: "s",
      type: scheduleBlock.type,
      props: {
        query: { source: "sessions", filter: { categoryId: FIXTURE_CATEGORIES.talks } },
        filterByTagKind: "genre",
      },
    } as BlockJson);
    expect(html).not.toContain("data-odeon-filter");
    expect(html).not.toContain("data-odeon-item");
  });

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

  it("counts a timetable's options over the day shown, dimming none: a pick holds across days", () => {
    // Seven genres, one per session in turn: a bar, and the day shown holds only some of them.
    const ctx = fixtureContext("en");
    const data = ctx.data;
    const genres = Array.from({ length: 7 }, (_, i) => ({
      id: `7a900000-0000-4000-8000-00000000009${i}`,
      name: `Genre ${i}`,
      kind: "genre",
      position: i,
    }));
    ctx.data = {
      ...data,
      get: data.get.bind(data),
      bySlug: data.bySlug.bind(data),
      query: (q) => {
        if (q.source === "tags") return genres as never;
        const items = data.query(q);
        return q.source === "sessions"
          ? items.map((s, i) => ({ ...(s as object), tagIds: [genres[i % 7]!.id] }))
          : items;
      },
    };
    const html = renderBlock(ctx, timetable({ filterByTagKind: "genre" }));
    expect(html).toContain('data-odeon-filters="" data-odeon-filter-undimmed=""');
    const tag = filtersOf(html).tag!;
    expect(tag).toHaveLength(7);
    expect(tag.some((o) => o.count === 0)).toBe(true);
    expect(tag.every((o) => !o.disabled && o.href)).toBe(true);
  });

  it("filters the timetable's slots too, and names the ruler's start for the now line", () => {
    const html = renderBlock(tagged(`tag=${POP}`), timetable({ filterByTagKind: "genre" }));
    expect(html).toContain('data-odeon-axis="2027-07-10T12:00:00Z" data-odeon-axis-minutes="660"');
    expect(count(html, /<li class="schedule-slot"[^>]*data-odeon-item=""/g)).toBe(3);
    expect(count(html, /<li class="schedule-slot"[^>]* hidden=""/g)).toBeGreaterThan(0);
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

  it("keeps a cancelled session on the timetable, labelled and marked", () => {
    const html = renderBlock(cancelledContext(), timetable());
    expect(html).toMatch(
      new RegExp(`<li class="schedule-slot" data-session-id="${CANCELLED}" data-cancelled="[^"]*"`),
    );
    expect(html).toContain(
      '<span class="schedule-slot-cancelled" data-status="cancelled">Cancelled</span>',
    );
  });

  const POSTPONED = "5e550000-0000-4000-8000-000000000002";
  const SOLD_OUT = "5e550000-0000-4000-8000-000000000006";
  const tickets = { links: [{ kind: "tickets", url: "https://tickets.example/t" }] };
  const states = () =>
    changedContext({
      [CANCELLED]: { cancelledAt: "2027-07-09T10:00:00Z", ...tickets },
      [POSTPONED]: { postponedAt: "2027-07-09T10:00:00Z", ...tickets },
      [SOLD_OUT]: { availability: "soldOut", ...tickets },
    });
  const row = (html: string, id: string) =>
    new RegExp(`<li class="session" data-session-id="${id}".*?</li>`).exec(html)?.[0] ?? "";

  it("labels a postponed session, and gives the list's rows a ticket button or sold out", () => {
    const html = renderBlock(states(), timetable({}, "list"));
    expect(row(html, POSTPONED)).toContain(
      '<span class="session-cancelled" data-status="postponed">Postponed</span>',
    );
    expect(row(html, POSTPONED)).toContain(
      '<a class="session-buy" href="https://tickets.example/t" rel="noopener">Tickets</a>',
    );
    // Sold out once, in the ticket button's place.
    expect(row(html, SOLD_OUT)).toContain(
      '<span class="session-buy is-sold-out" aria-disabled="true">Sold out</span>',
    );
    expect(count(row(html, SOLD_OUT), /Sold out/g)).toBe(1);
    // A cancelled session sells nothing.
    expect(row(html, CANCELLED)).not.toContain("session-buy");
  });

  it("labels a sold-out session on the timetable, which has no ticket button", () => {
    const html = renderBlock(states(), timetable());
    expect(html).toContain(
      '<span class="schedule-slot-cancelled" data-status="soldOut">Sold out</span>',
    );
    expect(html).not.toContain("session-buy");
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
  const months = (html: string) => [...html.matchAll(/data-month="([^"]*)"/g)].map((m) => m[1]);
  const AGENDA = {
    heading: "Programme",
    query: { source: "sessions", filter: { from: "2027-07-12" }, sort: "start" },
    pageSize: 6,
  };

  it("lists the agenda by month, then by day, a page at a time", () => {
    const html = venue("agenda", AGENDA);
    expect(html).toMatch(/^<section data-block-id="v" class="band schedule schedule-agenda">/);
    expect(months(html)).toEqual(["2027-07", "2027-08", "2027-09"]);
    expect(ids(html)).toEqual([105, 106, 107, 108, 109, 110]);
    expect(html).toContain('<h3 class="schedule-group">July</h3>');
    // The date is read out whole, its number and weekday are for the eye.
    expect(html).toContain('<span class="visually-hidden">Friday, July 16</span>');
    expect(html).toContain('<span class="agenda-doors">Doors 7:30 PM</span>');
    expect(html).toContain('<nav class="pager" aria-label="Programme pages">');
    expect(html).toContain('<a href="/?page=2" rel="next">');
    // Page 2 picks up within September, which it names again.
    const two = venue("agenda", AGENDA, "page=2");
    expect(months(two)).toEqual(["2027-09", "2027-10", "2027-11"]);
    expect(ids(two)).toEqual([111, 112, 113, 114]);
    expect(two).toContain('<a href="/" rel="prev">');
  });

  it("names the year of a month or a day of another year than today's", () => {
    const html = venue("agenda", AGENDA, undefined, "2026-12-01T12:00:00Z");
    expect(html).toContain('<h3 class="schedule-group">July 2027</h3>');
    expect(html).toContain('<span class="visually-hidden">Friday, July 16, 2027</span>');
  });

  it("reads as an archive with `startDesc`, its sessions with their pictures or their participant's", () => {
    const html = venue("agenda", {
      query: { source: "sessions", filter: { when: "past" }, sort: "startDesc" },
    });
    expect(months(html)).toEqual(["2027-07", "2027-06", "2027-05"]);
    expect(ids(html).slice(-4)).toEqual([104, 103, 102, 101]);
    // Without a heading of its own, a month is the block's first level.
    expect(html).toContain('<h2 class="schedule-group">June</h2>');
    const juneShow = html.slice(
      html.indexOf('data-session-id="5e550000-0000-4000-8000-000000000104"'),
    );
    expect(juneShow.slice(0, juneShow.indexOf("</li>"))).toContain('class="agenda-thumb"');
    expect(html).toContain(
      '<span class="session-buy agenda-buy is-sold-out" aria-disabled="true">',
    );
  });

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

  it("offers no season chips without seasons, or when one season holds every session", () => {
    const festival = renderBlock(fixtureContext(), {
      id: "s",
      type: scheduleBlock.type,
      variant: "agenda",
      props: { filterBySeason: true },
    } as BlockJson);
    expect(festival).not.toContain('aria-label="Seasons"');
    const autumn = venue("agenda", {
      query: { source: "sessions", filter: { from: "2027-09-01" }, sort: "start" },
      filterBySeason: true,
    });
    expect(autumn).not.toContain('aria-label="Seasons"');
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

  it("opens on the next session's month once today's has none left, and the last after the last", () => {
    expect(month(venue("calendar", CALENDAR, undefined, "2027-07-25T12:00:00Z"))).toBe("2027-08");
    expect(picked(venue("calendar", CALENDAR, undefined, "2027-07-25T12:00:00Z"))).toBe(
      "2027-08-06",
    );
    expect(month(venue("calendar", CALENDAR, undefined, "2028-02-01T12:00:00Z"))).toBe("2027-11");
    expect(month(venue("calendar", CALENDAR, undefined, "2027-01-01T12:00:00Z"))).toBe("2027-05");
  });

  it("steps through the months that have sessions only, by links that work without a script", () => {
    const july = venue("calendar", CALENDAR);
    expect(july).toContain(
      '<a class="calendar-step" href="/?month=2027-06" rel="prev" aria-label="Previous month: June">',
    );
    expect(july).toContain('<a class="calendar-today" href="/">Today</a>');
    const may = venue("calendar", CALENDAR, "month=2027-05");
    expect(month(may)).toBe("2027-05");
    expect(picked(may)).toBe("2027-05-14");
    expect(may).not.toContain('rel="prev"');
    expect(venue("calendar", CALENDAR, "month=2027-11")).not.toContain('rel="next"');
    // A month without sessions, or not a month, is not shown: the calendar opens as it would.
    expect(month(venue("calendar", CALENDAR, "month=2027-12"))).toBe("2027-07");
    expect(month(venue("calendar", CALENDAR, "month=x"))).toBe("2027-07");
    // A day picks its month too, and lists a day without sessions as such.
    const day = venue("calendar", CALENDAR, "day=2027-09-24");
    expect([month(day), picked(day)]).toEqual(["2027-09", "2027-09-24"]);
    const empty = venue("calendar", CALENDAR, "month=2027-09&day=2027-09-02");
    expect(empty).toContain('<p class="calendar-none">Nothing on this day.</p>');
  });

  it("keys the page cache on the month and the season", () => {
    const result = render("/", { query: "month=2027-08&season=x&utm_source=y" });
    expect(result.cacheQuery).toBe("month=2027-08&season=x");
  });

  it("gives a timetable of more than 14 days a compact day picker, by month", () => {
    const html = venue("timetable", CALENDAR);
    expect(html).not.toContain('class="schedule-days"');
    expect(html).toContain(
      '<nav class="schedule-daynav" aria-label="Days" data-odeon-param="day">',
    );
    expect(html).toContain(
      '<a class="schedule-daynav-step" href="/?day=2027-07-09" rel="prev" aria-label="Previous day: Friday, July 9">',
    );
    expect(html).toContain(
      '<a class="schedule-daynav-step" href="/?day=2027-07-11" rel="next" aria-label="Next day: Sunday, July 11">',
    );
    expect(html).toContain(
      '<summary aria-label="Pick a day: Saturday, July 10">Saturday, July 10</summary>',
    );
    expect(count(html, /<p class="small-heading">/g)).toBe(7);
    expect(count(html, /data-day="2027-/g)).toBe(16);
    // The first day has no previous one.
    expect(venue("timetable", CALENDAR, "day=2027-05-14")).toMatch(
      /<span class="schedule-daynav-step" aria-hidden="true">\s*<\/span>\s*<details/,
    );
  });

  it("keeps a link per day up to 14 days", () => {
    const html = venue("timetable", {
      query: { source: "sessions", filter: { to: "2027-07-23" }, sort: "start" },
    });
    expect(html).toContain('<nav class="schedule-days"');
    expect(html).not.toContain("schedule-daynav");
  });
});
