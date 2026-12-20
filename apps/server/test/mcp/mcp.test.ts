/**
 * MCP end to end, with the official MCP client over HTTP against a real server: the switch,
 * dynamic registration, authorization with PKCE through the consent page, tools per role, scope
 * and instance allow-list, a content write, confirmation tokens and their failures, tenant
 * isolation, a removed member, an organization's own switch, and bearer tokens on /v1.
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import rootPackage from "../../../../package.json" with { type: "json" };
import {
  authorize,
  call,
  connect,
  startMcpServer,
  type McpTestServer,
  type TestProvider,
} from "./harness.ts";

let s: McpTestServer;
let owner: string;
let orgId: string;
let otherOwner: string;
let otherOrgId: string;
let editor: string;
let translator: string;
let viewer: string;
let eventId: string;
let editionId: string;
let ownerAgent: TestProvider;
let client: Client;

const bearer = (p: TestProvider) => ({ authorization: `Bearer ${p.saved!.access_token}` });
const toolNames = async (c: Client) => (await c.listTools()).tools.map((t) => t.name);

async function v1(path: string, init: { cookie?: string; json?: unknown; method?: string } = {}) {
  const res = await s.request(path, {
    method: init.method ?? (init.json ? "POST" : "GET"),
    ...(init.cookie ? { cookie: init.cookie } : {}),
    ...(init.json !== undefined ? { json: init.json } : {}),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

beforeAll(async () => {
  s = await startMcpServer();
  owner = await s.signIn("owner@mcp.test");
  orgId = await s.createOrg(owner, "mcp-a");
  otherOwner = await s.signIn("other@mcp.test");
  otherOrgId = await s.createOrg(otherOwner, "mcp-b");
  editor = await s.memberWithRole("editor@mcp.test", orgId, "editor");
  translator = await s.memberWithRole("translator@mcp.test", orgId, "translator");
  viewer = await s.memberWithRole("viewer@mcp.test", orgId, "viewer");
  const ev = await v1("/v1/events", {
    cookie: owner,
    json: {
      name: { en: "Fest" },
      slug: "mcp-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    },
  });
  expect(ev.status, JSON.stringify(ev.body)).toBe(201);
  eventId = ev.body.id;
  const ed = await v1(`/v1/editions?event=${eventId}`, {
    cookie: owner,
    json: {
      timeZone: "Europe/Paris",
      name: { en: "2027" },
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
    },
  });
  editionId = ed.body.id;
});

afterAll(async () => {
  await client?.close().catch(() => {});
  await s?.close();
});

/** The product version the server reports: the root package.json, bumped at each release. */
const VERSION = rootPackage.version;

