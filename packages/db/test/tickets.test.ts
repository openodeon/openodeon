// Ticketing storage: short ids per edition, row-level security of the ticket tables, the stock
// counter's one check, and the references a ticket row may hold.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAppRole } from "../src/roles.ts";
import { migrate } from "../src/runner.ts";
import { asUser, freshDatabase } from "./helpers.ts";

let owner: pg.Pool;
let app: pg.Pool;

/** Runs `text` as the server's role in one transaction scoped to `org`. */
async function asOrg<T extends pg.QueryResultRow = Record<string, any>>(
  org: string,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const c = await app.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('odeon.org_id', $1, true)", [org]);
    const r = await c.query<T>(text, params);
    await c.query("COMMIT");
    return r.rows;
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  } finally {
    c.release();
  }
}

async function pgCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return undefined;
}

const ids: Record<string, Record<string, string>> = {};

const session = (org: string, edition: string) =>
  asOrg<{ id: string; short_id: string }>(
    org,
    `INSERT INTO sessions (org_id, event_id, edition_id, label, position, status, schema_version)
     VALUES ($1, (SELECT event_id FROM editions WHERE id = $2), $2, '{"fr":"S"}', 0, 'draft', 1)
     RETURNING id, short_id`,
    [org, edition],
  );

const ticketType = (org: string, edition: string) =>
  asOrg<{ id: string; short_id: number }>(
    org,
    `INSERT INTO ticket_types (org_id, event_id, edition_id, name, kind, scope, price, position,
       status, schema_version)
     VALUES ($1, (SELECT event_id FROM editions WHERE id = $2), $2, '{"fr":"Adulte"}', 'admission',
       'session', 1200, 1, 'published', 1)
     RETURNING id, short_id`,
    [org, edition],
  );

beforeAll(async () => {
  const url = await freshDatabase();
  await migrate(url);
  await ensureAppRole(url, { user: "odeon_test_app", password: "app-pw" });
  owner = new pg.Pool({ connectionString: url });
  app = new pg.Pool({ connectionString: asUser(url, "odeon_test_app", "app-pw") });
  await owner.query(`INSERT INTO organizations (id, name, slug, created_at) VALUES
    ('org_a', 'A', 'a', now()), ('org_b', 'B', 'b', now())`);
  for (const org of ["org_a", "org_b"]) {
    const [ev] = await asOrg<{ id: string }>(
      org,
      `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
       VALUES ($1, $2, false, 'fr', '{fr}', 1) RETURNING id`,
      [org, org.replace("_", "-")],
    );
    const editions: string[] = [];
    for (let i = 0; i < 2; i++) {
      const [ed] = await asOrg<{ id: string }>(
        org,
        `INSERT INTO editions (org_id, event_id, time_zone, schema_version)
         VALUES ($1, $2, 'UTC', 1) RETURNING id`,
        [org, ev!.id],
      );
      editions.push(ed!.id);
    }
    const [account] = await asOrg<{ id: string }>(
      org,
      `INSERT INTO payment_accounts (org_id, name, mode, provider, legal_name, street_address,
         schema_version)
       VALUES ($1, 'Main', 'live', 'stripe', 'Fest SL', 'Calle 1', 1) RETURNING id`,
      [org],
    );
    ids[org] = { ev: ev!.id, ed: editions[0]!, ed2: editions[1]!, account: account!.id };
  }
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
});

describe("short ids", () => {
  it("number an edition's ticket types from 1, and its sessions apart from each other", async () => {
    const a = ids.org_a!;
    const s1 = (await session("org_a", a.ed!))[0]!;
    const s2 = (await session("org_a", a.ed!))[0]!;
    const other = (await session("org_a", a.ed2!))[0]!;
    const numbers = [s1, s2, other].map((x) => Number(x.short_id));
    expect(new Set(numbers).size).toBe(3);
    expect(numbers[1]).toBeGreaterThan(numbers[0]!);
    const t1 = (await ticketType("org_a", a.ed!))[0]!;
    const t2 = (await ticketType("org_a", a.ed!))[0]!;
    expect([t1.short_id, t2.short_id]).toEqual([1, 2]);
  });

  it("skip a session number its edition holds already, as an imported session's", async () => {
    const a = ids.org_a!;
    const [last] = await session("org_a", a.ed!);
    const taken = Number(last!.short_id) + 1;
    await asOrg(
      "org_a",
      `INSERT INTO sessions (org_id, event_id, edition_id, label, position, status,
         schema_version, short_id)
       VALUES ('org_a', $1, $2, '{"fr":"S"}', 0, 'draft', 1, $3)`,
      [a.ev, a.ed, taken],
    );
    const [next] = await session("org_a", a.ed!);
    expect(Number(next!.short_id)).toBe(taken + 1);
  });

  it("never reuse a number, a deleted row's included", async () => {
    const a = ids.org_a!;
    const [t] = await ticketType("org_a", a.ed2!);
    await asOrg("org_a", "DELETE FROM ticket_types WHERE id = $1", [t!.id]);
    const [next] = await ticketType("org_a", a.ed2!);
    expect(next!.short_id).toBe(t!.short_id + 1);
  });

  it("keep a number given, as an import gives it", async () => {
    const a = ids.org_a!;
    const [r] = await asOrg<{ short_id: number }>(
      "org_a",
      `INSERT INTO ticket_types (org_id, event_id, edition_id, short_id, name, kind, scope, price,
         position, status, schema_version)
       VALUES ('org_a', $1, $2, 4000, '{"fr":"Pass"}', 'admission', 'edition', 9000, 2, 'draft', 1)
       RETURNING short_id`,
      [a.ev, a.ed2],
    );
    expect(r!.short_id).toBe(4000);
  });

  it("refuse a second ticket type with a number its edition has", async () => {
    const a = ids.org_a!;
    const code = await pgCode(
      asOrg(
        "org_a",
        `INSERT INTO ticket_types (org_id, event_id, edition_id, short_id, name, kind, scope, price,
           position, status, schema_version)
         VALUES ('org_a', $1, $2, 4000, '{"fr":"Pass"}', 'admission', 'edition', 9000, 3, 'draft', 1)`,
        [a.ev, a.ed2],
      ),
    );
    expect(code).toBe("23505");
  });
});

