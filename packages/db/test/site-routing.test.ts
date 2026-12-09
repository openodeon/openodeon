// Website routing storage: platform hostnames, the rule that holds a custom name
// for one event, the public lookups, limits, and the slugs of participants and places.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAppRole } from "../src/roles.ts";
import { migrate } from "../src/runner.ts";
import { asUser, freshDatabase } from "./helpers.ts";

let owner: pg.Pool;
let app: pg.Pool;

type Q = (text: string, params?: unknown[]) => Promise<Record<string, any>[]>;

/** Runs `fn` as the server's role in one transaction scoped to `org`. */
async function inOrg<T>(org: string, fn: (q: Q) => Promise<T>): Promise<T> {
  const c = await app.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('odeon.org_id', $1, true)", [org]);
    const out = await fn(async (text, params) => (await c.query(text, params)).rows);
    await c.query("COMMIT");
    return out;
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  } finally {
    c.release();
  }
}
const q = (org: string, text: string, params?: unknown[]) => inOrg(org, (x) => x(text, params));

async function pgError(p: Promise<unknown>): Promise<{ code?: string; constraint?: string }> {
  try {
    await p;
  } catch (err) {
    return err as { code?: string; constraint?: string };
  }
  return {};
}

const EVENT = `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
  VALUES ($1, $2, false, 'en', '{en,fr}', 1) RETURNING id`;
const event = async (org: string, slug: string) =>
  (await q(org, EVENT, [org, slug]))[0]!.id as string;

const custom = async (org: string, eventId: string, hostname: string) =>
  (
    await q(
      org,
      `INSERT INTO site_domains (org_id, event_id, kind, hostname, status)
       VALUES ($1, $2, 'custom', $3, 'pending') RETURNING id`,
      [org, eventId, hostname],
    )
  )[0]!.id as string;
const VERIFY = `UPDATE site_domains SET status = 'verified', verified_at = now() WHERE id = $1`;

let evA = "";
let evB = "";

beforeAll(async () => {
  const url = await freshDatabase();
  await migrate(url);
  await ensureAppRole(url, { user: "odeon_test_routing", password: "app-pw" });
  owner = new pg.Pool({ connectionString: url });
  await owner.query(`
    INSERT INTO organizations (id, name, slug, created_at) VALUES
      ('org_a', 'A', 'a', now()), ('org_b', 'B', 'b', now())`);
  app = new pg.Pool({ connectionString: asUser(url, "odeon_test_routing", "app-pw") });
  evA = await event("org_a", "fest");
  evB = await event("org_b", "fest");
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
});

