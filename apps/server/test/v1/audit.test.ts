/**
 * `GET /v1/audit` lists the organization's audit log newest first, with the actor and the entity,
 * for those with audit:read, never another organization's, and nothing can change it through the
 * API.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
const cookies: Record<string, string> = {};
let otherCookie: string;
let otherOrgId: string;

interface Entry {
  id: string;
  createdAt: string;
  action: string;
  source: string;
  clientName: string | null;
  requestId: string | null;
  actorId: string | null;
  actor: { id: string; name: string; email: string } | null;
  entity: {
    type: string;
    id: string | null;
    label: string | null;
    exists: boolean;
    deleted: boolean;
  } | null;
  summary: Record<string, any>;
}
interface Page {
  items: Entry[];
  nextCursor: string | null;
}

const post = (
  path: string,
  body: unknown,
  cookie = s.cookie,
  headers: Record<string, string> = {},
) => s.request(path, { method: "POST", cookie, json: body, headers });

async function auditLog(query = "", cookie = s.cookie): Promise<Page> {
  const res = await s.request(`/v1/audit${query}`, { cookie });
  expect(res.status).toBe(200);
  return json<Page>(res);
}

async function userId(cookie: string): Promise<string> {
  const res = await s.request("/api/auth/get-session", { cookie });
  return (await json<{ user: { id: string } }>(res)).user.id;
}

async function ownerQuery<T = Record<string, any>>(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: s.ownerUrl });
  await c.connect();
  try {
    return (await c.query(text, values)).rows as T[];
  } finally {
    await c.end();
  }
}

const participant = (name: string) => ({ kind: "person", name: { en: name } });

beforeAll(async () => {
  s = await sliceServer("act-org");
  const ev = await post("/v1/events", {
    name: { en: "Fest" },
    slug: "act-fest",
    perpetual: false,
    locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
  });
  eventId = (await json<{ id: string }>(ev)).id;
  const ed = await post(`/v1/editions?event=${eventId}`, {
    timeZone: "Europe/Paris",
    name: { en: "2027" },
    startsOn: "2027-07-09",
    endsOn: "2027-07-11",
  });
  expect(ed.status).toBe(201);
  for (const role of ["admin", "editor", "translator", "viewer", "member"]) {
    cookies[role] = await s.memberWithRole(`${role}@act.test`, s.orgId, role);
  }
  otherCookie = await s.signIn("owner@act-b.test");
  otherOrgId = await s.createOrg(otherCookie, "act-b");
});
afterAll(() => s?.close());

describe("GET /v1/audit", () => {
  it("lists writes newest first with the actor and the entity as they are now", async () => {
    const created = await post(`/v1/participants?event=${eventId}`, participant("Nina"), s.cookie, {
      "x-request-id": "act-1",
    });
    expect(created.status).toBe(201);
    const { id } = await json<{ id: string }>(created);
    const patched = await s.request(`/v1/participants/${id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { name: { en: "Nina Simone", fr: "Nina Simone" } },
    });
    expect(patched.status).toBe(200);

    const page = await auditLog(`?entityId=${id}`);
    expect(page.items.map((e) => e.action)).toEqual(["participant.update", "participant.create"]);
    const [update, create] = page.items;
    expect(create).toMatchObject({
      source: "api",
      requestId: "act-1",
      actorId: await userId(s.cookie),
      actor: { email: "act-org@example.test" },
      entity: { type: "participant", id, label: "Nina Simone", exists: true, deleted: false },
      summary: { changes: { name: { to: { en: "Nina" } } } },
    });
    expect(update!.summary.changes.name).toEqual({
      from: { en: "Nina" },
      to: { en: "Nina Simone", fr: "Nina Simone" },
    });
    expect(create!.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/);
    expect(update!.createdAt > create!.createdAt).toBe(true);

    expect(
      (await s.request(`/v1/participants/${id}`, { method: "DELETE", cookie: s.cookie })).status,
    ).toBe(204);
    const after = await auditLog(`?entityId=${id}&limit=1`);
    expect(after.items[0]).toMatchObject({
      action: "participant.delete",
      entity: { label: "Nina Simone", exists: true, deleted: true },
    });
  });

  it("needs audit:read, and records refusals", async () => {
    expect((await s.request("/v1/audit", { cookie: cookies.admin })).status).toBe(200);
    for (const role of ["editor", "translator", "viewer", "member"]) {
      const res = await s.request("/v1/audit", { cookie: cookies[role] });
      expect(res.status).toBe(403);
      expect(await json(res)).toEqual({ error: { code: "forbidden", permission: "audit:read" } });
    }
    expect((await s.request("/v1/audit")).status).toBe(401);
    const viewer = await userId(cookies.viewer!);
    const denied = await auditLog(`?actor=${viewer}&action=access.denied`);
    expect(denied.items[0]).toMatchObject({
      summary: { permission: "audit:read" },
      actor: { email: "viewer@act.test" },
      entity: null,
    });
  });

  it("never shows another organization's entries", async () => {
    const mine = await auditLog("?limit=500");
    const theirs = await auditLog("?limit=500", otherCookie);
    const ids = new Set(mine.items.map((e) => e.id));
    expect(theirs.items.some((e) => ids.has(e.id))).toBe(false);
    expect(theirs.items.map((e) => e.action)).toEqual(["organization.create"]);
    expect(theirs.items[0]!.entity).toMatchObject({ type: "organization", id: otherOrgId });
    const someEntity = mine.items.find((e) => e.entity?.type === "participant")!.entity!.id;
    expect((await auditLog(`?entityId=${someEntity}`, otherCookie)).items).toEqual([]);
  });

  it("cannot be changed through the API", async () => {
    const before = await ownerQuery<{ n: number }>("SELECT count(*)::int AS n FROM audit_log");
    const { id } = (await auditLog("?limit=1")).items[0]!;
    for (const [method, path] of [
      ["POST", "/v1/audit"],
      ["PATCH", "/v1/audit"],
      ["DELETE", "/v1/audit"],
      ["GET", `/v1/audit/${id}`],
      ["PATCH", `/v1/audit/${id}`],
      ["PUT", `/v1/audit/${id}`],
      ["DELETE", `/v1/audit/${id}`],
    ] as const) {
      const body = method === "GET" ? {} : { json: { action: "forged" } };
      const res = await s.request(path, { method, cookie: s.cookie, ...body });
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    const after = await ownerQuery<{ n: number }>("SELECT count(*)::int AS n FROM audit_log");
    expect(after[0]!.n).toBe(before[0]!.n);
    // Nor through the server's database role: it may add entries, never change or remove them.
    const c = await s.pool.connect();
    try {
      for (const q of ["UPDATE audit_log SET action = 'forged'", "DELETE FROM audit_log"]) {
        await expect(c.query(q)).rejects.toThrow(/permission denied for table audit_log/);
      }
    } finally {
      c.release();
    }
  });
});
