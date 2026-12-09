/**
 * The timetable's lanes and ruler (CONTRACT.md, "Schedules over many dates", `timetable`): every
 * case of `packages/schema/vectors/timetable.json` through the website's block and the preview's
 * `timetableLayout`. Where the timetable opens is the runtime's (`client/now.ts`): it scrolls to
 * now only on a ruler that holds it, which the website draws on every day and the preview on
 * today alone.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { scheduleBlock, type BlockJson, type PlaceItem, type SessionItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { timetableLayout, TIMETABLE_METRICS } from "../src/app/blocks/schedule-timetable.tsx";
import { renderBlock } from "../src/index.ts";
import { fixtureContext } from "./harness.ts";

interface Case {
  name: string;
  timeZone: string;
  places: string[];
  sessions: { id: string; startsAt: string; endsAt?: string; placeId?: string }[];
  now?: string;
  expected: { lanes: (string | null)[]; axisStart: string; axisEnd: string; opensAt: string };
}

const { cases } = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../schema/vectors/timetable.json", import.meta.url)),
    "utf8",
  ),
) as { cases: Case[] };

const HOUR = 3_600_000;
/** Long before every case: the day shown is not the current one. */
const BEFORE = new Date("2020-01-01T12:00:00Z");
const iso = (at: string) => new Date(at).toISOString().replace(".000Z", "Z");

const sessionsOf = (c: Case) =>
  c.sessions.map((s) => ({ ...s, title: s.id, kind: "session" }) as unknown as SessionItem);
const placesOf = (c: Case) =>
  c.places.map((id) => ({ id, name: id, kind: "place" }) as unknown as PlaceItem);

describe("timetable vectors on the website", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const base = fixtureContext("en", {
      now: c.now ? new Date(c.now) : BEFORE,
      change: (s) => {
        s.event.timeZone = c.timeZone;
      },
    });
    const ctx = {
      ...base,
      data: {
        ...base.data,
        query: (q: Parameters<typeof base.data.query>[0]) =>
          q.source === "sessions" ? sessionsOf(c) : q.source === "places" ? placesOf(c) : [],
      },
    };
    const html = renderBlock(ctx, {
      id: "s",
      type: scheduleBlock.type,
      variant: "timetable",
      props: {},
    } as BlockJson);
    // A lane of no known place carries no `data-place-id`.
    const lanes = [
      ...html.matchAll(/<div class="schedule-lane"[^>]*?(?: data-place-id="([^"]*)")?>/g),
    ].map((m) => m[1] ?? null);
    expect(lanes).toEqual(c.expected.lanes);
    expect(html).toContain(`data-odeon-axis="${iso(c.expected.axisStart)}"`);
    const minutes = (Date.parse(c.expected.axisEnd) - Date.parse(c.expected.axisStart)) / 60_000;
    expect(html).toContain(`data-odeon-axis-minutes="${minutes}"`);
  });
});

describe("timetable vectors in the preview", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const plan = timetableLayout({
      sessions: sessionsOf(c).sort((a, b) => Date.parse(a.startsAt!) - Date.parse(b.startsAt!)),
      places: placesOf(c),
      noPlace: "Elsewhere",
      favorites: new Set(),
      now: c.now ? Date.parse(c.now) : undefined,
      timeZone: c.timeZone,
      metrics: TIMETABLE_METRICS,
    });
    expect(plan.lanes.map((l) => l.id || null)).toEqual(c.expected.lanes);
    expect(plan.axisStart).toBe(Date.parse(c.expected.axisStart));
    expect(plan.axisStart + plan.hours * HOUR).toBe(Date.parse(c.expected.axisEnd));
  });
});