describe("while MCP is off (a new install)", () => {
  it("answers 404 for MCP, discovery, the pages and the provider, and refuses bearer tokens", async () => {
    const st = await v1("/v1/instance/mcp", { cookie: viewer });
    expect(st.status).toBe(200);
    expect(st.body).toMatchObject({ enabled: false, scopes: null, version: VERSION });
    for (const path of [
      "/mcp",
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-authorization-server/api/auth",
      "/oauth/consent",
      "/oauth/sign-in",
      "/api/auth/oauth2/authorize?client_id=x",
      "/api/auth/.well-known/oauth-authorization-server",
    ]) {
      expect((await fetch(s.base + path)).status, path).toBe(404);
    }
    const reg = await fetch(`${s.base}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:9/cb"] }),
    });
    expect(reg.status).toBe(404);
    const api = await fetch(`${s.base}/v1/events`, { headers: { authorization: "Bearer abc" } });
    expect(api.status).toBe(401);
  });
});

describe("authorization", () => {
  beforeAll(async () => s.setMcp(true));

  it("registers a client, signs it in with PKCE through the consent page and exchanges the code", async () => {
    const r = await authorize(s, owner, { name: "Claude test" });
    ownerAgent = r.provider;
    expect(r.html).toContain("Claude test");
    expect(r.html).toContain("mcp-a");
    expect(ownerAgent.info?.client_id).toBeTruthy();
    expect(ownerAgent.saved).toMatchObject({ token_type: expect.stringMatching(/bearer/i) });
    expect(ownerAgent.saved?.refresh_token).toBeTruthy();
    client = await connect(s, ownerAgent);
    expect(client.getServerVersion()).toMatchObject({ name: "openodeon", version: VERSION });
  });

  it("redeems a code only with its PKCE verifier", async () => {
    const r = await authorize(s, owner, { name: "PKCE", exchange: false });
    const redeem = (verifier: string) =>
      fetch(`${s.base}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: r.callback.get("code")!,
          redirect_uri: r.provider.redirect,
          client_id: r.provider.info!.client_id,
          code_verifier: verifier,
        }),
      });
    expect((await redeem("x".repeat(50))).status).toBe(400);
    const r2 = await authorize(s, owner, { name: "PKCE 2", exchange: false });
    const ok = await fetch(`${s.base}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: r2.callback.get("code")!,
        redirect_uri: r2.provider.redirect,
        client_id: r2.provider.info!.client_id,
        code_verifier: r2.provider.verifier,
      }),
    });
    expect(ok.status, await ok.clone().text()).toBe(200);
  });
});

describe("tools", () => {
  it("lists only what a role allows", async () => {
    const forViewer = await connect(s, (await authorize(s, viewer, { name: "V" })).provider);
    const v = await toolNames(forViewer);
    expect(v).toContain("sessions_list");
    expect(v).not.toContain("sessions_create");
    expect(v).not.toContain("audit_list");
    const forTranslator = await connect(
      s,
      (await authorize(s, translator, { name: "T" })).provider,
    );
    const t = await toolNames(forTranslator);
    expect(t).toEqual(expect.arrayContaining(["translations_update_units", "sessions_update"]));
    expect(t).not.toContain("sessions_create");
    const refused = await call(forViewer, "sessions_create", {
      editionId,
      label: { en: "Talk" },
    }).catch((e: Error) => ({ ok: false, body: { error: { code: e.message } } }));
    expect(refused.ok).toBe(false);
    await forViewer.close();
    await forTranslator.close();
  });

  it("narrows to the token's scopes and to the instance allow-list", async () => {
    const reader = (await authorize(s, owner, { name: "Reader", scope: "content:read" })).provider;
    const c = await connect(s, reader);
    const names = await toolNames(c);
    expect(names).toContain("places_list");
    expect(names).not.toContain("places_create");
    const refused = await call(c, "places_create", { event: eventId, name: { en: "X" } }).catch(
      () => ({
        ok: false,
      }),
    );
    expect(refused.ok).toBe(false);
    // The scope narrows /v1 too, for a token issued for the API.
    const apiReader = (
      await authorize(s, owner, { name: "API reader", scope: "content:read", resource: "v1" })
    ).provider;
    const api = await fetch(`${s.base}/v1/places?event=${eventId}`, {
      method: "POST",
      headers: { ...bearer(apiReader), "content-type": "application/json" },
      body: JSON.stringify({ name: { en: "X" }, kind: "stage" }),
    });
    expect(api.status).toBe(403);
    expect(await api.json()).toMatchObject({ error: { code: "forbidden" } });
    await c.close();

    await s.setMcp(true, ["content:read", "translations:write"]);
    try {
      const capped = await connect(s, ownerAgent);
      const n = await toolNames(capped);
      expect(n).toContain("translations_update_units");
      expect(n).not.toContain("sessions_create");
      const r = await call(capped, "sessions_create", { editionId, label: { en: "Talk" } }).catch(
        () => ({
          ok: false,
        }),
      );
      expect(r.ok).toBe(false);
      expect((await v1("/v1/instance/mcp", { cookie: owner })).body.scopes).toEqual([
        "content:read",
        "translations:write",
      ]);
      await capped.close();
    } finally {
      await s.setMcp(true);
    }
  });

  it("creates and updates content", async () => {
    const place = await call(client, "places_create", {
      event: eventId,
      name: { en: "Main stage" },
      kind: "stage",
    });
    expect(place.ok, JSON.stringify(place.body)).toBe(true);
    const session = await call(client, "sessions_create", {
      editionId,
      label: { en: "Opening night" },
      placeId: place.body.id,
      startsAt: "2027-07-09T19:00:00Z",
    });
    expect(session.ok, JSON.stringify(session.body)).toBe(true);
    expect(session.body).toMatchObject({ status: "draft", label: { en: "Opening night" } });
    // The session's place is in its edition from then on.
    const entries = await call(client, "place_entries_list", { edition: editionId });
    expect(entries.body.items.map((e: { placeId: string }) => e.placeId)).toContain(place.body.id);
    const updated = await call(client, "sessions_update", {
      id: session.body.id,
      ifMatch: session.body.updatedAt,
      changes: { label: { en: "Opening night", fr: "Soirée d'ouverture" } },
    });
    expect(updated.ok, JSON.stringify(updated.body)).toBe(true);
    expect(updated.body.label.fr).toBe("Soirée d'ouverture");
    const stale = await call(client, "sessions_update", {
      id: session.body.id,
      ifMatch: session.body.updatedAt,
      changes: { minimumAge: 12 },
    });
    expect(stale).toEqual({ ok: false, body: { error: { code: "version_mismatch" } } });
    const bad = await call(client, "sessions_create", { editionId, label: 5 });
    expect(bad.ok).toBe(false);
    expect(bad.body.error.code).toBe("invalid_arguments");
  });
});

describe("confirmation tokens", () => {
  let sessionId: string;
  const publish = (args: Record<string, unknown> = {}, c = client) =>
    call(c, "sessions_publish", { id: sessionId, ...args });

  beforeAll(async () => {
    const r = await call(client, "sessions_create", {
      editionId,
      label: { en: "Keynote" },
    });
    sessionId = r.body.id;
  });

  it("previews without changing anything, then applies once", async () => {
    const ask = await publish();
    expect(ask.ok).toBe(true);
    expect(ask.body).toMatchObject({
      status: "confirmation_required",
      preview: {
        items: [{ id: sessionId, label: "Keynote", status: "draft" }],
        changes: { status: { from: "draft", to: "published" } },
      },
    });
    expect((await call(client, "sessions_get", { id: sessionId })).body.status).toBe("draft");
    const done = await publish({ confirmationToken: ask.body.confirmationToken });
    expect(done.body).toMatchObject({ status: "applied", result: { status: "published" } });
    const replay = await publish({ confirmationToken: ask.body.confirmationToken });
    expect(replay.body).toEqual({ error: { code: "confirmation_used" } });
  });

  it("refuses a token for other arguments, another tool or another user", async () => {
    const ask = await call(client, "sessions_unpublish", { id: sessionId });
    const token = ask.body.confirmationToken;
    const other = await call(client, "sessions_unpublish", {
      id: sessionId,
      ifMatch: "2020-01-01T00:00:00Z",
      confirmationToken: token,
    });
    expect(other.body).toEqual({ error: { code: "confirmation_invalid" } });
    const tool = await call(client, "sessions_delete", { id: sessionId, confirmationToken: token });
    expect(tool.body).toEqual({ error: { code: "confirmation_invalid" } });
    const editorAgent = await connect(s, (await authorize(s, editor, { name: "Editor" })).provider);
    const user = await call(editorAgent, "sessions_unpublish", {
      id: sessionId,
      confirmationToken: token,
    });
    expect(user.body).toEqual({ error: { code: "confirmation_invalid" } });
    await editorAgent.close();
    // Still good for its own user and arguments.
    const ok = await call(client, "sessions_unpublish", {
      id: sessionId,
      confirmationToken: token,
    });
    expect(ok.body).toMatchObject({ status: "applied", result: { status: "draft" } });
  });
});

describe("tenants and membership", () => {
  it("keeps an organization's token inside it", async () => {
    const otherAgent = (await authorize(s, otherOwner, { name: "Other" })).provider;
    const c = await connect(s, otherAgent);
    const mine = await call(client, "sessions_list", { edition: editionId });
    const someId = mine.body.items[0].id;
    expect((await call(c, "sessions_get", { id: someId })).body).toEqual({
      error: { code: "not_found" },
    });
    expect((await call(c, "sessions_list", { edition: editionId })).body.items).toEqual([]);
    expect((await call(c, "events_list", {})).body.items).toEqual([]);
    void otherOrgId;
    await c.close();
  });

  it("stops a removed member's tokens at once", async () => {
    const agent = (await authorize(s, editor, { name: "Leaving" })).provider;
    const apiAgent = (await authorize(s, editor, { name: "Leaving API", resource: "v1" })).provider;
    const ok = await fetch(`${s.base}/v1/sessions?edition=${editionId}`, {
      headers: bearer(apiAgent),
    });
    expect(ok.status).toBe(200);
    await s.owner(
      "DELETE FROM members WHERE user_id = (SELECT id FROM users WHERE email = 'editor@mcp.test')",
    );
    const res = await fetch(`${s.base}/mcp`, {
      method: "POST",
      headers: {
        ...bearer(agent),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "not_a_member" } });
    const api = await fetch(`${s.base}/v1/sessions?edition=${editionId}`, {
      headers: bearer(apiAgent),
    });
    expect(api.status).toBe(403);
  });
});

describe("bearer tokens on /v1", () => {
  let apiAgent: TestProvider;
  it("act as the token's user, organization and client, with source api", async () => {
    apiAgent = (await authorize(s, owner, { name: "Claude test", resource: "v1" })).provider;
    // A token issued for /mcp is not one for /v1, and the other way round.
    const wrong = await fetch(`${s.base}/v1/tags`, { headers: bearer(ownerAgent) });
    expect(wrong.status, await wrong.clone().text()).toBe(401);
    const res = await fetch(`${s.base}/v1/tags?event=${eventId}`, {
      method: "POST",
      headers: { ...bearer(apiAgent), "content-type": "application/json" },
      body: JSON.stringify({ kind: "genre", name: { en: "jazz" } }),
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const tag = (await res.json()) as { id: string };
    const entry = await s.owner(
      "SELECT source, client_name, summary FROM audit_log WHERE entity_id = $1",
      [tag.id],
    );
    expect(entry.rows[0]).toMatchObject({ source: "api", client_name: "Claude test" });
    const bad = await fetch(`${s.base}/v1/tags`, { headers: { authorization: "Bearer nope" } });
    expect(bad.status).toBe(401);
    expect(bad.headers.get("www-authenticate")).toContain("oauth-protected-resource/v1");
    // Cookie sessions are unchanged.
    expect((await v1("/v1/tags", { cookie: owner })).status).toBe(200);
    // GET /v1/me names the token's scopes, and its permissions are the role's narrowed to them.
    const me = (await (await fetch(`${s.base}/v1/me`, { headers: bearer(apiAgent) })).json()) as {
      role: string;
      scopes: string[];
      permissions: string[];
    };
    expect(me.role).toBe("owner");
    expect(Array.isArray(me.scopes)).toBe(true);
    expect(me.permissions.every((p) => me.scopes.includes(p))).toBe(true);
    expect(me.permissions).not.toContain("members:manage");
  });
});

describe("per organization", () => {
  let apiAgent: TestProvider;
  let otherAgent: TestProvider;
  const tools = (p: TestProvider) =>
    fetch(`${s.base}/mcp`, {
      method: "POST",
      headers: {
        ...bearer(p),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  const tags = (p: TestProvider) => fetch(`${s.base}/v1/tags`, { headers: bearer(p) });
  beforeAll(async () => {
    apiAgent = (await authorize(s, owner, { name: "Per org", resource: "v1" })).provider;
    otherAgent = (await authorize(s, otherOwner, { name: "Other org", resource: "v1" })).provider;
  });
  afterAll(async () => {
    await s.owner("UPDATE organizations SET mcp_enabled = NULL, mcp_scopes = NULL");
    await s.owner("DELETE FROM instance_settings WHERE key = 'mcp.org_default'");
  });

  it("stops an organization's tokens when its switch goes off, and leaves the others'", async () => {
    expect((await tags(apiAgent)).status).toBe(200);
    await s.owner("UPDATE organizations SET mcp_enabled = false WHERE id = $1", [orgId]);
    const off = await tags(apiAgent);
    expect(off.status).toBe(403);
    expect(await off.json()).toEqual({ error: { code: "mcp_disabled" } });
    const mcp = await tools(ownerAgent);
    expect(mcp.status).toBe(403);
    expect(await mcp.json()).toEqual({ error: { code: "mcp_disabled" } });
    expect((await tags(otherAgent)).status).toBe(200);
    expect((await v1("/v1/instance/mcp", { cookie: owner })).body).toMatchObject({
      enabled: true,
      organization: { enabled: false },
    });
    // other@ belongs to both: consent offers only mcp-b, and refuses mcp-a.
    const r = await authorize(s, otherOwner, { name: "Offered", exchange: false });
    expect(r.html).toContain(otherOrgId);
    expect(r.html).not.toContain(`value="${orgId}"`);
    await expect(
      authorize(s, otherOwner, { name: "Refused", organization: orgId }),
    ).rejects.toThrow(/consent: 400/);
    await s.owner("UPDATE organizations SET mcp_enabled = NULL WHERE id = $1", [orgId]);
    expect((await tags(apiAgent)).status).toBe(200);
  });
});