describe("platform hostnames", () => {
  it("every new event gets one: its slug, suffixed when another event of the install has it", async () => {
    const a = await q("org_a", "SELECT kind, hostname, status, is_primary FROM site_domains");
    expect(a).toEqual([
      { kind: "platform", hostname: "fest", status: "verified", is_primary: false },
    ]);
    const b = await q("org_b", "SELECT hostname FROM site_domains");
    expect(b).toEqual([{ hostname: "fest-2" }]);
    const third = await event("org_a", "fest-2");
    expect(
      await q("org_a", "SELECT hostname FROM site_domains WHERE event_id = $1", [third]),
    ).toEqual([{ hostname: "fest-2-2" }]);
  });

  it("is one per event, always verified, never primary, a single label", async () => {
    const insert = (values: string) =>
      pgError(
        q(
          "org_a",
          `INSERT INTO site_domains (org_id, event_id, kind, hostname, status, verified_at, is_primary)
           VALUES ('org_a', $1, ${values})`,
          [evA],
        ),
      );
    expect((await insert("'platform', 'other', 'verified', now(), false")).constraint).toBe(
      "site_domains_platform_key",
    );
    const rename = (set: string) =>
      pgError(q("org_a", `UPDATE site_domains SET ${set} WHERE event_id = $1`, [evA]));
    expect((await rename("status = 'pending', verified_at = NULL")).constraint).toBe(
      "site_domains_platform_check",
    );
    expect((await rename("is_primary = true")).constraint).toBe("site_domains_platform_check");
    expect((await rename("hostname = 'a.b'")).constraint).toBe("site_domains_hostname_check");
    expect((await rename("hostname = 'Fest'")).constraint).toBe("site_domains_hostname_check");
    // A label another event has, in another organization.
    expect((await rename("hostname = 'fest-2'")).constraint).toBe("site_domains_hostname_key");
  });

  it("a label an event gave up never goes to another organization", async () => {
    const label = (org: string, id: string) =>
      q(org, "SELECT hostname FROM site_domains WHERE event_id = $1 AND kind = 'platform'", [id]);
    const rename = (org: string, id: string, to: string) =>
      pgError(
        q(org, "UPDATE site_domains SET hostname = $2 WHERE event_id = $1 AND kind = 'platform'", [
          id,
          to,
        ]),
      );
    const left = await event("org_a", "jazz");
    expect(await rename("org_a", left, "jazz-nights")).toEqual({});
    // A customer's name may still follow `jazz`: org_b gets it neither by a rename nor with a
    // new event, whose label skips it.
    const other = await event("org_b", "blues");
    expect(await rename("org_b", other, "jazz")).toMatchObject({
      code: "23505",
      constraint: "site_domains_hostname_key",
    });
    expect(await label("org_b", await event("org_b", "jazz"))).toEqual([{ hostname: "jazz-2" }]);
    // The organization that held it uses it again, for any of its events.
    const sibling = await event("org_a", "swing");
    expect(await rename("org_a", sibling, "jazz")).toEqual({});
    expect(await rename("org_a", sibling, "swing")).toEqual({});
    // A row that goes retires its label too.
    await owner.query("DELETE FROM site_domains WHERE event_id = $1", [left]);
    expect(await rename("org_b", other, "jazz-nights")).toMatchObject({ code: "23505" });
    expect(
      (await owner.query("SELECT label, organization_id FROM site_retired_labels ORDER BY label"))
        .rows,
    ).toEqual([
      { label: "jazz", organization_id: "org_a" },
      { label: "jazz-nights", organization_id: "org_a" },
    ]);
    // The server's role reads and writes the table through the triggers only.
    expect(await pgError(q("org_b", "DELETE FROM site_retired_labels"))).toMatchObject({
      code: "42501",
    });
  });
});

describe("custom names", () => {
  it("several organizations may ask for a name; the first to verify holds it", async () => {
    const a = await custom("org_a", evA, "www.example.com");
    const b = await custom("org_b", evB, "www.example.com");
    await q("org_b", VERIFY, [b]);
    const lost = await pgError(q("org_a", VERIFY, [a]));
    expect(lost).toMatchObject({ code: "23505", constraint: "site_domains_hostname_key" });
    // The loser turns `error`, which holds nothing: the constraints allow it.
    await q(
      "org_a",
      "UPDATE site_domains SET status = 'error', status_detail = 'taken' WHERE id = $1",
      [a],
    );
    // A verified name that later fails its checks keeps the name.
    await q(
      "org_b",
      "UPDATE site_domains SET status = 'error', status_detail = 'dns_missing' WHERE id = $1",
      [b],
    );
    expect((await pgError(q("org_a", VERIFY, [a]))).constraint).toBe("site_domains_hostname_key");
    // Deleting the holder frees the name at once.
    await q("org_b", "DELETE FROM site_domains WHERE id = $1", [b]);
    await q("org_a", VERIFY, [a]);
    await q("org_a", "DELETE FROM site_domains WHERE id = $1", [a]);
  });

  it("an event holds a name once, has one primary, and only a verified name is primary", async () => {
    const one = await custom("org_a", evA, "one.example.org");
    expect((await pgError(custom("org_a", evA, "one.example.org"))).constraint).toBe(
      "site_domains_event_hostname_key",
    );
    expect(
      (await pgError(q("org_a", "UPDATE site_domains SET is_primary = true WHERE id = $1", [one])))
        .constraint,
    ).toBe("site_domains_primary_check");
    const two = await custom("org_a", evA, "two.example.org");
    await q("org_a", VERIFY, [one]);
    await q("org_a", VERIFY, [two]);
    await q("org_a", "UPDATE site_domains SET is_primary = true WHERE id = $1", [one]);
    expect(
      (await pgError(q("org_a", "UPDATE site_domains SET is_primary = true WHERE id = $1", [two])))
        .constraint,
    ).toBe("site_domains_primary_key");
    await q("org_a", "DELETE FROM site_domains WHERE kind = 'custom'");
  });

  it("refuses a name that is not a lowercase DNS name, and an unknown status detail", async () => {
    for (const bad of ["example", "Example.com", "exa mple.com", "-a.example.com", "a..b"]) {
      expect((await pgError(custom("org_a", evA, bad))).constraint, bad).toBe(
        "site_domains_hostname_check",
      );
    }
    const id = await custom("org_a", evA, "xn--caf-dma.example.com");
    expect(
      (
        await pgError(
          q("org_a", "UPDATE site_domains SET status_detail = 'nope' WHERE id = $1", [id]),
        )
      ).code,
    ).toBe("23514");
    await q("org_a", "DELETE FROM site_domains WHERE id = $1", [id]);
  });
});

