// The current edition of an event (odeon_current_edition) and the festival day start it
// reads (odeon_day_start), held to the same vectors as the Rust core and packages/schema.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/runner.ts";
import { freshDatabase } from "./helpers.ts";

let owner: pg.Pool;

interface Case {
  name: string;
  timeZone: string;
  dayStartsAt: string;
  expectedDay: string;
  expectedStart: string;
  expectedNext: string;
}

const { cases } = JSON.parse(
  readFileSync(new URL("../../schema/vectors/days.json", import.meta.url), "utf8"),
) as { cases: Case[] };

const nextDate = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

async function dayStart(day: string, zone: string, startsAt: string | null): Promise<number> {
  const r = await owner.query<{ at: Date }>("SELECT odeon_day_start($1, $2, $3) AS at", [
    day,
    zone,
    startsAt,
  ]);
  return r.rows[0]!.at.getTime();
}

let event = "";

/** A new edition of the event; its id. */
async function edition(e: {
  name: string;
  startsOn?: string;
  endsOn?: string;
  timeZone?: string;
  dayStartsAt?: string;
  createdAt?: string;
}): Promise<string> {
  const r = await owner.query<{ id: string }>(
    `INSERT INTO editions (org_id, event_id, name, starts_on, ends_on, time_zone, day_starts_at,
        schema_version, created_at)
      VALUES ('org_a', $1, $2, $3, $4, $5, $6, 1, coalesce($7::timestamptz, now())) RETURNING id`,
    [
      event,
      { en: e.name },
      e.startsOn ?? null,
      e.endsOn ?? null,
      e.timeZone ?? "Europe/Paris",
      e.dayStartsAt ?? null,
      e.createdAt ?? null,
    ],
  );
  return r.rows[0]!.id;
}

async function current(at: string): Promise<string | null> {
  const r = await owner.query<{ id: string | null }>("SELECT odeon_current_edition($1, $2) AS id", [
    event,
    at,
  ]);
  return r.rows[0]!.id;
}

beforeAll(async () => {
  const url = await freshDatabase();
  await migrate(url);
  owner = new pg.Pool({ connectionString: url });
  await owner.query(
    "INSERT INTO organizations (id, name, slug, created_at) VALUES ('org_a', 'A', 'a', now())",
  );
});

afterAll(async () => {
  await owner?.end();
});

describe("odeon_day_start", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", async (_, c) => {
    expect(await dayStart(c.expectedDay, c.timeZone, c.dayStartsAt)).toBe(
      Date.parse(c.expectedStart),
    );
    expect(await dayStart(nextDate(c.expectedDay), c.timeZone, c.dayStartsAt)).toBe(
      Date.parse(c.expectedNext),
    );
  });

  it("reads no day start as midnight", async () => {
    expect(await dayStart("2027-07-09", "Europe/Paris", null)).toBe(
      Date.parse("2027-07-08T22:00:00Z"),
    );
  });
});

