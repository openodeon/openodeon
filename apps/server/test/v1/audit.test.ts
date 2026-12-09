/**
 * `GET /v1/audit` lists the organization's audit log newest first,
 * with filters and cursor pagination, for owners and admins only, never another organization's,
 * and nothing can change it through the API. It also covers what is audited beyond writes:
 * Better Auth's sign-ins, organization, member and invitation changes, file uploads, refused
 * permission checks and the `odeon` CLI's operator entries.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OPERATOR_AUDIT_SQL } from "../../../../deploy/cli/src/audit.ts";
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

  it("picks a translated label in the requested locale", async () => {
    const { id } = await json<{ id: string }>(
      await post(`/v1/tags?event=${eventId}`, {
        kind: "genre",
        name: { en: "Jazz", fr: "Le jazz" },
      }),
    );
    expect((await auditLog(`?entityId=${id}&locale=fr-CA`)).items[0]!.entity!.label).toBe(
      "Le jazz",
    );
    expect((await auditLog(`?entityId=${id}&locale=de`)).items[0]!.entity!.label).toBe("Jazz");
  });

  it("filters by entity type, actor, source, action and time", async () => {
    const editor = await userId(cookies.editor!);
    const res = await post(
      `/v1/participants?event=${eventId}`,
      participant("By the editor"),
      cookies.editor,
      {
        "x-odeon-client": "admin/1.0.0 (build 1)",
      },
    );
    expect(res.status).toBe(201);
    const { id } = await json<{ id: string }>(res);

    const byActor = await auditLog(`?actor=${editor}`);
    expect(byActor.items.map((e) => [e.action, e.source, e.entity?.id])).toEqual([
      ["participant.create", "admin", id],
    ]);
    expect((await auditLog("?source=admin")).items.every((e) => e.source === "admin")).toBe(true);
    const tags = await auditLog("?entityType=tag");
    expect(tags.items.length).toBeGreaterThan(0);
    expect(tags.items.every((e) => e.entity?.type === "tag")).toBe(true);
    const creates = await auditLog("?action=participant.create");
    expect(new Set(creates.items.map((e) => e.action))).toEqual(new Set(["participant.create"]));

    const at = byActor.items[0]!.createdAt;
    expect((await auditLog(`?actor=${editor}&from=${at}`)).items).toHaveLength(1);
    expect((await auditLog(`?actor=${editor}&to=${at}`)).items).toHaveLength(0);
    expect(
      (await auditLog(`?actor=${editor}&from=2000-01-01T00:00:00Z&to=2001-01-01T00:00:00Z`)).items,
    ).toHaveLength(0);
  });

  it("pages with a cursor, without gaps or repeats", async () => {
    const all = (await auditLog("?limit=500")).items.map((e) => e.id);
    expect(all.length).toBeGreaterThan(5);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Page = await auditLog(`?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map((e) => e.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all);
    const bad = await s.request("/v1/audit?cursor=nope", { cookie: s.cookie });
    expect(bad.status).toBe(400);
    expect(await json(bad)).toEqual({ error: { code: "invalid_cursor" } });
    expect((await s.request("/v1/audit?source=cron", { cookie: s.cookie })).status).toBe(400);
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

describe("newly audited", () => {
  it("records refused writes as access.denied, without the write", async () => {
    const res = await post(
      `/v1/tags?event=${eventId}`,
      { kind: "genre", name: { en: "Nope" } },
      cookies.viewer,
    );
    expect(res.status).toBe(403);
    const viewer = await userId(cookies.viewer!);
    const page = await auditLog(`?actor=${viewer}`);
    expect(page.items[0]).toMatchObject({
      action: "access.denied",
      summary: { permission: "content:write" },
    });
    expect(page.items.some((e) => e.action === "tag.create")).toBe(false);
  });

  it("records sign-ins in each organization of the user", async () => {
    await s.signIn("viewer@act.test");
    const viewer = await userId(cookies.viewer!);
    const page = await auditLog(`?action=auth.sign_in&actor=${viewer}`);
    expect(page.items[0]).toMatchObject({
      entity: { type: "user", id: viewer, label: "viewer@act.test", exists: true },
      summary: { method: "email_otp" },
    });
    expect((await auditLog("?action=auth.sign_in", otherCookie)).items).toEqual([]);
  });

  it("records organization changes with what changed", async () => {
    const res = await post("/api/auth/organization/update", { data: { name: "Act Renamed" } });
    expect(res.status).toBe(200);
    const page = await auditLog("?action=organization.update");
    expect(page.items[0]).toMatchObject({
      actor: { email: "act-org@example.test" },
      entity: { type: "organization", id: s.orgId, label: "Act Renamed" },
      summary: { changes: { name: { from: "act-org", to: "Act Renamed" } } },
    });
  });

  it("records member and invitation changes", async () => {
    const [m] = await ownerQuery<{ id: string; user_id: string }>(
      "SELECT m.id, m.user_id FROM members m JOIN users u ON u.id = m.user_id WHERE u.email = $1",
      ["translator@act.test"],
    );
    const role = await post("/api/auth/organization/update-member-role", {
      memberId: m!.id,
      role: "editor",
    });
    expect(role.status).toBe(200);
    expect((await auditLog(`?entityId=${m!.id}`)).items[0]).toMatchObject({
      action: "member.update",
      entity: { type: "member", label: "translator@act.test" },
      summary: { userId: m!.user_id, changes: { role: { from: "translator", to: "editor" } } },
    });

    const invite = await post("/api/auth/organization/invite-member", {
      email: "guest@act.test",
      role: "viewer",
    });
    expect(invite.status).toBe(200);
    const { id: invitationId } = await json<{ id: string }>(invite);
    const cancel = await post("/api/auth/organization/cancel-invitation", { invitationId });
    expect(cancel.status).toBe(200);
    expect(
      (await auditLog(`?entityId=${invitationId}`)).items.map((e) => [e.action, e.summary.role]),
    ).toEqual([
      ["invitation.cancel", "viewer"],
      ["invitation.create", "viewer"],
    ]);

    const removed = await post("/api/auth/organization/remove-member", {
      memberIdOrEmail: "member@act.test",
    });
    expect(removed.status).toBe(200);
    const page = await auditLog("?action=member.delete");
    expect(page.items[0]).toMatchObject({
      actor: { email: "act-org@example.test" },
      entity: { type: "member", exists: false },
      summary: { changes: { role: { from: "member" } } },
    });
  });

  it("records file uploads", async () => {
    const res = await s.request("/v1/files", {
      method: "POST",
      cookie: s.cookie,
      headers: { "content-type": "text/plain" },
      body: "hello",
    });
    expect(res.status).toBe(201);
    const { id } = await json<{ id: string }>(res);
    expect((await auditLog(`?entityId=${id}`)).items[0]).toMatchObject({
      action: "file.upload",
      entity: { type: "file", exists: true },
      summary: { contentType: "text/plain", size: 5 },
    });
  });

  it("records operator access from the odeon CLI in every organization", async () => {
    // As the CLI runs it, but through the server's role, which row-level security applies to.
    const c = new pg.Client({ connectionString: s.appUrl });
    await c.connect();
    const run = async (settings: Record<string, string>) => {
      for (const [k, v] of Object.entries(settings)) {
        await c.query("SELECT set_config($1, $2, false)", [k, v]);
      }
      await c.query(OPERATOR_AUDIT_SQL);
    };
    try {
      await run({
        "odeon.audit_action": "operator.backup",
        "odeon.audit_org": "",
        "odeon.audit_entity_type": "",
        "odeon.audit_entity_id": "",
        "odeon.audit_summary": JSON.stringify({ command: "backup", operator: "ops" }),
      });
      await run({
        "odeon.audit_action": "operator.restore",
        "odeon.audit_org": otherOrgId,
        "odeon.audit_entity_type": "",
        "odeon.audit_entity_id": "",
        "odeon.audit_summary": JSON.stringify({ command: "restore" }),
      });
    } finally {
      await c.end();
    }
    const mine = await auditLog("?source=operator");
    expect(mine.items.map((e) => [e.action, e.clientName, e.actor, e.summary.command])).toEqual([
      ["operator.backup", "odeon", null, "backup"],
    ]);
    const theirs = await auditLog("?source=operator", otherCookie);
    expect(theirs.items.map((e) => e.action)).toEqual(["operator.restore", "operator.backup"]);
  });
});