describe("tenant isolation and public lookups", () => {
  it("an organization sees and writes only its own names", async () => {
    const id = await custom("org_b", evB, "private.example.net");
    expect(await q("org_a", "SELECT 1 FROM site_domains WHERE id = $1", [id])).toEqual([]);
    expect((await app.query("SELECT 1 FROM site_domains")).rowCount).toBe(0);
    expect(
      (await pgError(custom("org_a", evB, "sneaky.example.net"))).code,
      "a row for another organization's event",
    ).toBe("23503");
    expect(
      (
        await pgError(
          q(
            "org_a",
            `INSERT INTO site_domains (org_id, event_id, kind, hostname, status)
             VALUES ('org_b', $1, 'custom', 'sneaky.example.net', 'pending')`,
            [evB],
          ),
        )
      ).code,
    ).toBe("42501");
    await q("org_a", "DELETE FROM site_domains WHERE id = $1", [id]);
    expect(await q("org_b", "SELECT 1 FROM site_domains WHERE id = $1", [id])).toHaveLength(1);
    await q("org_b", "DELETE FROM site_domains WHERE id = $1", [id]);
  });

  it("the host lookup finds a routed name across organizations, and nothing else", async () => {
    const host = async (kind: string, name: string) =>
      (await app.query("SELECT * FROM odeon_public_site_host($1, $2)", [kind, name])).rows;
    expect(await host("platform", "fest-2")).toEqual([
      { org_id: "org_b", event_id: evB, status: "verified" },
    ]);
    expect(await host("custom", "fest-2")).toEqual([]);
    const id = await custom("org_b", evB, "www.lookup.example");
    expect(await host("custom", "www.lookup.example"), "pending").toEqual([]);
    await q("org_b", VERIFY, [id]);
    expect(await host("custom", "www.lookup.example")).toEqual([
      { org_id: "org_b", event_id: evB, status: "verified" },
    ]);
    await q("org_b", "UPDATE site_domains SET status = 'error' WHERE id = $1", [id]);
    expect((await host("custom", "www.lookup.example"))[0]).toMatchObject({ status: "error" });
    // A deleted event's names route nowhere.
    await q("org_b", "UPDATE events SET deleted_at = now() WHERE id = $1", [evB]);
    expect(await host("custom", "www.lookup.example")).toEqual([]);
    expect(await host("platform", "fest-2")).toEqual([]);
    expect((await app.query("SELECT * FROM odeon_public_event_by_id($1)", [evB])).rows).toEqual([]);
    await q("org_b", "UPDATE events SET deleted_at = NULL WHERE id = $1", [evB]);
    expect((await app.query("SELECT * FROM odeon_public_event_by_id($1)", [evB])).rows).toEqual([
      { org_id: "org_b", event_id: evB },
    ]);
    await q("org_b", "DELETE FROM site_domains WHERE id = $1", [id]);
    // The lookups leave the server's role as blind as before.
    expect((await app.query("SELECT 1 FROM site_domains")).rowCount).toBe(0);
  });
});

