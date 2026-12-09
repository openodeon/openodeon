/**
 * Roles through the API: each role can do what the permission matrix says and nothing
 * more, every write is audited with its actor, source and request id, and translatable values are
 * tracked per locale.
 */
import { valueHash } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
let editionId: string;
const cookies: Record<string, string> = {};

beforeAll(async () => {
  s = await sliceServer("roles-org");
  const ev = await json<{ id: string }>(
    await s.request("/v1/events", {
      method: "POST",
      cookie: s.cookie,
      json: {
        name: { en: "Fest" },
        slug: "roles-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      },
    }),
  );
  eventId = ev.id;
  const ed = await json<{ id: string }>(
    await s.request(`/v1/editions?event=${eventId}`, {
      method: "POST",
      cookie: s.cookie,
      json: {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
    }),
  );
  editionId = ed.id;
  for (const role of ["admin", "editor", "translator", "viewer", "member"]) {
    cookies[role] = await s.memberWithRole(`${role}@roles.test`, s.orgId, role);
  }
});
afterAll(() => s?.close());

/** Reads as the owner role (no RLS in the test cluster's superuser). */
async function ownerQuery<T>(text: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: s.ownerUrl });
  await c.connect();
  try {
    return (await c.query(text, values)).rows as T[];
  } finally {
    await c.end();
  }
}

const participant = (name: Record<string, string>) => ({
  kind: "person",
  name,
});

async function create(cookie: string, path: string, body: unknown) {
  return s.request(path, { method: "POST", cookie, json: body });
}

