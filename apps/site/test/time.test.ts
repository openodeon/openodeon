import { pageUsesWhen } from "@openodeon/renderer-web";
import { fixtureSiteSnapshot } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  eventClock,
  festivalDay,
  pathUsesWhen,
  sessionBoundaries,
  withBoundaries,
} from "../src/time.ts";

// Europe/Paris, days start at 06:00, the edition runs from 9 to 11 July 2027.
const event = {
  ...fixtureSiteSnapshot.event,
  startsOn: "2027-07-09",
  endsOn: "2027-07-11",
};
const at = (iso: string) => new Date(iso);

describe("festivalDay", () => {
  const paris = { timeZone: "Europe/Paris", dayStartsAt: "06:00" };

  it("is the day that started at dayStartsAt in the edition's zone", () => {
    // 03:59Z is 05:59 in Paris: still the day before.
    expect(festivalDay(paris, Date.parse("2027-07-10T03:59:00Z"))).toEqual({
      day: "2027-07-09",
      next: Date.parse("2027-07-10T04:00:00Z"),
    });
    expect(festivalDay(paris, Date.parse("2027-07-10T04:00:00Z"))).toEqual({
      day: "2027-07-10",
      next: Date.parse("2027-07-11T04:00:00Z"),
    });
  });
});

describe("eventClock", () => {
  it("keys on the moment and the festival day", () => {
    const before = eventClock(event, at("2027-07-01T00:00:00Z"));
    expect(before.moment).toBe("before");
    expect(before.key).toBe("before.2027-06-30");
    // The next day boundary comes before the edition opens.
    expect(before.next).toBe(Date.parse("2027-07-01T04:00:00Z"));
  });

  it("changes at the moment transition", () => {
    // The window opens at midnight in Paris on the first day, before that day's 06:00 boundary.
    const eve = eventClock(event, at("2027-07-08T21:00:00Z"));
    expect(eve.moment).toBe("before");
    expect(eve.next).toBe(Date.parse("2027-07-08T22:00:00Z"));
    const during = eventClock(event, at("2027-07-08T22:00:00Z"));
    expect(during.next).toBe(Date.parse("2027-07-09T04:00:00Z"));
    expect(during.moment).toBe("during");
    expect(during.key).not.toBe(eve.key);
    const after = eventClock(event, at("2027-07-13T00:00:00Z"));
    expect(after.moment).toBe("after");
    // Nothing but the day changes any more.
    expect(after.next).toBe(Date.parse("2027-07-13T04:00:00Z"));
  });

  it("keeps a venue open, changing with the day only", () => {
    const { startsOn: _s, endsOn: _e, ...dateless } = event;
    const venue = { ...dateless, perpetual: true as const };
    const clock = eventClock(venue, at("2027-07-10T08:00:00Z"));
    expect(clock.moment).toBe("open");
    expect(clock.key).toBe("open.2027-07-10");
    expect(clock.next).toBe(Date.parse("2027-07-11T04:00:00Z"));
  });

  it("is the same key for two instants of one day and moment", () => {
    expect(eventClock(event, at("2027-07-10T08:00:00Z")).key).toBe(
      eventClock(event, at("2027-07-10T20:00:00Z")).key,
    );
  });
});

