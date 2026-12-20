/**
 * Roles through the API: each role can do what the permission matrix says and nothing more, every
 * write is audited with its actor, source and request id, and If-Match guards a write over a newer
 * version.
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