describe("odeon_current_edition", () => {
  beforeAll(async () => {
    event = (
      await owner.query<{ id: string }>(
        `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
          VALUES ('org_a', 'fest', false, 'en', '{en}', 1) RETURNING id`,
      )
    ).rows[0]!.id;
  });

  it("is none without editions", async () => {
    expect(await current("2027-01-01T00:00:00Z")).toBeNull();
  });

  it("keeps an overnight last day current until it ends the next morning", async () => {
    const y2027 = await edition({
      name: "2027",
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
      dayStartsAt: "06:00",
    });
    const y2028 = await edition({ name: "2028", startsOn: "2028-07-07", endsOn: "2028-07-09" });
    // Before, during, and the last night: 01:00 and 05:59 in Paris on the 12th.
    expect(await current("2027-01-01T00:00:00Z")).toBe(y2027);
    expect(await current("2027-07-10T12:00:00Z")).toBe(y2027);
    expect(await current("2027-07-11T23:00:00Z")).toBe(y2027);
    expect(await current("2027-07-12T03:59:00Z")).toBe(y2027);
    // 06:00 in Paris: the festival is over, the next edition is current.
    expect(await current("2027-07-12T04:00:00Z")).toBe(y2028);
    // After every edition: the one that ended last.
    expect(await current("2029-01-01T00:00:00Z")).toBe(y2028);
    await owner.query("DELETE FROM editions WHERE event_id = $1", [event]);
  });

  it("never picks an undated edition over a dated one, upcoming or ended", async () => {
    const y2027 = await edition({
      name: "2027",
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
      createdAt: "2026-01-01T00:00:00Z",
    });
    const next = await edition({ name: "Next", createdAt: "2027-08-01T00:00:00Z" });
    expect(await current("2027-07-01T00:00:00Z")).toBe(y2027);
    // After the festival: still 2027 (its post-festival period), not the undated next one.
    expect(await current("2027-09-01T00:00:00Z")).toBe(y2027);
    // Once the next one has dates, it is current.
    await owner.query(
      "UPDATE editions SET starts_on = '2028-07-07', ends_on = '2028-07-09' WHERE id = $1",
      [next],
    );
    expect(await current("2027-09-01T00:00:00Z")).toBe(next);
    // Undated editions alone: the one created last.
    await owner.query("DELETE FROM editions WHERE event_id = $1", [event]);
    await edition({ name: "A", createdAt: "2026-01-01T00:00:00Z" });
    const b = await edition({ name: "B", createdAt: "2026-02-01T00:00:00Z" });
    expect(await current("2027-09-01T00:00:00Z")).toBe(b);
    await owner.query("DELETE FROM editions WHERE event_id = $1", [event]);
  });

  it("is a venue's one edition, which has no dates", async () => {
    const venue = (
      await owner.query<{ id: string }>(
        `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
          VALUES ('org_a', 'hall', true, 'en', '{en}', 1) RETURNING id`,
      )
    ).rows[0]!.id;
    const only = (
      await owner.query<{ id: string }>(
        `INSERT INTO editions (org_id, event_id, name, time_zone, schema_version)
          VALUES ('org_a', $1, '{}', 'Europe/Paris', 1) RETURNING id`,
        [venue],
      )
    ).rows[0]!.id;
    for (const at of ["2020-01-01T00:00:00Z", "2027-07-10T12:00:00Z", "2040-12-31T23:00:00Z"]) {
      const r = await owner.query<{ id: string }>("SELECT odeon_current_edition($1, $2) AS id", [
        venue,
        at,
      ]);
      expect(r.rows[0]!.id).toBe(only);
    }
  });

  it("requires an event to say whether it is perpetual", async () => {
    await expect(
      owner.query(
        `INSERT INTO events (org_id, slug, default_locale, enabled_locales, schema_version)
          VALUES ('org_a', 'museum', 'en', '{en}', 1)`,
      ),
    ).rejects.toMatchObject({ code: "23502" });
  });

  it("follows the edition's own time zone and the earliest of those running or upcoming", async () => {
    // Ends at midnight in Los Angeles (07:00 UTC), long after it ended in Paris.
    const la = await edition({
      name: "LA",
      startsOn: "2027-07-01",
      endsOn: "2027-07-03",
      timeZone: "America/Los_Angeles",
    });
    const paris = await edition({ name: "Paris", startsOn: "2027-08-01", endsOn: "2027-08-03" });
    expect(await current("2027-07-04T06:59:00Z")).toBe(la);
    expect(await current("2027-07-04T07:00:00Z")).toBe(paris);
    await owner.query("DELETE FROM editions WHERE event_id = $1", [event]);
  });

  it("is the pinned edition while it is set and not deleted", async () => {
    const y2027 = await edition({ name: "2027", startsOn: "2027-07-09", endsOn: "2027-07-11" });
    const y2028 = await edition({ name: "2028", startsOn: "2028-07-07", endsOn: "2028-07-09" });
    await owner.query("UPDATE events SET current_edition_id = $2 WHERE id = $1", [event, y2028]);
    expect(await current("2027-07-10T12:00:00Z")).toBe(y2028);
    await owner.query("UPDATE editions SET deleted_at = now() WHERE id = $1", [y2028]);
    expect(await current("2027-07-10T12:00:00Z")).toBe(y2027);
    // Removing the edition row unpins it.
    await owner.query("DELETE FROM editions WHERE id = $1", [y2028]);
    const [row] = (
      await owner.query("SELECT current_edition_id FROM events WHERE id = $1", [event])
    ).rows;
    expect(row.current_edition_id).toBeNull();
  });

  it("only pins an edition of the same event", async () => {
    const other = (
      await owner.query<{ id: string }>(
        `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
          VALUES ('org_a', 'other', false, 'en', '{en}', 1) RETURNING id`,
      )
    ).rows[0]!.id;
    const theirs = (
      await owner.query<{ id: string }>(
        `INSERT INTO editions (org_id, event_id, name, time_zone, schema_version)
          VALUES ('org_a', $1, '{}', 'UTC', 1) RETURNING id`,
        [other],
      )
    ).rows[0]!.id;
    await expect(
      owner.query("UPDATE events SET current_edition_id = $2 WHERE id = $1", [event, theirs]),
    ).rejects.toMatchObject({ code: "23503" });
  });
});