describe("roles", () => {
  it("a viewer (and Better Auth's default member) reads but cannot write", async () => {
    for (const role of ["viewer", "member"]) {
      expect(
        (await s.request(`/v1/participants?event=${eventId}`, { cookie: cookies[role] })).status,
      ).toBe(200);
      const res = await create(
        cookies[role]!,
        `/v1/participants?event=${eventId}`,
        participant({ en: "X" }),
      );
      expect(res.status).toBe(403);
      expect(await json(res)).toEqual({
        error: { code: "forbidden", permission: "content:write" },
      });
    }
  });

  it("an editor writes and publishes content, but not event settings", async () => {
    const res = await create(
      cookies.editor!,
      `/v1/participants?event=${eventId}`,
      participant({ en: "Edited" }),
    );
    expect(res.status).toBe(201);
    // Announced at once: a published lineup entry.
    const entry = await create(cookies.editor!, "/v1/lineup-entries", {
      editionId,
      participantId: (await json<{ id: string }>(res)).id,
      status: "published",
    });
    expect(entry.status, await entry.clone().text()).toBe(201);
    const ev = await create(cookies.editor!, "/v1/events", {
      name: { en: "Fest" },
      slug: "editor-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    });
    expect(ev.status).toBe(403);
    expect(await json(ev)).toMatchObject({ error: { permission: "settings:manage" } });
  });

  it("publishing many sessions at once needs content:publish", async () => {
    const res = await create(cookies.editor!, "/v1/sessions", {
      editionId,
      label: { en: "Many" },
    });
    const { id } = await json<{ id: string }>(res);
    for (const role of ["viewer", "translator"]) {
      const refused = await create(cookies[role]!, "/v1/sessions/publication", {
        action: "publish",
        items: [{ id }],
      });
      expect(refused.status).toBe(403);
      expect(await json(refused)).toMatchObject({ error: { permission: "content:publish" } });
    }
    const ok = await create(cookies.editor!, "/v1/sessions/publication", {
      action: "publish",
      items: [{ id }],
    });
    expect(ok.status, await ok.clone().text()).toBe(200);
  });

  it("nobody deletes the organization through Better Auth, an owner included", async () => {
    const res = await s.request("/api/auth/organization/delete", {
      method: "POST",
      cookie: s.cookie,
      json: { organizationId: s.orgId },
    });
    expect(res.status, await res.clone().text()).toBe(404);
    expect(await res.json()).toMatchObject({ code: "ORGANIZATION_DELETION_DISABLED" });
    expect(await ownerQuery("SELECT 1 FROM organizations WHERE id = $1", [s.orgId])).toHaveLength(
      1,
    );
  });

  it("a user is a member of an organization once, so has one role there", async () => {
    const again = ownerQuery(
      `INSERT INTO members (id, organization_id, user_id, role, created_at)
        SELECT 'm-twice', organization_id, user_id, 'owner', now() FROM members
        WHERE organization_id = $1 AND role = 'viewer'`,
      [s.orgId],
    );
    await expect(again).rejects.toMatchObject({
      code: "23505",
      constraint: "members_organization_id_user_id_key",
    });
  });

  it("an admin manages event settings", async () => {
    const res = await s.request(`/v1/events/${eventId}`, {
      method: "PATCH",
      cookie: cookies.admin!,
      json: { locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] } },
    });
    expect(res.status).toBe(200);
  });

  it("a translator writes translatable fields outside the source locale, nothing else", async () => {
    const p = await json<{ id: string; updatedAt: string }>(
      await create(
        s.cookie,
        `/v1/participants?event=${eventId}`,
        participant({ en: "Night Owls" }),
      ),
    );
    const patch = (body: unknown) =>
      s.request(`/v1/participants/${p.id}`, {
        method: "PATCH",
        cookie: cookies.translator!,
        json: body,
      });
    const ok = await patch({ name: { en: "Night Owls", fr: "Les Hiboux" } });
    expect(ok.status).toBe(200);
    expect((await json<{ name: unknown }>(ok)).name).toEqual({
      en: "Night Owls",
      fr: "Les Hiboux",
    });
    // The source locale (the event's default, en), a field that is not translatable, a new item,
    // publishing: all refused.
    for (const body of [
      { name: { en: "Owls", fr: "Les Hiboux" } },
      { kind: "group" },
      { name: { fr: "Les Hiboux" } },
    ]) {
      const res = await patch(body);
      expect(res.status, JSON.stringify(body)).toBe(403);
    }
    expect(
      (
        await create(
          cookies.translator!,
          `/v1/participants?event=${eventId}`,
          participant({ en: "Y" }),
        )
      ).status,
    ).toBe(403);
    // Announcing the participant is publishing its lineup entry.
    const entry = await create(s.cookie, "/v1/lineup-entries", {
      editionId,
      participantId: p.id,
    });
    expect(entry.status, await entry.clone().text()).toBe(201);
    const pub = await s.request(
      `/v1/lineup-entries/${(await json<{ id: string }>(entry)).id}/publish`,
      {
        method: "POST",
        cookie: cookies.translator!,
      },
    );
    expect(pub.status).toBe(403);
    expect(await json(pub)).toMatchObject({ error: { permission: "content:publish" } });
  });

  it("a translator binds no import ref to an item, and translates one a ref names", async () => {
    const p = await json<{ id: string }>(
      await create(s.cookie, `/v1/participants?event=${eventId}`, participant({ en: "Day Larks" })),
    );
    const bulk = (cookie: string, item: Record<string, unknown>) =>
      s.request(`/v1/participants/bulk?event=${eventId}`, {
        method: "POST",
        cookie,
        json: { source: `csv:${editionId}`, items: [{ id: p.id, ...item }] },
      });
    const refs = () =>
      ownerQuery<{ external_id: string }>(
        "SELECT external_id FROM import_refs WHERE entity_id = $1 ORDER BY external_id",
        [p.id],
      );
    // Nothing of the item changes, so only the ref would be written: the next import with that
    // key would then write this item.
    const refused = await bulk(cookies.translator!, { ref: "larks" });
    expect(refused.status, await refused.clone().text()).toBe(403);
    expect(await json(refused)).toMatchObject({ error: { permission: "content:write" } });
    expect(await refs()).toEqual([]);
    expect((await bulk(cookies.editor!, { ref: "larks" })).status).toBe(200);
    expect(await refs()).toEqual([{ external_id: "larks" }]);
    // The ref an editor bound names the item for a translator's own writes.
    const translated = await bulk(cookies.translator!, {
      ref: "larks",
      name: { en: "Day Larks", fr: "Les Alouettes" },
    });
    expect(translated.status, await translated.clone().text()).toBe(200);
    expect((await bulk(cookies.translator!, { ref: "other" })).status).toBe(403);
    expect(await refs()).toEqual([{ external_id: "larks" }]);
  });

  it("a translator writes x-odeon-translatable properties of a custom item, nothing else", async () => {
    const made = async (path: string, body: unknown) => {
      const res = await create(s.cookie, path, body);
      expect(res.status, await res.clone().text()).toBe(201);
      return json<{ id: string }>(res);
    };
    const collection = await made(`/v1/collections?event=${eventId}`, {
      key: "stands",
      name: { en: "Stands" },
      jsonSchema: {
        type: "object",
        properties: {
          name: { type: "string", "x-odeon-translatable": true },
          booth: { type: "integer" },
        },
        required: ["name"],
      },
    });
    const item = await made("/v1/collection-items", {
      collectionId: collection.id,
      data: { name: { en: "Bakery" }, booth: 4 },
    });
    const patch = (body: unknown, cookie = cookies.translator!) =>
      s.request(`/v1/collection-items/${item.id}`, { method: "PATCH", cookie, json: body });
    const ok = await patch({ data: { name: { en: "Bakery", fr: "Boulangerie" }, booth: 4 } });
    expect(ok.status).toBe(200);
    expect((await json<{ data: unknown }>(ok)).data).toEqual({
      name: { en: "Bakery", fr: "Boulangerie" },
      booth: 4,
    });
    // Through a bulk upsert too.
    const bulk = await s.request("/v1/collection-items/bulk", {
      method: "POST",
      cookie: cookies.translator!,
      json: {
        items: [{ id: item.id, data: { name: { en: "Bakery", fr: "La boulangerie" }, booth: 4 } }],
      },
    });
    expect(bulk.status).toBe(200);
    // The source locale, a property that is not translatable, a field outside `data`: refused.
    for (const body of [
      { data: { name: { en: "Bread", fr: "La boulangerie" }, booth: 4 } },
      { data: { name: { en: "Bakery", fr: "La boulangerie" }, booth: 5 } },
      { data: { name: { en: "Bakery", fr: "La boulangerie" } } },
      { position: 9 },
    ]) {
      const res = await patch(body);
      expect(res.status, JSON.stringify(body)).toBe(403);
      expect(await json(res)).toEqual({
        error: { code: "forbidden", permission: "content:write" },
      });
    }
    // A viewer still cannot write translations.
    const viewer = await patch(
      { data: { name: { en: "Bakery", fr: "Boulange" }, booth: 4 } },
      cookies.viewer!,
    );
    expect(viewer.status).toBe(403);
  });
});