describe("ticket tables", () => {
  it("show each organization only its own rows", async () => {
    await ticketType("org_b", ids.org_b!.ed!);
    for (const t of ["ticket_types", "payment_accounts"]) {
      const a = await asOrg<{ org_id: string }>("org_a", `SELECT org_id FROM ${t}`);
      const b = await asOrg<{ org_id: string }>("org_b", `SELECT org_id FROM ${t}`);
      expect(a.length, t).toBeGreaterThan(0);
      expect(b.length, t).toBeGreaterThan(0);
      expect(new Set(a.map((r) => r.org_id)), t).toEqual(new Set(["org_a"]));
      expect(new Set(b.map((r) => r.org_id)), t).toEqual(new Set(["org_b"]));
    }
    expect((await app.query("SELECT * FROM payment_account_credentials")).rowCount).toBe(0);
  });

  it("refuse a row written for another organization", async () => {
    const code = await pgCode(
      asOrg(
        "org_a",
        `INSERT INTO payment_accounts (org_id, name, mode, provider, legal_name, street_address,
           schema_version)
         VALUES ('org_b', 'X', 'live', 'stripe', 'X', 'X', 1)`,
      ),
    );
    expect(code).toBe("42501");
  });

  it("refuse an edition's settings naming another organization's payment account", async () => {
    const a = ids.org_a!;
    const code = await pgCode(
      asOrg(
        "org_a",
        `INSERT INTO ticket_settings (org_id, event_id, edition_id, currency, live_account_id,
           schema_version)
         VALUES ('org_a', $1, $2, 'EUR', $3, 1)`,
        [a.ev, a.ed, ids.org_b!.account],
      ),
    );
    expect(code).toBe("23503");
  });

  it("keep one live settings row per edition and one live sales row per session", async () => {
    const a = ids.org_a!;
    const settings = () =>
      asOrg(
        "org_a",
        `INSERT INTO ticket_settings (org_id, event_id, edition_id, currency, schema_version)
         VALUES ('org_a', $1, $2, 'EUR', 1)`,
        [a.ev, a.ed],
      );
    await settings();
    expect(await pgCode(settings())).toBe("23505");
    const [s] = await session("org_a", a.ed!);
    const sales = () =>
      asOrg(
        "org_a",
        `INSERT INTO session_tickets (org_id, event_id, edition_id, session_id, schema_version)
         VALUES ('org_a', $1, $2, $3, 1)`,
        [a.ev, a.ed, s!.id],
      );
    await sales();
    expect(await pgCode(sales())).toBe("23505");
  });
});

describe("allocations", () => {
  it("never let what is taken go below zero, but let size go below it", async () => {
    const a = ids.org_a!;
    const [pool] = await asOrg<{ id: string }>(
      "org_a",
      `INSERT INTO allocations (org_id, event_id, edition_id, size, schema_version)
       VALUES ('org_a', $1, $2, 10, 1) RETURNING id`,
      [a.ev, a.ed],
    );
    await asOrg("org_a", "UPDATE allocations SET taken = 8 WHERE id = $1", [pool!.id]);
    await asOrg("org_a", "UPDATE allocations SET size = 5 WHERE id = $1", [pool!.id]);
    expect(
      await pgCode(asOrg("org_a", "UPDATE allocations SET taken = -1 WHERE id = $1", [pool!.id])),
    ).toBe("23514");
  });

  it("make a pool of every type only for a session, listing no type", async () => {
    const a = ids.org_a!;
    const edition = await pgCode(
      asOrg(
        "org_a",
        `INSERT INTO allocations (org_id, event_id, edition_id, all_types, schema_version)
         VALUES ('org_a', $1, $2, true, 1)`,
        [a.ev, a.ed],
      ),
    );
    expect(edition).toBe("23514");
    const [s] = await session("org_a", a.ed!);
    const [t] = await ticketType("org_a", a.ed!);
    const listing = await pgCode(
      asOrg(
        "org_a",
        `INSERT INTO allocations (org_id, event_id, edition_id, session_id, all_types,
           ticket_type_ids, schema_version)
         VALUES ('org_a', $1, $2, $3, true, ARRAY[$4]::uuid[], 1)`,
        [a.ev, a.ed, s!.id, t!.id],
      ),
    );
    expect(listing).toBe("23514");
  });
});