describe("organization limits", () => {
  it("the server's role reads and writes its organization's limits only", async () => {
    await owner.query(
      "INSERT INTO organization_limits (org_id, key, value) VALUES ('org_a', 'custom_domains', 3)",
    );
    expect(await q("org_a", "SELECT key, value FROM organization_limits")).toEqual([
      { key: "custom_domains", value: "3" },
    ]);
    expect(await q("org_b", "SELECT key, value FROM organization_limits")).toEqual([]);
    // The operator API writes them as the server's role, in the organization's withOrg.
    await q(
      "org_a",
      "INSERT INTO organization_limits (org_id, key, value) VALUES ('org_a', 'storage_bytes', 50000000000)",
    );
    expect(
      await q("org_a", "SELECT key, value::text FROM organization_limits ORDER BY key"),
    ).toEqual([
      { key: "custom_domains", value: "3" },
      { key: "storage_bytes", value: "50000000000" },
    ]);
    expect(
      (
        await pgError(
          q(
            "org_b",
            "INSERT INTO organization_limits (org_id, key, value) VALUES ('org_a', 'events', 1)",
          ),
        )
      ).code,
    ).toBe("42501");
    expect((await q("org_b", "DELETE FROM organization_limits RETURNING key")).length).toBe(0);
    expect(
      (
        await pgError(
          owner.query(
            "INSERT INTO organization_limits (org_id, key, value) VALUES ('org_b', 'seats', 1)",
          ),
        )
      ).code,
    ).toBe("23514");
    await owner.query("DELETE FROM organization_limits");
  });
});

describe("slugs of participants and places", () => {
  const SLUGS = `SELECT entity_type, locale, slug FROM slugs WHERE entity_id = $1 ORDER BY locale`;
  const participant = (slug: object) =>
    q(
      "org_a",
      `INSERT INTO participants (org_id, event_id, kind, name, slug, schema_version)
       VALUES ('org_a', $1, 'person', '{"en":"Ada"}', $2, 1) RETURNING id`,
      [evA, slug],
    ).then((r) => r[0]!.id as string);
  const place = (slug: object) =>
    q(
      "org_a",
      `INSERT INTO places (org_id, event_id, kind, name, slug, schema_version)
       VALUES ('org_a', $1, 'stage', '{"en":"Main"}', $2, 1) RETURNING id`,
      [evA, slug],
    ).then((r) => r[0]!.id as string);

  it("are indexed per locale and unique per event and type; a deleted item frees its slugs", async () => {
    const ada = await participant({ en: "ada", fr: "ada-fr" });
    expect(await q("org_a", SLUGS, [ada])).toEqual([
      { entity_type: "participant", locale: "en", slug: "ada" },
      { entity_type: "participant", locale: "fr", slug: "ada-fr" },
    ]);
    expect(await pgError(participant({ en: "ada" }))).toMatchObject({
      code: "23505",
      constraint: "slugs_org_id_event_id_entity_type_locale_slug_key",
    });
    // A place is another namespace, and so is another locale.
    const main = await place({ en: "ada" });
    expect(await q("org_a", SLUGS, [main])).toEqual([
      { entity_type: "place", locale: "en", slug: "ada" },
    ]);
    await participant({ fr: "ada" });
    await q("org_a", "UPDATE participants SET deleted_at = now() WHERE id = $1", [ada]);
    expect(await q("org_a", SLUGS, [ada])).toEqual([]);
    await participant({ en: "ada" });
  });

  it("a place's slug is unique in its event, whatever the editions it is in", async () => {
    const tent = await place({ en: "tent" });
    expect((await pgError(place({ en: "tent" }))).constraint).toBe(
      "slugs_org_id_event_id_entity_type_locale_slug_key",
    );
    await q("org_a", `UPDATE places SET slug = '{"en":"big-top"}' WHERE id = $1`, [tent]);
    expect(await q("org_a", SLUGS, [tent])).toEqual([
      { entity_type: "place", locale: "en", slug: "big-top" },
    ]);
    await place({ en: "tent" });
  });

  it("a row written without a slug holds none", async () => {
    const [row] = await q(
      "org_a",
      `INSERT INTO participants (org_id, event_id, kind, name, schema_version)
       VALUES ('org_a', $1, 'group', '{"en":"Old"}', 1) RETURNING id, slug`,
      [evA],
    );
    expect(row!.slug).toEqual({});
    expect(await q("org_a", SLUGS, [row!.id])).toEqual([]);
  });

  it("list search finds an item by its slug", async () => {
    const id = await place({ en: "riverside-stage" });
    expect(
      await q(
        "org_a",
        "SELECT 1 FROM search_terms WHERE entity = 'places' AND id = $1 AND term = 'riverside'",
        [id],
      ),
    ).toHaveLength(1);
  });
});