describe("write path", () => {
  it("audits every write with actor, source, client and request id, without whole bodies", async () => {
    const long = "A biography. ".repeat(2000);
    const res = await s.request(`/v1/participants?event=${eventId}`, {
      method: "POST",
      cookie: s.cookie,
      headers: { "x-request-id": "req-audit-1" },
      json: { ...participant({ en: "Audited" }), bio: { en: long } },
    });
    expect(res.status).toBe(201);
    const { id } = await json<{ id: string }>(res);
    await s.request(`/v1/participants/${id}`, {
      method: "PATCH",
      cookie: s.cookie,
      headers: { "x-request-id": "req-audit-2", "x-odeon-client": "admin/1.0.0 (build 1)" },
      json: { sortName: "Audited, The" },
    });
    const rows = await ownerQuery<{
      action: string;
      source: string;
      actor_user_id: string;
      request_id: string;
      entity_type: string;
      entity_id: string;
      summary: { changes: Record<string, { from?: unknown; to?: unknown }> };
    }>("SELECT * FROM audit_log WHERE entity_id = $1 ORDER BY created_at", [id]);
    expect(rows.map((r) => [r.action, r.source, r.request_id])).toEqual([
      ["participant.create", "api", "req-audit-1"],
      ["participant.update", "admin", "req-audit-2"],
    ]);
    expect(rows[0]!.actor_user_id).toBeTruthy();
    expect(rows[0]!.entity_type).toBe("participant");
    // The 26 KB biography is kept as its size and hash.
    expect(rows[0]!.summary.changes.bio!.to).toEqual({
      en: { bytes: long.length, sha256: valueHash(long) },
    });
    expect(JSON.stringify(rows[0]!.summary).length).toBeLessThan(2000);
    expect(rows[1]!.summary.changes).toEqual({ sortName: { to: "Audited, The" } });
  });

  it("a refused write leaves no write entry and no change, only the refusal", async () => {
    const count = "SELECT count(*)::int AS n FROM audit_log WHERE action <> 'access.denied'";
    const before = await ownerQuery<{ n: number }>(count);
    const res = await create(cookies.viewer!, `/v1/tags?event=${eventId}`, {
      kind: "genre",
      name: { en: "Jazz" },
    });
    expect(res.status).toBe(403);
    const after = await ownerQuery<{ n: number }>(count);
    expect(after[0]!.n).toBe(before[0]!.n);
    const [denied] = await ownerQuery<{ summary: unknown }>(
      "SELECT summary FROM audit_log WHERE action = 'access.denied' ORDER BY created_at DESC LIMIT 1",
    );
    expect(denied!.summary).toEqual({ permission: "content:write" });
  });

  it("tracks translations: originals, translations of the source, and outdated ones", async () => {
    const { id } = await json<{ id: string }>(
      await create(
        s.cookie,
        `/v1/participants?event=${eventId}`,
        participant({ en: "Blue Hour", fr: "L'Heure bleue" }),
      ),
    );
    type State = {
      locale: string;
      value_hash: string;
      source_locale: string | null;
      source_hash: string | null;
      origin: string;
    };
    const state = () =>
      ownerQuery<State>(
        `SELECT locale, value_hash, source_locale, source_hash, origin FROM translation_state
         WHERE entity_id = $1 AND field = 'name' ORDER BY locale`,
        [id],
      );
    let rows = await state();
    expect(rows).toEqual([
      {
        locale: "en",
        value_hash: valueHash("Blue Hour"),
        source_locale: null,
        source_hash: null,
        origin: "api",
      },
      {
        locale: "fr",
        value_hash: valueHash("L'Heure bleue"),
        source_locale: "en",
        source_hash: valueHash("Blue Hour"),
        origin: "api",
      },
    ]);

    // The source changes: the French translation is now outdated.
    await s.request(`/v1/participants/${id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { name: { en: "The Blue Hour", fr: "L'Heure bleue" } },
    });
    rows = await state();
    const en = rows.find((r) => r.locale === "en")!;
    const fr = rows.find((r) => r.locale === "fr")!;
    expect(en.value_hash).toBe(valueHash("The Blue Hour"));
    expect(fr.source_hash).not.toBe(en.value_hash);

    // A translator updates it: up to date again, from the admin.
    await s.request(`/v1/participants/${id}`, {
      method: "PATCH",
      cookie: cookies.translator!,
      headers: { "x-odeon-client": "admin/1.0.0 (build 1)" },
      json: { name: { en: "The Blue Hour", fr: "L'Heure bleue (fr)" } },
    });
    rows = await state();
    expect(rows.find((r) => r.locale === "fr")).toMatchObject({
      source_hash: valueHash("The Blue Hour"),
      origin: "admin",
    });

    // Removing a locale removes its state; deleting the item removes all of it.
    await s.request(`/v1/participants/${id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { name: { en: "The Blue Hour" } },
    });
    expect((await state()).map((r) => r.locale)).toEqual(["en"]);
    await s.request(`/v1/participants/${id}`, { method: "DELETE", cookie: s.cookie });
    expect(await state()).toEqual([]);
  });

  it("If-Match: a write over a newer version fails, last write wins without it", async () => {
    const created = await json<{ id: string; updatedAt: string }>(
      await create(s.cookie, `/v1/categories?event=${eventId}`, { name: { en: "Main" } }),
    );
    const get = await s.request(`/v1/categories/${created.id}`, { cookie: s.cookie });
    expect(get.headers.get("etag")).toBe(`"${created.updatedAt}"`);
    const first = await s.request(`/v1/categories/${created.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      headers: { "if-match": get.headers.get("etag")! },
      json: { color: "#112233" },
    });
    expect(first.status).toBe(200);
    const stale = await s.request(`/v1/categories/${created.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      headers: { "if-match": `"${created.updatedAt}"` },
      json: { color: "#445566" },
    });
    expect(stale.status).toBe(412);
    expect(await json(stale)).toEqual({ error: { code: "version_mismatch" } });
    const blind = await s.request(`/v1/categories/${created.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { color: "#445566" },
    });
    expect(blind.status).toBe(200);
  });
});
