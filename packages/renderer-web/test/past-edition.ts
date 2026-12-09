// A 2025 edition held in London beside the fixture one: what a snapshot lists of it and what its
// feeds served, for the tests of another edition on a page and on a screen of the app.
import * as core from "@openodeon/core-node";
import type { SnapshotEdition } from "@openodeon/schema";
import type { SiteData } from "../src/index.ts";
import { fixtureFeeds, NOW, resolver } from "./harness.ts";
import { memoryData } from "./memory-data.ts";

export const PAST = "0e000000-0000-4000-8000-000000002025";
/** An edition no snapshot lists. */
export const GONE = "0e000000-0000-4000-8000-000000002000";
export const OLD_BAND = "9a470000-0000-4000-8000-000000002025";
export const OLD_STAGE = "91ace000-0000-4000-8000-000000002025";
/** The fixture's sound engineering talk, given in 2025 too. */
export const PAST_ACTIVITY = "ac710000-0000-4000-8000-000000000002";

export const PAST_EDITION: SnapshotEdition = {
  name: "Fest 2025",
  timeZone: "Europe/London",
  dayStartsAt: "06:00",
  startsOn: "2025-07-04",
  endsOn: "2025-07-06",
};

/**
 * What the 2025 edition served: a band of its own, one that is back this year, a stage, and an
 * activity that is back this year, on once.
 */
export function pastData(locale: string): SiteData {
  const now = fixtureFeeds(locale);
  const back = now.participants!.find((p) => p.slug === "les-etoiles")!;
  const talk = now.activities!.find((a) => a.id === PAST_ACTIVITY)!;
  const feeds = {
    participants: [
      { id: OLD_BAND, kind: "group", name: "The Old Band", slug: "the-old-band", position: 1 },
      { ...back, position: 2 },
    ],
    activities: [{ ...talk, position: 1 }],
    places: [{ id: OLD_STAGE, kind: "stage", name: "Lake stage", slug: "lake-stage", position: 1 }],
    sessions: [
      {
        id: "5e550000-0000-4000-8000-000000002025",
        title: "The Old Band",
        // 01:30 in London on the 5th: the festival day of the 4th.
        startsAt: "2025-07-05T00:30:00Z",
        endsAt: "2025-07-05T01:30:00Z",
        participants: [{ participantId: OLD_BAND, billing: "headliner" }],
        placeId: OLD_STAGE,
        position: 1,
      },
      {
        id: "5e550000-0000-4000-8000-000000002026",
        title: back.name,
        startsAt: "2025-07-05T19:00:00Z",
        endsAt: "2025-07-05T20:00:00Z",
        participants: [{ participantId: back.id, billing: "headliner" }],
        placeId: OLD_STAGE,
        position: 2,
      },
      {
        id: "5e550000-0000-4000-8000-000000002027",
        title: talk.title,
        startsAt: "2025-07-06T20:00:00Z",
        endsAt: "2025-07-06T21:00:00Z",
        activityIds: [talk.id],
        placeId: OLD_STAGE,
        position: 3,
      },
    ].map((s) => ({ ...s, status: "published", schemaVersion: 1 })),
  };
  const context = JSON.stringify({
    now: NOW.toISOString(),
    timeZone: "Europe/London",
    dayStartsAt: "06:00",
  });
  return memoryData({
    feeds: feeds as never,
    resolve: (query, items) =>
      JSON.parse(
        core.resolveQuery(JSON.stringify(query), JSON.stringify(items), context),
      ) as unknown[],
  });
}

/** The fixture data of `locale`, with the 2025 edition reachable through `edition`. */
export const dataWithPast = (locale = "en", now: Date = NOW): SiteData =>
  memoryData({
    feeds: fixtureFeeds(locale),
    resolve: resolver(now),
    editions: { [PAST]: pastData(locale) },
  });
