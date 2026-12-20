/**
 * The operator API: operator tokens and instance admin sessions, an organization and its invited
 * owner, and suspension: a suspended organization is dark on every public surface while another
 * organization of the install is not, until it is resumed.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  createKeyring,
  liveScope,
  seedFixtures,
  type Organization,
  type OrganizationMember,
  type SeedResult,
} from "@openodeon/core";
import { createDb } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
