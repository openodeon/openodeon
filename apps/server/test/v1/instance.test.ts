/**
 * The operator API: operator tokens and instance admin sessions, organizations and their
 * owners, idempotency keys, the audit log entries, and suspension: a suspended organization is dark
 * on every public surface while another organization of the install is not.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  createKeyring,
  createOrganizationService,
  liveScope,
  seedFixtures,
  type Organization,
  type OrganizationMember,
  type SeedResult,
} from "@openodeon/core";
import { createDb } from "@openodeon/db";
import type { JobHelpers } from "graphile-worker";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SUSPENDED_RETRY_MS } from "../../src/jobs/registry.ts";
import { organizationCommand, type OrganizationCommand } from "../../src/operator-cli.ts";
import { invitationMessage } from "../../src/jobs/tasks/organizations.ts";
import { testServer } from "../helpers.ts";
import { appClient, json } from "./helpers.ts";

const BASE = "sites.operator.test";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let owner: pg.Pool;
let adminCookie: string;
let token: string;
/** Whether the install's license gives white-labeling: the tests switch it. */
let licensed = false;

async function issueToken(name: string): Promise<{ token: string; id: string }> {
  const t = `odeon_op_${randomBytes(32).toString("base64url")}`;
  const r = await owner.query<{ id: string }>(
    "INSERT INTO operator_tokens (name, token_hash) VALUES ($1, $2) RETURNING id",
    [name, createHash("sha256").update(t).digest("hex")],
  );
  return { token: t, id: r.rows[0]!.id };
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

async function call<T = Record<string, unknown>>(
  method: string,
  path: string,
  o: { body?: unknown; token?: string; cookie?: string; key?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (o.token) Object.assign(headers, bearer(o.token));
  if (o.key) headers["idempotency-key"] = o.key;
  const res = await s.request(path, {
    method,
    headers,
    ...(o.cookie ? { cookie: o.cookie } : {}),
    ...(o.body !== undefined ? { json: o.body } : {}),
  });
  const text = await res.text();
  return { status: res.status, res, body: (text ? JSON.parse(text) : null) as T };
}
const op = <T = Record<string, unknown>>(
  method: string,
  path: string,
  body?: unknown,
  key?: string,
) => call<T>(method, path, { token, body, key });

const entries = async (orgId: string) =>
  (
    await owner.query<{
      action: string;
      source: string;
      client_name: string | null;
      actor_user_id: string | null;
      summary: Record<string, unknown>;
    }>(
      "SELECT action, source, client_name, actor_user_id, summary FROM audit_log WHERE org_id = $1 ORDER BY created_at",
      [orgId],
    )
  ).rows;

beforeAll(async () => {
  s = await testServer(undefined, {
    license: { token: undefined, whiteLabel: () => licensed },
    site: {
      baseDomain: BASE,
      apiHost: "api.operator.test",
      ipv4: [],
      ipv6: [],
      keys: createKeyring("operator-site-secret-operator-site-secret"),
      resolver: {
        cname: async () => [],
        a: async () => [],
        aaaa: async () => [],
        txt: async () => [],
      },
    },
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  adminCookie = await s.signIn("operator@operator.test");
  await s.makeInstanceAdmin("operator@operator.test");
  token = (await issueToken("console")).token;
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("who may call the operator API", () => {
  it("takes an operator token or an instance admin's session", async () => {
    expect((await call("GET", "/v1/instance", { token })).status).toBe(200);
    expect((await call("GET", "/v1/instance", { cookie: adminCookie })).status).toBe(200);
    const last = await owner.query(
      "SELECT last_used_at FROM operator_tokens WHERE name = 'console'",
    );
    expect(last.rows[0].last_used_at).not.toBeNull();
  });

  it("names its commit as its release when it is an image of a commit", async () => {
    const info = () => call<{ release: string }>("GET", "/v1/instance", { token });
    expect((await info()).body.release).toBe("dev");
    process.env.ODEON_COMMIT = "0123456789abcdef0123456789abcdef01234567";
    try {
      expect((await info()).body.release).toBe("0123456789ab");
    } finally {
      delete process.env.ODEON_COMMIT;
    }
  });

  it("refuses a token that is not live", async () => {
    const revoked = await issueToken("old");
    expect((await call("GET", "/v1/instance", { token: revoked.token })).status).toBe(200);
    await owner.query("UPDATE operator_tokens SET revoked_at = now() WHERE id = $1", [revoked.id]);
    for (const t of [revoked.token, "odeon_op_short", `odeon_ba_${"x".repeat(43)}`]) {
      const r = await call<{ error: { code: string } }>("GET", "/v1/instance", { token: t });
      expect([r.status, r.body.error.code], t).toEqual([401, "invalid_token"]);
      expect(r.res.headers.get("www-authenticate")).toContain("invalid_token");
    }
  });

  it("does not widen the build agents' routes, which want a session", async () => {
    const r = await call<{ error: { code: string } }>("GET", "/v1/instance/build-agents", {
      token,
    });
    expect([r.status, r.body.error.code]).toEqual([403, "forbidden"]);
    expect((await call("GET", "/v1/instance/build-agents", { cookie: adminCookie })).status).toBe(
      200,
    );
  });
});

describe("organizations", () => {
  let acme: Organization;

  it("creates one and invites its owner, with operator entries and the mail job", async () => {
    const r = await op<Organization>("POST", "/v1/instance/organizations", {
      name: "Acme Festivals",
      ownerEmail: "Owner@Acme.test",
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    acme = r.body;
    expect(acme).toMatchObject({
      name: "Acme Festivals",
      slug: "acme-festivals",
      status: "active",
      suspendedAt: null,
      owners: [{ email: "owner@acme.test", state: "invited" }],
    });
    expect(acme.id).toMatch(/^[A-Za-z0-9]{32}$/);
    const log = await entries(acme.id);
    expect(log.map((e) => [e.action, e.source, e.client_name])).toEqual([
      ["organization.create", "operator", "operator-token:console"],
      ["invitation.create", "operator", "operator-token:console"],
    ]);
    const jobs = await owner.query(
      `SELECT j.payload FROM graphile_worker._private_jobs j
         JOIN graphile_worker._private_tasks t ON t.id = j.task_id
         WHERE t.identifier = 'organizations.invite_mail'`,
    );
    expect(jobs.rows.map((j) => j.payload.orgId)).toContain(acme.id);
  });

  it("records the instance admin of a session as the actor", async () => {
    const r = await call<Organization>("POST", "/v1/instance/organizations", {
      cookie: adminCookie,
      body: { name: "Beta", slug: "beta-org", ownerEmail: "boss@beta.test" },
    });
    expect(r.status).toBe(201);
    const [created] = await entries(r.body.id);
    expect(created).toMatchObject({ source: "operator", client_name: null });
    expect(created!.actor_user_id).not.toBeNull();
  });

  it("refuses a slug in use, a limit it does not know, and a bad body", async () => {
    const taken = await op<{ error: { code: string } }>("POST", "/v1/instance/organizations", {
      name: "Again",
      slug: "acme-festivals",
      ownerEmail: "x@y.test",
    });
    expect([taken.status, taken.body.error.code]).toEqual([409, "slug_taken"]);
    const limits = await op<{ error: { code: string; field: string } }>(
      "POST",
      "/v1/instance/organizations",
      { name: "L", ownerEmail: "x@y.test", limits: { seats: 2 } },
    );
    expect([limits.status, limits.body.error.code]).toEqual([400, "invalid_body"]);
    expect(limits.body.error.field).toMatch(/^limits/);
    const bad = await op<{ error: { code: string } }>("POST", "/v1/instance/organizations", {
      name: "No owner",
    });
    expect([bad.status, bad.body.error.code]).toEqual([400, "invalid_body"]);
  });

  it("answers a repeat with the same Idempotency-Key with the first answer, and creates nothing", async () => {
    const key = crypto.randomUUID();
    const body = { name: "Gamma", ownerEmail: "g@gamma.test" };
    const first = await op<Organization>("POST", "/v1/instance/organizations", body, key);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const again = await op<Organization>("POST", "/v1/instance/organizations", body, key);
    expect(again.status).toBe(201);
    expect(again.res.headers.get("idempotent-replayed")).toBe("true");
    expect(again.body).toEqual(first.body);
    const n = await owner.query(
      "SELECT count(*)::int AS n FROM organizations WHERE slug = 'gamma'",
    );
    expect(n.rows[0].n).toBe(1);
    // Another caller's key is its own.
    const session = await call("POST", "/v1/instance/organizations", {
      cookie: adminCookie,
      key,
      body,
    });
    expect(session.status).toBe(409);
    const reused = await op<{ error: { code: string } }>(
      "POST",
      `/v1/instance/organizations/${first.body.id}/suspend`,
      {},
      key,
    );
    expect([reused.status, reused.body.error.code]).toEqual([422, "idempotency_key_reused"]);
    const junk = await op("POST", "/v1/instance/organizations", body, "has space");
    expect(junk.status).toBe(400);
  });

  it("lists by slug, a page at a time, and searches names, slugs and emails", async () => {
    const page = await op<{ items: Organization[]; nextCursor: string | null }>(
      "GET",
      "/v1/instance/organizations?limit=2",
    );
    expect(page.body.items.map((o) => o.slug)).toEqual(["acme-festivals", "beta-org"]);
    const next = await op<{ items: Organization[]; nextCursor: string | null }>(
      "GET",
      `/v1/instance/organizations?limit=2&cursor=${page.body.nextCursor}`,
    );
    expect(next.body.items.map((o) => o.slug)).toEqual(["gamma"]);
    expect(next.body.nextCursor).toBeNull();
    const byEmail = await op<{ items: Organization[] }>(
      "GET",
      "/v1/instance/organizations?q=BOSS@beta",
    );
    expect(byEmail.body.items.map((o) => o.slug)).toEqual(["beta-org"]);
    const pct = await op<{ items: Organization[] }>("GET", "/v1/instance/organizations?q=%25");
    expect(pct.body.items).toEqual([]);
    expect((await op("GET", "/v1/instance/organizations?cursor=@@")).status).toBe(400);
  });

  it("reads one, and answers 404 for none", async () => {
    expect((await op<Organization>("GET", `/v1/instance/organizations/${acme.id}`)).body).toEqual(
      acme,
    );
    const none = await op<{ error: { code: string } }>("GET", "/v1/instance/organizations/nope");
    expect([none.status, none.body.error.code]).toEqual([404, "organization_not_found"]);
  });

  it("lets the invited owner sign in by email code, accept, and show as active", async () => {
    let members = await op<{ items: OrganizationMember[] }>(
      "GET",
      `/v1/instance/organizations/${acme.id}/members`,
    );
    expect(members.body.items).toEqual([
      {
        email: "owner@acme.test",
        name: null,
        role: "owner",
        state: "invited",
        lastSignInAt: null,
        invitationId: expect.any(String),
        expiresAt: expect.any(String),
        supportExpiresAt: null,
      },
    ]);
    const cookie = await s.signIn("owner@acme.test");
    const invitations = await json<{ id: string; organizationId: string }[]>(
      await s.request("/api/auth/organization/list-user-invitations", { cookie }),
    );
    const mine = invitations.find((i) => i.organizationId === acme.id)!;
    const accepted = await s.request("/api/auth/organization/accept-invitation", {
      method: "POST",
      cookie,
      json: { invitationId: mine.id },
    });
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    members = await op("GET", `/v1/instance/organizations/${acme.id}/members`);
    expect(members.body.items).toMatchObject([
      { email: "owner@acme.test", role: "owner", state: "active", invitationId: null },
    ]);
    const got = await op<Organization>("GET", `/v1/instance/organizations/${acme.id}`);
    expect(got.body.owners).toEqual([{ email: "owner@acme.test", state: "active" }]);
  });

  it("invites another owner, resends the invitation, and refuses an owner twice", async () => {
    const added = await op<Organization>("POST", `/v1/instance/organizations/${acme.id}/owners`, {
      email: "second@acme.test",
    });
    expect(added.status).toBe(200);
    expect(added.body.owners).toEqual([
      { email: "owner@acme.test", state: "active" },
      { email: "second@acme.test", state: "invited" },
    ]);
    const twice = await op<{ error: { code: string } }>(
      "POST",
      `/v1/instance/organizations/${acme.id}/owners`,
      { email: "owner@acme.test" },
    );
    expect([twice.status, twice.body.error.code]).toEqual([409, "already_owner"]);
    const members = await op<{ items: OrganizationMember[] }>(
      "GET",
      `/v1/instance/organizations/${acme.id}/members`,
    );
    const invited = members.body.items.find((m) => m.state === "invited")!;
    const resent = await op(
      "POST",
      `/v1/instance/organizations/${acme.id}/invitations/${invited.invitationId}/resend`,
    );
    expect(resent.status).toBe(204);
    const missing = await op<{ error: { code: string } }>(
      "POST",
      `/v1/instance/organizations/${acme.id}/invitations/nope/resend`,
    );
    expect([missing.status, missing.body.error.code]).toEqual([404, "invitation_not_found"]);
    expect((await entries(acme.id)).map((e) => e.action)).toContain("invitation.resend");
  });

  it("writes the invitation mail in the invitee's language", () => {
    const m = invitationMessage(
      {
        email: "a@b.test",
        organizationName: "Acme\nFestivals",
        role: "owner",
        expiresAt: "2026-11-23T10:00:00Z",
        locale: null,
      },
      "https://odeon.example.org/",
    );
    expect(m.to).toEqual(["a@b.test"]);
    expect(m.subject).toBe("You are invited to Acme Festivals");
    expect(m.text).toContain("https://odeon.example.org/admin/");
    expect(m.text).toContain("November 23, 2026");
    expect(m.html).toContain('<a href="https://odeon.example.org/admin/"');
  });
});

describe("a suspended organization", () => {
  let dark: SeedResult;
  let lit: SeedResult;
  let darkCookie: string;
  let litCookie: string;
  let snapshotBefore: string;

  const pointer = (query: string) =>
    s.request(`/v1/snapshots/current?caps=schedule@1&${query}`, { headers: appClient(1) });
  const feed = (edition: string) => s.request(`/v1/feeds/sessions?edition=${edition}`);
  const code = async (res: Response) => [
    res.status,
    (await json<{ error?: { code: string } }>(res)).error?.code,
  ];

  beforeAll(async () => {
    darkCookie = await s.signIn("dark@dark.test");
    const darkOrg = await s.createOrg(darkCookie, "dark-org");
    dark = await seedFixtures(createDb(s.pool), darkOrg);
    litCookie = await s.signIn("lit@lit.test");
    const litOrg = await s.createOrg(litCookie, "lit-org");
    // The fixtures have fixed ids: the other organization's event is made through the API.
    const ev = await json<{ id: string }>(
      await s.request("/v1/events", {
        method: "POST",
        cookie: litCookie,
        json: {
          name: { en: "Fest" },
          slug: "lit-fest",
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en"] },
        },
      }),
    );
    const ed = await json<{ id: string }>(
      await s.request(`/v1/editions?event=${ev.id}`, {
        method: "POST",
        cookie: litCookie,
        json: {
          timeZone: "Europe/Paris",
          name: { en: "2027" },
          startsOn: "2027-07-09",
          endsOn: "2027-07-11",
        },
      }),
    );
    lit = { orgId: litOrg, eventId: ev.id, eventSlug: "lit-fest", editionId: ed.id, sessions: 0 };
    const p = await pointer(`event=${dark.eventId}`);
    expect(p.status).toBe(200);
    snapshotBefore = (await json<{ name: string }>(p)).name;
  });

  it("is suspended with a reason, once, with an operator entry", async () => {
    const r = await op<Organization>("POST", `/v1/instance/organizations/${dark.orgId}/suspend`, {
      reason: "unpaid",
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "suspended", suspendedReason: "unpaid" });
    expect(r.body.suspendedAt).not.toBeNull();
    const again = await op<Organization>(
      "POST",
      `/v1/instance/organizations/${dark.orgId}/suspend`,
    );
    expect(again.body.suspendedAt).toBe(r.body.suspendedAt);
    const log = (await entries(dark.orgId)).filter((e) => e.action === "organization.suspend");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ source: "operator", summary: { reason: "unpaid" } });
  });

  it("serves no feed, live channel, snapshot or website host, while the other organization does", async () => {
    expect(await code(await feed(dark.editionId))).toEqual([503, "organization_suspended"]);
    expect((await feed(lit.editionId)).status).toBe(200);
    await expect(liveScope(createDb(s.pool), dark.editionId)).rejects.toMatchObject({
      code: "organization_suspended",
    });
    await expect(liveScope(createDb(s.pool), lit.editionId)).resolves.toMatchObject({
      orgId: lit.orgId,
    });
    expect(await code(await s.request(`/v1/snapshots/${snapshotBefore}`))).toEqual([
      503,
      "organization_suspended",
    ]);
    expect(await code(await pointer(`event=${dark.eventId}&surface=web`))).toEqual([
      503,
      "organization_suspended",
    ]);
    expect((await pointer(`event=${lit.eventId}&surface=web`)).status).toBe(404);
    const host = (label: string) => s.request(`/v1/site/host?name=${label}.${BASE}`);
    const darkLabel = (
      await owner.query("SELECT hostname FROM site_domains WHERE event_id = $1", [dark.eventId])
    ).rows[0].hostname;
    const litLabel = (
      await owner.query("SELECT hostname FROM site_domains WHERE event_id = $1", [lit.eventId])
    ).rows[0].hostname;
    expect(await code(await host(darkLabel))).toEqual([503, "organization_suspended"]);
    expect((await host(litLabel)).status).toBe(200);
    // Its certificates stay: Caddy may still renew them.
    expect((await s.request(`/internal/tls/ask?domain=${darkLabel}.${BASE}`)).status).toBe(200);
    // Devices register and forms submit through public lookups too.
    expect(await code(await s.request(`/v1/devices/challenge?event=${dark.eventId}`))).toEqual([
      503,
      "organization_suspended",
    ]);
    expect((await s.request(`/v1/devices/challenge?event=${lit.eventId}`)).status).toBe(200);
  });

  it("points its apps at a maintenance snapshot with nothing of the organization's", async () => {
    const p = await pointer(`event=${dark.eventId}`);
    expect(p.status).toBe(200);
    const ptr = await json<{ name: string; minSupportedBuild: number }>(p);
    expect(ptr.minSupportedBuild).toBe(0);
    expect(ptr.name).not.toBe(snapshotBefore);
    const res = await s.request(`/v1/snapshots/${ptr.name}`);
    expect(res.status).toBe(200);
    const snap = (await res.json()) as Record<string, any>;
    expect(snap.maintenance).toEqual({ message: "" });
    expect(snap.strings ?? {}).toEqual({});
    expect(snap.event.id).toBe(dark.eventId);
    expect(snap.event.name).toBeUndefined();
    expect(snap.app.version).toBeUndefined();
    // By slug too; the other organization's app is untouched.
    expect((await pointer(`slug=${dark.eventSlug}`)).status).toBe(200);
    const other = await json<{ name: string }>(await pointer(`event=${lit.eventId}`));
    const otherSnap = (await (await s.request(`/v1/snapshots/${other.name}`)).json()) as Record<
      string,
      unknown
    >;
    expect(otherSnap.maintenance).toBeUndefined();
  });

  it("refuses its management API and API clients, while its members still sign in", async () => {
    expect(await code(await s.request("/v1/events", { cookie: darkCookie }))).toEqual([
      503,
      "organization_suspended",
    ]);
    expect((await s.request("/v1/events", { cookie: litCookie })).status).toBe(200);
    const again = await s.signIn("dark@dark.test");
    expect(again).toMatch(/(^|; )odeon_session=/);
  });

  it("makes its jobs wait, and no agent claims its builds", async () => {
    const added: unknown[][] = [];
    const helpers = {
      job: { id: "1", attempts: 1, max_attempts: 10, key: "k" },
      abortSignal: new AbortController().signal,
      addJob: async (...args: unknown[]) => {
        added.push(args);
      },
    } as unknown as JobHelpers;
    await s.jobs.taskList["organizations.invite_mail"]!(
      { orgId: dark.orgId, runId: null, data: { invitationId: "none" } },
      helpers,
    );
    expect(added).toHaveLength(1);
    expect(added[0]![0]).toBe("organizations.invite_mail");
    expect(added[0]![2]).toMatchObject({ jobKey: "k", maxAttempts: 10 });
    const at = (added[0]![2] as { runAt: Date }).runAt.getTime();
    expect(at - Date.now()).toBeGreaterThan(SUSPENDED_RETRY_MS - 5000);
    // The other organization's job runs (and finds no invitation).
    await s.jobs.taskList["organizations.invite_mail"]!(
      { orgId: lit.orgId, runId: null, data: { invitationId: "none" } },
      helpers,
    );
    expect(added).toHaveLength(1);

    for (const e of [dark, lit]) {
      await owner.query(
        `INSERT INTO builds (org_id, event_id, platform, state, shell_version, version, build_number,
           manifest, manifest_sha256, requested_at)
         VALUES ($1, $2, 'ios', 'requested', '1.0.0', '1.0.0', 1, '{}', $3, now())`,
        [e.orgId, e.eventId, "a".repeat(64)],
      );
    }
    const queue = await s.pool.query("SELECT org_id FROM odeon_build_queue('{ios}', 5)");
    expect(queue.rows.map((r) => r.org_id)).toEqual([lit.orgId]);
    await owner.query("DELETE FROM builds");
  });

  it("answers everything again once resumed", async () => {
    const r = await op<Organization>("POST", `/v1/instance/organizations/${dark.orgId}/resume`);
    expect(r.body).toMatchObject({ status: "active", suspendedAt: null, suspendedReason: null });
    expect((await feed(dark.editionId)).status).toBe(200);
    expect((await s.request(`/v1/snapshots/${snapshotBefore}`)).status).toBe(200);
    const p = await json<{ name: string }>(await pointer(`event=${dark.eventId}`));
    expect(p.name).toBe(snapshotBefore);
    expect((await s.request("/v1/events", { cookie: darkCookie })).status).toBe(200);
    expect((await entries(dark.orgId)).map((e) => e.action)).toContain("organization.resume");
  });
});

describe("the CLI's organization commands (odeon init, odeon org)", () => {
  const run = (command: OrganizationCommand) =>
    organizationCommand(createOrganizationService({ db: createDb(s.pool) }), {
      command,
      summary: { command: "init", operator: "ops", release: "0.1.0" },
    });

  it("makes init's owner a member at once, creating their account, with odeon's entries", async () => {
    const org = (await run({
      op: "create",
      input: { name: "Self Hosted", slug: "self-hosted", ownerEmail: "me@self.test" },
      owner: "member",
    })) as Organization;
    expect(org.owners).toEqual([{ email: "me@self.test", state: "active" }]);
    const log = await entries(org.id);
    expect(log.map((e) => [e.action, e.client_name, e.summary.command])).toEqual([
      ["organization.create", "odeon", "init"],
      ["member.create", "odeon", "init"],
    ]);
    // They sign in by email code into their organization.
    const cookie = await s.signIn("me@self.test");
    const list = await json<{ slug: string }[]>(
      await s.request("/api/auth/organization/list", { cookie }),
    );
    expect(list.map((o) => o.slug)).toContain("self-hosted");
  });

  it("finds an organization by slug, and answers refusals as codes", async () => {
    expect(
      await run({ op: "suspend", org: "self-hosted", input: { reason: "test" } }),
    ).toMatchObject({
      slug: "self-hosted",
      status: "suspended",
    });
    expect(await run({ op: "resume", org: "self-hosted" })).toMatchObject({ status: "active" });
    expect(await run({ op: "get", org: "nope" })).toEqual({
      error: { code: "organization_not_found" },
    });
    expect(
      await run({
        op: "create",
        input: { name: "X", slug: "self-hosted", ownerEmail: "a@b.test" },
      }),
    ).toEqual({ error: { code: "slug_taken", field: "slug" } });
  });
});

describe("MCP and mail per organization", () => {
  let org: Organization;
  beforeAll(async () => {
    org = (
      await op<Organization>("POST", "/v1/instance/organizations", {
        name: "Gamma",
        slug: "gamma-org",
        ownerEmail: "boss@gamma.test",
      })
    ).body;
  });

  it("shows the install's settings and each organization's switch, which follows the install by default", async () => {
    const info = await op<{ mcp: unknown }>("GET", "/v1/instance");
    expect(info.body.mcp).toEqual({ enabled: false, scopes: null, orgDefault: true });
    expect(org.mcp).toEqual({
      enabled: null,
      scopes: null,
      effective: { enabled: false, scopes: null },
    });
    await owner.query(
      `INSERT INTO instance_settings (key, value, updated_at)
       VALUES ('mcp.enabled', 'true', now()), ('mcp.scopes', '["content:read","content:write"]', now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    );
    const got = await op<Organization>("GET", `/v1/instance/organizations/${org.id}`);
    expect(got.body.mcp.effective).toEqual({
      enabled: true,
      scopes: ["content:read", "content:write"],
    });
  });

  it("sets an organization's switch and scopes within the install's, and logs it", async () => {
    const path = `/v1/instance/organizations/${org.id}/mcp`;
    const off = await op("PUT", path, { enabled: false }, "mcp-off-1");
    expect(off.status).toBe(200);
    expect(off.body).toEqual({
      enabled: false,
      scopes: null,
      effective: { enabled: false, scopes: ["content:read", "content:write"] },
    });
    const replay = await op("PUT", path, { enabled: false }, "mcp-off-1");
    expect(replay.res.headers.get("idempotent-replayed")).toBe("true");
    const on = await op("PUT", path, { enabled: true, scopes: ["content:read", "media:write"] });
    // The install's list bounds it: media:write is not on it.
    expect(on.body).toEqual({
      enabled: true,
      scopes: ["content:read", "media:write"],
      effective: { enabled: true, scopes: ["content:read"] },
    });
    // A key not given stays; null follows the install again.
    const back = await op("PUT", path, { enabled: null });
    expect(back.body).toMatchObject({ enabled: null, scopes: ["content:read", "media:write"] });
    expect((await op("GET", path)).body).toEqual(back.body);
    const bad = await op<{ error: { code: string } }>("PUT", path, { scopes: ["members:manage"] });
    expect([bad.status, bad.body.error.code]).toEqual([400, "invalid_body"]);
    const extra = await op<{ error: { code: string } }>("PUT", path, { enabeld: true });
    expect(extra.status).toBe(400);
    const missing = await op("PUT", "/v1/instance/organizations/nope/mcp", { enabled: true });
    expect(missing.status).toBe(404);
    const logged = (await entries(org.id)).filter((e) => e.action === "organization.mcp_update");
    expect(logged.map((e) => e.summary.enabled)).toEqual([false, true, null]);
    expect(logged[0]).toMatchObject({ source: "operator", client_name: "operator-token:console" });
    // The install's default for organizations.
    await owner.query(
      `INSERT INTO instance_settings (key, value, updated_at) VALUES ('mcp.org_default', 'false', now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    );
    expect(
      (await op<{ effective: { enabled: boolean } }>("GET", path)).body.effective.enabled,
    ).toBe(false);
    await owner.query(
      "DELETE FROM instance_settings WHERE key IN ('mcp.enabled', 'mcp.scopes', 'mcp.org_default')",
    );
  });

  it("reads the mail identity its owners set", async () => {
    const path = `/v1/instance/organizations/${org.id}/mail`;
    expect((await op("GET", path)).body).toEqual({ fromName: null, replyTo: null });
    const c = await owner.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('odeon.org_id', $1, true)", [org.id]);
      await c.query(
        "INSERT INTO organization_mail (org_id, from_name, reply_to) VALUES ($1, 'Gamma Fest', 'hi@gamma.example')",
        [org.id],
      );
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    expect((await op("GET", path)).body).toEqual({
      fromName: "Gamma Fest",
      replyTo: "hi@gamma.example",
    });
    expect((await op("GET", "/v1/instance/organizations/nope/mail")).status).toBe(404);
  });
});

describe("the openodeon attribution per organization", () => {
  let org: Organization;
  let hostname: string;
  const path = () => `/v1/instance/organizations/${org.id}/white-label`;
  const attribution = async () =>
    (await json<{ attribution: boolean }>(await s.request(`/v1/site/host?name=${hostname}`)))
      .attribution;

  beforeAll(async () => {
    const cookie = await s.signIn("boss@label.test");
    const id = await s.createOrg(cookie, "label-org");
    org = (await op<Organization>("GET", `/v1/instance/organizations/${id}`)).body;
    const ev = await json<{ id: string }>(
      await s.request("/v1/events", {
        method: "POST",
        cookie,
        json: {
          name: { en: "Label Fest" },
          slug: "label-fest",
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en"] },
        },
      }),
    );
    const label = (
      await owner.query("SELECT hostname FROM site_domains WHERE event_id = $1", [ev.id])
    ).rows[0].hostname;
    hostname = `${label}.${BASE}`;
  });

  it("is on every organization, and cannot be taken off without a license", async () => {
    expect(org.whiteLabel).toEqual({ enabled: false, effective: false });
    expect(await attribution()).toBe(true);
    const refused = await op<{ error: { code: string; feature: string } }>("PUT", path(), {
      enabled: true,
    });
    expect([refused.status, refused.body.error.code, refused.body.error.feature]).toEqual([
      403,
      "license_required",
      "white_label",
    ]);
    expect(await attribution()).toBe(true);
    expect((await op<{ license: unknown }>("GET", "/v1/instance")).body.license).toBeNull();
  });

  it("is taken off by the operator under a license, and is back when the license ends", async () => {
    licensed = true;
    const on = await op("PUT", path(), { enabled: true }, "label-on-1");
    expect([on.status, on.body]).toEqual([200, { enabled: true, effective: true }]);
    const replay = await op("PUT", path(), { enabled: true }, "label-on-1");
    expect(replay.res.headers.get("idempotent-replayed")).toBe("true");
    expect(await attribution()).toBe(false);
    expect((await op("GET", path())).body).toEqual({ enabled: true, effective: true });
    // The license ends: the switch stays, and applies no more.
    licensed = false;
    expect((await op("GET", path())).body).toEqual({ enabled: true, effective: false });
    expect(await attribution()).toBe(true);
    // Putting the attribution back needs no license.
    const off = await op("PUT", path(), { enabled: false });
    expect(off.body).toEqual({ enabled: false, effective: false });
    const bad = await op<{ error: { code: string } }>("PUT", path(), { enabled: null });
    expect([bad.status, bad.body.error.code]).toEqual([400, "invalid_body"]);
    expect(
      (await op("PUT", "/v1/instance/organizations/nope/white-label", { enabled: false })).status,
    ).toBe(404);
    const logged = (await entries(org.id)).filter(
      (e) => e.action === "organization.white_label_update",
    );
    expect(logged.map((e) => e.summary.enabled)).toEqual([true, false]);
    expect(logged[0]).toMatchObject({ source: "operator", client_name: "operator-token:console" });
  });

  it("is not for someone who is no operator to switch", async () => {
    const cookie = await s.signIn("nobody@label.test");
    const r = await call("PUT", path(), { cookie, body: { enabled: true } });
    expect(r.status).toBe(403);
  });
});