describe("session boundaries", () => {
  const boundaries = sessionBoundaries([
    { startsAt: "2027-07-10T12:00:00Z", endsAt: "2027-07-10T13:00:00Z" },
    { startsAt: "2027-07-10T13:00:00Z", endsAt: "2027-07-10T14:30:00Z" },
    { startsAt: null },
    {},
  ]);
  const clock = {
    key: "during.2027-07-10",
    next: Date.parse("2027-07-11T04:00:00Z"),
  };
  const ms = (iso: string) => Date.parse(iso);

  it("are sorted and distinct, and skip sessions without times", () => {
    expect(boundaries).toEqual([
      ms("2027-07-10T12:00:00Z"),
      ms("2027-07-10T13:00:00Z"),
      ms("2027-07-10T14:30:00Z"),
    ]);
  });

  it("add the last boundary passed to the key, and the next one bounds the page", () => {
    const early = withBoundaries(clock, boundaries, ms("2027-07-10T11:00:00Z"));
    expect(early).toEqual({
      key: "during.2027-07-10.0",
      next: ms("2027-07-10T12:00:00Z"),
    });
    const started = withBoundaries(clock, boundaries, ms("2027-07-10T12:00:00Z"));
    expect(started).toEqual({
      key: `during.2027-07-10.${ms("2027-07-10T12:00:00Z")}`,
      next: ms("2027-07-10T13:00:00Z"),
    });
    expect(withBoundaries(clock, boundaries, ms("2027-07-10T12:59:59Z")).key).toBe(started.key);
    // Past the last session, the day boundary is what is left.
    expect(withBoundaries(clock, boundaries, ms("2027-07-10T15:00:00Z")).next).toBe(clock.next);
    expect(withBoundaries({ key: "after.x", next: null }, [], 0)).toEqual({
      key: "after.x.0",
      next: null,
    });
  });
});

describe("a page of this week's or this month's sessions", () => {
  // A venue in Paris whose days start at 06:00. Sunday 1 November 2026, 05:00 in Paris, is still
  // Saturday 31 October: the week and the month change at 06:00, an hour later, with no session
  // starting or ending then.
  const { startsOn: _s, endsOn: _e, ...dateless } = event;
  const venue = { ...dateless, perpetual: true as const };
  const boundaries = sessionBoundaries([
    { startsAt: "2026-10-31T19:00:00Z", endsAt: "2026-10-31T21:00:00Z" },
    { startsAt: "2026-11-01T19:00:00Z" },
  ]);
  const ms = (iso: string) => Date.parse(iso);

  it("changes at the festival day boundary between two session boundaries", () => {
    const now = ms("2026-11-01T04:00:00Z");
    const time = withBoundaries(eventClock(venue, new Date(now)), boundaries, now);
    expect(time.next).toBe(ms("2026-11-01T05:00:00Z"));
    const after = withBoundaries(eventClock(venue, new Date(time.next!)), boundaries, time.next!);
    expect(after.key).not.toBe(time.key);
    expect(after.next).toBe(ms("2026-11-01T19:00:00Z"));
  });
});

describe("pathUsesWhen", () => {
  const when = {
    id: "b1",
    type: "schedule@1",
    props: { query: { source: "sessions", filter: { when: "upcoming" } } },
  };
  const plain = { id: "b2", type: "richText@1", props: { text: "x" } };
  const [home, legal] = fixtureSiteSnapshot.pages!;
  const snapshot = {
    ...fixtureSiteSnapshot,
    pages: [
      { ...home!, blocks: [plain] },
      {
        ...legal!,
        slug: "now",
        blocks: [{ id: "s", type: "section@1", props: {}, children: [when] }],
      },
    ],
  } as unknown as typeof fixtureSiteSnapshot;

  it("finds `when` queries by page, in sections too", () => {
    expect(pathUsesWhen(snapshot, "/")).toBe(false);
    expect(pathUsesWhen(snapshot, "/now")).toBe(true);
    expect(pathUsesWhen(snapshot, "/n%6Fw")).toBe(true);
  });

  it("finds every `when`, the week, the month and the past ones too", () => {
    for (const when of ["thisWeek", "thisMonth", "past"]) {
      const page = {
        blocks: [
          {
            id: "b",
            type: "schedule@1",
            props: { query: { source: "sessions", filter: { when } } },
          },
        ],
      };
      expect(pageUsesWhen(page as never), when).toBe(true);
    }
  });

  it("is false for detail pages and for paths that name no page", () => {
    expect(pathUsesWhen(snapshot, "/now/item")).toBe(false);
    expect(pathUsesWhen(snapshot, "/nope")).toBe(false);
    expect(pathUsesWhen(snapshot, "/%E0%A4%A")).toBe(false);
  });
});
