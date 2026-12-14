/**
 * MCP end to end, with the official MCP client over HTTP against a real server: the
 * switch, discovery, dynamic registration, authorization with PKCE through the consent page, token
 * exchange and refresh, tools per role, scope and instance allow-list, content,
 * import, media and translation tools, confirmation tokens and their failures, the audit log,
 * tenant isolation, a removed member, and bearer tokens on /v1.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSecretBox } from "@openodeon/core";
import { startWorker } from "../../src/jobs/index.ts";
import { CLIENT_SECRET_CONTEXT } from "../../src/mcp/oauth.ts";
import { toolList } from "../../src/mcp/tools.ts";
import rootPackage from "../../../../package.json" with { type: "json" };
import * as img from "../media/images.ts";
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

let web: Server;
let webPort: number;
const webFiles = new Map<string, { type: string; body: Uint8Array }>();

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
  web = createServer((req, res) => {
    const f = webFiles.get(new URL(req.url!, "http://x").pathname);
    if (!f) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": f.type }).end(f.body);
  });
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  webPort = (web.address() as AddressInfo).port;
  webFiles.set("/poster.jpg", { type: "image/jpeg", body: await img.jpeg(320, 200) });

  s = await startMcpServer({
    // The test web server stands for a public host: the SSRF guard's test hook, as media's tests.
    fetch: {
      resolve: async (host) => (host === "images.test" ? ["127.0.0.1"] : ["10.0.0.1"]),
      addressAllowed: (ip) => ip === "127.0.0.1",
      portAllowed: () => true,
    },
  });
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
  web?.close();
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

  it("publishes discovery documents and challenges a call without a token", async () => {
    const prm = (await (
      await fetch(`${s.base}/.well-known/oauth-protected-resource/mcp`)
    ).json()) as any;
    expect(prm).toMatchObject({
      resource: `${s.base}/mcp`,
      authorization_servers: [`${s.base}/api/auth`],
    });
    expect(prm.scopes_supported).toContain("content:write");
    expect(prm.scopes_supported).not.toContain("members:manage");
    const as = (await (
      await fetch(`${s.base}/.well-known/oauth-authorization-server/api/auth`)
    ).json()) as any;
    expect(as).toMatchObject({
      issuer: `${s.base}/api/auth`,
      registration_endpoint: `${s.base}/api/auth/oauth2/register`,
      code_challenge_methods_supported: ["S256"],
    });
    const res = await fetch(`${s.base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(
      `resource_metadata="${s.base}/.well-known/oauth-protected-resource/mcp"`,
    );
  });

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

  it("shows where the answer goes, marked when it is not this computer", async () => {
    const local = await authorize(s, owner, { name: "Local", exchange: false });
    expect(local.html).toContain(
      "Your answer goes to an application on this computer (http://127.0.0.1:9).",
    );
    expect(local.html).not.toContain('class="remote"');
    const remote = await authorize(s, owner, {
      name: "Claude test",
      redirect: "https://agent.example/cb?next=<b>",
      exchange: false,
    });
    expect(remote.html).toContain(
      '<p class="remote" role="note"><strong>Your answer goes to https://agent.example, which is not on this computer.',
    );
    expect(remote.html).not.toContain("<b>");
    expect(remote.callback.get("code")).toBeTruthy();
    // A query that Better Auth did not sign shows nothing to allow.
    const forged = await fetch(
      `${s.base}/oauth/consent?client_id=${remote.provider.info!.client_id}&redirect_uri=https://evil.example/cb`,
      { headers: { cookie: owner } },
    );
    expect(forged.status).toBe(400);
    expect(await forged.text()).not.toContain("evil.example");
  });

  it("names every scope it is about to grant, the ticketing ones too", async () => {
    const r = await authorize(s, owner, {
      name: "Door",
      scope: "push:write tickets:write orders:read checkin:scan",
      exchange: false,
    });
    for (const label of [
      "Draft push notifications, without sending them",
      "Change ticket types, prices, stock and payment accounts",
      "Read orders and buyers&#39; details",
      "Check tickets in at the door",
    ])
      expect(r.html).toContain(`<li>${label}</li>`);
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

  it("seals a client's secret with the secrets key, not the auth secret", async () => {
    const reg = await fetch(`${s.base}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Confidential",
        redirect_uris: ["http://127.0.0.1:9/cb"],
        token_endpoint_auth_method: "client_secret_post",
      }),
    });
    expect(reg.status, await reg.clone().text()).toBe(201);
    const client = (await reg.json()) as { client_id: string; client_secret: string };
    expect(client.client_secret).toBeTruthy();
    const { rows } = await s.owner<{ client_secret: string }>(
      "SELECT client_secret FROM oauth_clients WHERE client_id = $1",
      [client.client_id],
    );
    const stored = rows[0]!.client_secret;
    expect(stored).toMatch(/^v1\./);
    expect(createSecretBox(s.secrets).open(stored, CLIENT_SECRET_CONTEXT)).toBe(
      client.client_secret,
    );
    // The secret authenticates the client: a wrong one is refused before the grant is looked at.
    const token = (secret: string) =>
      fetch(`${s.base}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: "not-a-code",
          redirect_uri: "http://127.0.0.1:9/cb",
          code_verifier: "v".repeat(50),
          client_id: client.client_id,
          client_secret: secret,
        }),
      });
    const error = async (r: Response) => ((await r.json()) as { error: string }).error;
    expect(await error(await token("x".repeat(32)))).toBe("invalid_client");
    expect(await error(await token(client.client_secret))).toBe("invalid_grant");
  });

  it("denying consent returns access_denied to the client", async () => {
    const r = await authorize(s, owner, { name: "Denied", accept: false });
    expect(r.callback.get("error")).toBe("access_denied");
    expect(r.provider.saved).toBeUndefined();
  });

  it("refreshes the access token", async () => {
    const r = await authorize(s, editor, { name: "Refresher" });
    const res = await fetch(`${s.base}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: r.provider.saved!.refresh_token!,
        client_id: r.provider.info!.client_id,
      }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const fresh = (await res.json()) as { access_token: string; refresh_token: string };
    expect(fresh.access_token).not.toBe(r.provider.saved!.access_token);
    r.provider.saved = { ...r.provider.saved!, ...fresh };
    const c = await connect(s, r.provider);
    expect(await toolNames(c)).toContain("sessions_create");
    await c.close();
  });

  it("serves the sign-in page in the browser's language", async () => {
    const res = await fetch(`${s.base}/oauth/sign-in?client_id=x`, {
      headers: { "accept-language": "fr-FR,fr;q=0.9" },
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('lang="fr"');
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    // A browser sends the page's form with its Origin only under a policy that keeps one.
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
  });
});

describe("tools", () => {
  it("lists the generated tools", async () => {
    const names = await toolNames(client);
    expect(names).toEqual(toolList().tools.map((t) => t.name));
    const create = (await client.listTools()).tools.find((t) => t.name === "sessions_create")!;
    expect(create.inputSchema).toMatchObject({ type: "object" });
    expect(create.description).toContain('{"en": ');
  });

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

  it("previews an import and applies it after confirmation", async () => {
    const created = await call(client, "imports_create", {
      event: eventId,
      editionId,
      target: "places",
      content: "Name,Kind\nTent,stage\nBar,poi\n",
    });
    expect(created.ok, JSON.stringify(created.body)).toBe(true);
    const id = created.body.id;
    const mapping = await call(client, "imports_update_mapping", {
      id,
      mapping: {
        version: 1,
        target: "places",
        status: "draft",
        fields: { name: { column: "Name" }, kind: { column: "Kind" } },
      },
    });
    expect(mapping.ok, JSON.stringify(mapping.body)).toBe(true);
    const preview = await call(client, "imports_preview", { id });
    expect(preview.ok, JSON.stringify(preview.body)).toBe(true);
    expect(preview.body.preview.totals).toMatchObject({ create: 2 });
    const ask = await call(client, "imports_apply", { id });
    expect(ask.body).toMatchObject({ status: "confirmation_required" });
    expect(ask.body.preview.import.totals).toMatchObject({ create: 2 });
    const applied = await call(client, "imports_apply", {
      id,
      confirmationToken: ask.body.confirmationToken,
    });
    expect(applied.ok, JSON.stringify(applied.body)).toBe(true);
    expect(applied.body).toMatchObject({ status: "applied", result: { status: "applying" } });
    // What the import did, row by row, once its job ran.
    expect(await toolNames(client)).toContain("imports_list_items");
    const worker = await startWorker({
      connectionString: s.appUrl,
      pool: s.pool,
      jobs: s.jobs,
      log: s.log,
      concurrency: 1,
      pollInterval: 100,
    });
    try {
      for (let i = 0; ; i++) {
        const got = await call(client, "imports_get", { id });
        if (got.body.status === "applied") break;
        if (i > 300) throw new Error(`import not applied: ${JSON.stringify(got.body)}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    } finally {
      await worker.stop();
    }
    const items = await call(client, "imports_list_items", { id, kind: "row" });
    expect(items.ok, JSON.stringify(items.body)).toBe(true);
    expect(items.body).toMatchObject({ nextCursor: null });
    expect(
      items.body.items.map((i: Record<string, unknown>) => [i.row, i.outcome, i.resource, i.label]),
    ).toEqual([
      [1, "created", "places", "Tent"],
      [2, "created", "places", "Bar"],
    ]);
    // An import that names an edition puts the places it writes in it.
    const entered = await call(client, "place_entries_list", { edition: editionId });
    const ids = items.body.items.map((i: { id: string }) => i.id);
    expect(
      entered.body.items
        .filter((e: { placeId: string }) => ids.includes(e.placeId))
        .map((e: { status: string }) => e.status),
    ).toEqual(["draft", "draft"]);
  });

  it("gets an upload link and sends a file to it", async () => {
    const link = await call(client, "media_create_upload_link", {});
    expect(link.ok, JSON.stringify(link.body)).toBe(true);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>`;
    // The link is on the server's public address; the test reaches it on its own.
    const url = new URL(link.body.url);
    const res = await fetch(`${s.base}${url.pathname}${url.search}`, { method: "PUT", body: svg });
    expect(res.status, await res.clone().text()).toBe(201);
    const m = (await res.json()) as { id: string; contentType: string };
    expect(m.contentType).toBe("image/svg+xml");
    const named = await call(client, "media_update", {
      id: m.id,
      changes: { alt: { en: "Mark" } },
    });
    expect(named.body).toMatchObject({ id: m.id, alt: { en: "Mark" } });
  });

  it("uploads media from a URL, finds it unused and deletes it after confirmation", async () => {
    const m = await call(client, "media_import_url", {
      url: `http://images.test:${webPort}/poster.jpg`,
      alt: { en: "Poster" },
    });
    expect(m.ok, JSON.stringify(m.body)).toBe(true);
    expect(m.body).toMatchObject({ contentType: "image/jpeg", width: 320, height: 200 });
    const refused = await call(client, "media_import_url", { url: "http://internal.test/x.png" });
    expect(refused.body.error.code).toBe("url_not_allowed");
    const unused = await call(client, "media_list_unused", {});
    expect(unused.body.items.map((i: { id: string }) => i.id)).toContain(m.body.id);
    const ask = await call(client, "media_delete_unused", { ids: [m.body.id] });
    expect(ask.body.preview.items[0]).toMatchObject({ id: m.body.id, label: "Poster" });
    const done = await call(client, "media_delete_unused", {
      ids: [m.body.id],
      confirmationToken: ask.body.confirmationToken,
    });
    expect(done.body).toMatchObject({ status: "applied", result: { deleted: [m.body.id] } });
  });

  it("finds where media is used, also in the preview of its delete", async () => {
    const m = await call(client, "media_import_url", {
      url: `http://images.test:${webPort}/poster.jpg`,
    });
    expect(m.ok, JSON.stringify(m.body)).toBe(true);
    const p = await call(client, "participants_create", {
      event: eventId,
      kind: "person",
      name: { en: "Poster person" },
      imageId: m.body.id,
      bio: { fr: `Voir media:${m.body.id}` },
    });
    expect(p.ok, JSON.stringify(p.body)).toBe(true);
    const usage = await call(client, "media_list_usage", { id: m.body.id });
    expect(usage.ok, JSON.stringify(usage.body)).toBe(true);
    expect(usage.body).toEqual({
      items: [
        expect.objectContaining({ resource: "participants", id: p.body.id, field: "bio" }),
        expect.objectContaining({
          resource: "participants",
          id: p.body.id,
          label: "Poster person",
          kind: "field",
          field: "imageId",
          eventId,
          // A participant has no publication state of its own.
          draft: false,
        }),
      ],
      nextCursor: null,
    });
    expect(usage.body.items[0]).toMatchObject({ kind: "markdown", locales: ["fr"] });
    const ask = await call(client, "media_delete", { id: m.body.id });
    expect(ask.body).toMatchObject({ status: "confirmation_required" });
    expect(ask.body.preview.usedBy).toHaveLength(2);
    expect(ask.body.preview.usedByMore).toBe(false);
    const missing = await call(client, "media_list_usage", { id: crypto.randomUUID() });
    expect(missing.body).toEqual({ error: { code: "not_found" } });
  });

  it("fetches missing translations and writes them", async () => {
    const forT = await connect(
      s,
      (await authorize(s, translator, { name: "Translator" })).provider,
    );
    const units = await call(forT, "translations_list_units", {
      event: eventId,
      locale: "fr",
      state: "missing",
    });
    expect(units.ok, JSON.stringify(units.body)).toBe(true);
    const unit = units.body.items.find(
      (u: { id: string; source: string }) => u.source === "Main stage",
    );
    expect(unit).toBeTruthy();
    const written = await call(forT, "translations_update_units", {
      event: eventId,
      locale: "fr",
      units: [{ id: unit.id, target: "Grande scène", sourceHash: unit.sourceHash }],
    });
    expect(written.ok, JSON.stringify(written.body)).toBe(true);
    expect(written.body.results[0]).toMatchObject({ result: "written" });
    // A translator cannot change the source locale.
    const placeId = unit.id.split(":")[1];
    const src = await call(forT, "places_update", { id: placeId, changes: { kind: "room" } });
    expect(src.body.error).toMatchObject({ code: "forbidden" });
    await forT.close();
  });

  it("loads the resources and prompts", async () => {
    const res = await client.listResources();
    const uris = res.resources.map((r) => r.uri).sort();
    expect(uris).toEqual([
      "openodeon://blocks",
      "openodeon://collections",
      "openodeon://docs/content",
      "openodeon://schema/content",
    ]);
    for (const uri of uris) {
      const r = await client.readResource({ uri });
      const text = (r.contents[0] as { text: string }).text;
      expect(text.length).toBeGreaterThan(10);
      if (uri !== "openodeon://docs/content") JSON.parse(text);
    }
    // The block catalog carries what an agent needs to write a block: props schemas and fixtures.
    const blocks = JSON.parse(
      ((await client.readResource({ uri: "openodeon://blocks" })).contents[0] as { text: string })
        .text,
    ).blocks as { type: string; props: { properties: object }; fixtures: { block: object }[] }[];
    const image = blocks.find((b) => b.type === "image@1")!;
    expect(Object.keys(image.props.properties)).toEqual(
      expect.arrayContaining(["heading", "items"]),
    );
    expect(image.fixtures[0]!.block).toMatchObject({ type: "image@1" });
    const prompts = (await client.listPrompts()).prompts.map((p) => p.name).sort();
    expect(prompts).toEqual(["import_lineup", "translate_content"]);
    const p = await client.getPrompt({
      name: "translate_content",
      arguments: { eventId, locale: "es" },
    });
    expect((p.messages[0]!.content as { text: string }).text).toContain("translations_list_units");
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

  it("publishes many sessions at once after a preview of each, and refuses a changed one", async () => {
    const other = await call(client, "sessions_create", {
      editionId,
      label: { en: "Panel" },
    });
    const args = { action: "publish", items: [{ id: sessionId }, { id: other.body.id }] };
    const ask = await call(client, "sessions_publication", args);
    expect(ask.body).toMatchObject({
      status: "confirmation_required",
      preview: {
        action: "sessions_publication",
        resource: "sessions",
        changes: { status: { to: "published" } },
      },
    });
    expect(ask.body.preview.items.map((i: { label: string }) => i.label)).toEqual([
      "Keynote",
      "Panel",
    ]);
    const applied = await call(client, "sessions_publication", {
      ...args,
      confirmationToken: ask.body.confirmationToken,
    });
    expect(applied.ok, JSON.stringify(applied.body)).toBe(true);
    expect(applied.body.result.items.map((i: { status: string }) => i.status)).toEqual([
      "published",
      "published",
    ]);
    // Back to draft, with an item changed between the preview and the call: nothing applies.
    const back = { action: "unpublish", items: args.items };
    const again = await call(client, "sessions_publication", back);
    await call(client, "sessions_update", {
      id: other.body.id,
      changes: { label: { en: "Panel talk" } },
    });
    const stale = await call(client, "sessions_publication", {
      ...back,
      confirmationToken: again.body.confirmationToken,
    });
    expect(stale.ok).toBe(false);
    expect(JSON.stringify(stale.body)).toContain("confirmation_stale");
    // The sessions keep their state for the tests after this one.
    const undo = await call(client, "sessions_publication", back);
    await call(client, "sessions_publication", {
      ...back,
      confirmationToken: undo.body.confirmationToken,
    });
  });

  it("builds a page from blocks and publishes the site after confirmation", async () => {
    const catalog = await call(client, "blocks_list");
    expect(catalog.body.blocks.map((b: { type: string }) => b.type)).toContain("hero@1");
    const page = await call(client, "pages_create", {
      event: eventId,
      slug: { en: "home" },
      title: { en: "Home", fr: "Accueil" },
      status: "published",
    });
    expect(page.ok, JSON.stringify(page.body)).toBe(true);
    const added = await call(client, "page_blocks_create", {
      pageId: page.body.id,
      block: { type: "hero@1", props: { heading: { en: "Welcome" } } },
    });
    expect(added.ok, JSON.stringify(added.body)).toBe(true);
    const blockId = added.body.blocks[0].id;
    const edited = await call(client, "page_blocks_update", {
      pageId: page.body.id,
      blockId,
      ifMatch: added.body.updatedAt,
      changes: { props: { heading: { fr: "Bienvenue" } }, variant: "minimal" },
    });
    expect(edited.body.blocks[0]).toMatchObject({
      variant: "minimal",
      props: { heading: { en: "Welcome", fr: "Bienvenue" } },
    });
    const site = await call(client, "site_update", {
      event: eventId,
      changes: { title: { en: "MCP Fest" }, homePageId: page.body.id },
    });
    expect(site.ok, JSON.stringify(site.body)).toBe(true);
    const preview = await call(client, "site_preview", { event: eventId, locale: "fr" });
    expect(preview.body.pages[0].blocks[0].props).toEqual({ heading: "Bienvenue" });

    // The first call changes nothing and shows the diff with the version it would get.
    const ask = await call(client, "site_publish", { event: eventId, note: "Launch" });
    expect(ask.body).toMatchObject({
      status: "confirmation_required",
      preview: { action: "site_publish", version: 1, liveVersion: null },
    });
    expect(ask.body.preview.diff.pages.added).toEqual([{ id: page.body.id, title: "Home" }]);
    expect((await call(client, "site_get", { event: eventId })).body.liveVersion).toBeNull();

    // A draft save in between makes the token stale: what would go live is no longer the preview.
    const moved = await call(client, "page_blocks_update", {
      pageId: page.body.id,
      blockId,
      changes: { moments: ["before"] },
    });
    expect(moved.ok).toBe(true);
    const stale = await call(client, "site_publish", {
      event: eventId,
      note: "Launch",
      confirmationToken: ask.body.confirmationToken,
    });
    expect(stale.body).toEqual({ error: { code: "confirmation_stale" } });

    const again = await call(client, "site_publish", { event: eventId, note: "Launch" });
    const applied = await call(client, "site_publish", {
      event: eventId,
      note: "Launch",
      confirmationToken: again.body.confirmationToken,
    });
    expect(applied.body).toEqual({
      status: "applied",
      result: { status: "published", liveVersion: 1 },
    });
    const used = await call(client, "site_publish", {
      event: eventId,
      note: "Launch",
      confirmationToken: again.body.confirmationToken,
    });
    expect(used.body).toEqual({ error: { code: "confirmation_used" } });
    const versions = await call(client, "site_versions_list", { event: eventId });
    expect(versions.body.items).toMatchObject([{ version: 1, note: "Launch", live: true }]);

    // Rolling back shows the diff between the live version and the target.
    await call(client, "page_blocks_delete", { pageId: page.body.id, blockId });
    const second = await call(client, "site_publish", { event: eventId });
    await call(client, "site_publish", {
      event: eventId,
      confirmationToken: second.body.confirmationToken,
    });
    const back = await call(client, "site_rollback", { event: eventId, version: 1 });
    expect(back.body.preview).toMatchObject({
      action: "site_rollback",
      version: 1,
      liveVersion: 2,
    });
    expect(back.body.preview.diff.pages.changed[0].blocks.added).toEqual([blockId]);
    const rolled = await call(client, "site_rollback", {
      event: eventId,
      version: 1,
      confirmationToken: back.body.confirmationToken,
    });
    expect(rolled.body.result).toEqual({ status: "rolled_back", liveVersion: 1 });
    const off = await call(client, "site_unpublish", { event: eventId });
    expect(off.body.preview).toMatchObject({ liveVersion: 1, unpublishes: true });
    const gone = await call(client, "site_unpublish", {
      event: eventId,
      confirmationToken: off.body.confirmationToken,
    });
    expect(gone.body.result).toEqual({ status: "unpublished", liveVersion: null });

    const audit = await s.owner(
      `SELECT action, source, summary->>'tool' AS tool FROM audit_log
       WHERE action LIKE 'site.%' ORDER BY created_at`,
    );
    expect(audit.rows.map((r) => `${r.action} ${r.source} ${r.tool}`)).toEqual([
      "site.update mcp site_update",
      "site.publish mcp site_publish",
      "site.publish mcp site_publish",
      "site.rollback mcp site_rollback",
      "site.unpublish mcp site_unpublish",
    ]);
  });

  it("edits the app, publishes it and changes its controls after confirmation", async () => {
    const doc = await call(client, "app_get", { event: eventId });
    expect(doc.body).toMatchObject({ id: null, homeScreenId: "home" });
    const added = await call(client, "app_blocks_create", {
      event: eventId,
      screenId: "home",
      block: { type: "richText@1", props: { body: { en: "Hello" } } },
      position: 0,
    });
    expect(added.ok, JSON.stringify(added.body)).toBe(true);
    const ask = await call(client, "app_publish", { event: eventId });
    expect(ask.body).toMatchObject({
      status: "confirmation_required",
      preview: { action: "app_publish", version: 1, liveVersion: null },
    });
    const applied = await call(client, "app_publish", {
      event: eventId,
      confirmationToken: ask.body.confirmationToken,
    });
    expect(applied.body).toEqual({
      status: "applied",
      result: { status: "published", liveVersion: 1 },
    });
    const lever = await call(client, "app_controls_update", {
      event: eventId,
      changes: { killSwitches: ["block:video@1"] },
    });
    expect(lever.body.preview).toMatchObject({
      action: "app_controls_update",
      before: { killSwitches: [] },
      after: { killSwitches: ["block:video@1"] },
    });
    const pulled = await call(client, "app_controls_update", {
      event: eventId,
      changes: { killSwitches: ["block:video@1"] },
      confirmationToken: lever.body.confirmationToken,
    });
    expect(pulled.body.result).toMatchObject({ killSwitches: ["block:video@1"] });
    const audit = await s.owner(
      `SELECT action, summary->>'tool' AS tool FROM audit_log
       WHERE action LIKE 'app.%' ORDER BY created_at`,
    );
    expect(audit.rows.map((r) => `${r.action} ${r.tool}`)).toEqual([
      "app.update app_blocks_create",
      "app.publish app_publish",
      "app.controls app_controls_update",
    ]);
  });

  it("translates the app's texts in batches, as any other units", async () => {
    const forT = await connect(
      s,
      (await authorize(s, translator, { name: "Translator" })).provider,
    );
    // A translator sees the app tools that take translations, not the ones that publish.
    const names = await toolNames(forT);
    expect(names).toEqual(expect.arrayContaining(["app_update", "app_blocks_update"]));
    expect(names).not.toContain("app_publish");
    const units = await call(forT, "translations_list_units", {
      event: eventId,
      locale: "fr",
      entityType: "app",
      state: "missing",
    });
    expect(units.ok, JSON.stringify(units.body)).toBe(true);
    const hello = units.body.items.find((u: { source: string }) => u.source === "Hello");
    expect(hello).toMatchObject({
      entityType: "app",
      field: expect.stringMatching(/^screens:home:blocks:/),
    });
    const written = await call(forT, "translations_update_units", {
      event: eventId,
      locale: "fr",
      units: [{ id: hello.id, target: "Bonjour", sourceHash: hello.sourceHash }],
    });
    expect(written.body.results[0]).toMatchObject({ result: "written" });
    const doc = await call(forT, "app_get", { event: eventId });
    expect(doc.body.screens[0].blocks[0].props.body).toEqual({ en: "Hello", fr: "Bonjour" });
    const state = await s.owner(
      `SELECT origin FROM translation_state WHERE entity_type = 'app' AND field = $1
         AND locale = 'fr'`,
      [hello.field],
    );
    expect(state.rows).toEqual([{ origin: "mcp" }]);
    await forT.close();
  });

  it("site tools follow site:write and site:publish, not the content scopes", async () => {
    const names = await toolNames(client);
    expect(names).toEqual(
      expect.arrayContaining(["site_get", "site_update", "site_diff", "page_blocks_move"]),
    );
    const content = (
      await authorize(s, owner, {
        name: "Bios",
        scope: "content:read content:write content:publish",
      })
    ).provider;
    const c = await connect(s, content);
    const allowed = await toolNames(c);
    expect(allowed).toEqual(expect.arrayContaining(["site_get", "site_diff", "pages_list"]));
    for (const name of [
      "site_update",
      "site_publish",
      "page_blocks_create",
      "pages_create",
      "pages_publish",
    ]) {
      expect(allowed, name).not.toContain(name);
    }
    await c.close();
    const writer = (await authorize(s, owner, { name: "Web", scope: "content:read site:write" }))
      .provider;
    const w = await connect(s, writer);
    const forWriter = await toolNames(w);
    expect(forWriter).toEqual(
      expect.arrayContaining(["pages_create", "pages_publish", "site_update"]),
    );
    expect(forWriter).not.toContain("site_publish");
    expect(forWriter).not.toContain("sessions_create");
    await w.close();
    const t = await connect(s, (await authorize(s, translator, { name: "T2" })).provider);
    expect(await toolNames(t)).toEqual(
      expect.arrayContaining(["site_update", "page_blocks_update", "pages_update"]),
    );
    expect(await toolNames(t)).not.toContain("page_blocks_create");
    await t.close();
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

  it("refuses an expired token", async () => {
    const ask = await publish();
    await s.owner(
      "UPDATE mcp_confirmations SET expires_at = now() - interval '1 second' WHERE used_at IS NULL",
    );
    const r = await publish({ confirmationToken: ask.body.confirmationToken });
    expect(r.body).toEqual({ error: { code: "confirmation_expired" } });
  });

  it("refuses a token when the item changed since the preview", async () => {
    const ask = await publish();
    await call(client, "sessions_update", {
      id: sessionId,
      changes: { label: { en: "Keynote (moved)" } },
    });
    const r = await publish({ confirmationToken: ask.body.confirmationToken });
    expect(r.body).toEqual({ error: { code: "confirmation_stale" } });
    expect((await call(client, "sessions_get", { id: sessionId })).body.status).toBe("draft");
  });
});

describe("audit", () => {
  it("records reads with the user, client, tool and arguments, and tags writes with the tool", async () => {
    const big = "x".repeat(70_000);
    await call(client, "glossary_match", { text: big, locale: "fr" });
    const user = await s.owner<{ id: string }>("SELECT id FROM users WHERE email = $1", [
      "owner@mcp.test",
    ]);
    const rows = (
      await s.owner(
        `SELECT actor_user_id, source, client_name, action, summary FROM audit_log
         WHERE org_id = $1 AND source = 'mcp' ORDER BY created_at`,
        [orgId],
      )
    ).rows;
    const read = rows.find((r) => r.action === "mcp.call" && r.summary.tool === "glossary_match");
    expect(read).toMatchObject({
      actor_user_id: user.rows[0]!.id,
      client_name: "Claude test",
      summary: { outcome: "ok", arguments: { locale: "fr", text: { bytes: 70_000 } } },
    });
    expect(JSON.stringify(read).length).toBeLessThan(2000);
    const write = rows.find((r) => r.action === "place.create");
    expect(write).toMatchObject({ client_name: "Claude test", summary: { tool: "places_create" } });
    // A write is not logged twice.
    expect(
      rows.filter((r) => r.action === "mcp.call" && r.summary.tool === "places_create"),
    ).toEqual([]);
    const preview = rows.find(
      (r) =>
        r.action === "mcp.call" &&
        r.summary.outcome === "confirmation_required" &&
        r.summary.tool === "sessions_publish",
    );
    expect(preview?.summary.arguments).toMatchObject({ id: expect.any(String) });
    const failed = rows.find(
      (r) => r.action === "mcp.call" && r.summary.outcome === "confirmation_used",
    );
    expect(failed).toBeTruthy();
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

  it("chooses the organization at consent, among the user's memberships only", async () => {
    // other@ joins mcp-a as a viewer; its active organization stays mcp-b.
    await s.owner(
      `INSERT INTO members (id, organization_id, user_id, role, created_at)
       SELECT 'm-other-a', $1, id, 'viewer', now() FROM users WHERE email = 'other@mcp.test'`,
      [orgId],
    );
    const r = await authorize(s, otherOwner, { name: "Chooser", organization: orgId });
    const c = await connect(s, r.provider);
    const names = await toolNames(c);
    expect(names).not.toContain("sessions_create"); // a viewer in mcp-a
    expect((await call(c, "events_list", {})).body.items.map((e: { id: string }) => e.id)).toEqual([
      eventId,
    ]);
    await c.close();
    await expect(
      authorize(s, viewer, { name: "Intruder", organization: otherOrgId }),
    ).rejects.toThrow(/consent: 400/);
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

  it("read job runs and usage with content:read only", async () => {
    const narrow = (
      await authorize(s, owner, { name: "Insights", resource: "v1", scope: "insights:read" })
    ).provider;
    const reader = (
      await authorize(s, owner, { name: "Reader", resource: "v1", scope: "content:read" })
    ).provider;
    const [run] = (
      await s.owner<{ id: string }>(
        `INSERT INTO job_runs (org_id, kind, key) VALUES ($1, 'test.scope', 'scope') RETURNING id`,
        [orgId],
      )
    ).rows;
    for (const path of ["/v1/job-runs", `/v1/job-runs/${run!.id}`, "/v1/usage"]) {
      const refused = await fetch(s.base + path, { headers: bearer(narrow) });
      expect(refused.status, path).toBe(403);
      expect(await refused.json()).toEqual({
        error: { code: "forbidden", permission: "content:read" },
      });
      const ok = await fetch(s.base + path, { headers: bearer(reader) });
      expect(ok.status, path).toBe(200);
    }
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

  it("follows the install's default for organizations, which the operator may turn off", async () => {
    await s.owner(
      `INSERT INTO instance_settings (key, value, updated_at) VALUES ('mcp.org_default', 'false', now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    );
    expect((await tags(apiAgent)).status).toBe(403);
    expect((await tags(otherAgent)).status).toBe(403);
    await s.owner("UPDATE organizations SET mcp_enabled = true WHERE id = $1", [orgId]);
    expect((await tags(apiAgent)).status).toBe(200);
    expect((await tags(otherAgent)).status).toBe(403);
    // A member of no organization with MCP on is told so at consent.
    const lonely = await s.signIn("lonely@mcp.test");
    await s.createOrg(lonely, "mcp-lonely");
    const page = await fetch(`${s.base}/oauth/consent?client_id=none`, {
      headers: { cookie: lonely },
    });
    expect(await page.text()).toContain("None of your organizations allows MCP and API clients");
  });

  it("narrows the install's scopes with its own list, never widens them", async () => {
    await s.owner("UPDATE organizations SET mcp_scopes = '{content:read}' WHERE id = $1", [orgId]);
    const me = (await (await fetch(`${s.base}/v1/me`, { headers: bearer(apiAgent) })).json()) as {
      scopes: string[];
    };
    expect(me.scopes.every((x) => x === "content:read")).toBe(true);
    const write = await fetch(`${s.base}/v1/tags?event=${eventId}`, {
      method: "POST",
      headers: { ...bearer(apiAgent), "content-type": "application/json" },
      body: JSON.stringify({ kind: "genre", name: { en: "folk" } }),
    });
    expect(write.status).toBe(403);
  });
});

describe("an event's products", () => {
  const set = (product: "site" | "app", enabled: boolean) =>
    s.owner(
      `INSERT INTO event_products (org_id, event_id, product, enabled) VALUES ($1, $2, $3, $4)
       ON CONFLICT (org_id, event_id, product) DO UPDATE SET enabled = EXCLUDED.enabled`,
      [orgId, eventId, product, enabled],
    );
  afterAll(() => s.owner("DELETE FROM event_products WHERE event_id = $1", [eventId]));

  it("refuse an agent's writes of a product that is off, and leave its reads", async () => {
    await set("site", false);
    await set("app", false);
    const disabled = (product: string) => ({ error: { code: "product_disabled", product } });
    const page = await call(client, "pages_create", {
      event: eventId,
      slug: { en: "frozen" },
      title: { en: "Frozen" },
    });
    expect(page).toEqual({ ok: false, body: disabled("site") });
    const site = await call(client, "site_update", {
      event: eventId,
      changes: { title: { en: "Frozen" } },
    });
    expect(site.body).toEqual(disabled("site"));
    const publish = await call(client, "site_publish", { event: eventId });
    expect(publish.body).toEqual(disabled("site"));
    const app = await call(client, "app_update", {
      event: eventId,
      changes: { name: { en: "Frozen" } },
    });
    expect(app.body).toEqual(disabled("app"));
    expect((await call(client, "site_get", { event: eventId })).ok).toBe(true);
    expect((await call(client, "app_get", { event: eventId })).ok).toBe(true);
    const got = await call(client, "events_get", { id: eventId });
    expect(got.body.products).toEqual({ site: false, app: false, tickets: true });
    // Content stays open.
    const band = await call(client, "participants_create", {
      event: eventId,
      kind: "group",
      name: { en: "Frozen" },
    });
    expect(band.ok, JSON.stringify(band.body)).toBe(true);
  });

  it("refuse an API client's writes on /v1 the same way", async () => {
    await set("site", false);
    const api = (await authorize(s, owner, { name: "API products", resource: "v1" })).provider;
    const res = await fetch(`${s.base}/v1/site?event=${eventId}`, {
      method: "PATCH",
      headers: { ...bearer(api), "content-type": "application/json" },
      body: JSON.stringify({ title: { en: "Frozen" } }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "product_disabled", product: "site" } });
    await set("site", true);
    const again = await fetch(`${s.base}/v1/site?event=${eventId}`, {
      method: "PATCH",
      headers: { ...bearer(api), "content-type": "application/json" },
      body: JSON.stringify({ title: { en: "Thawed" } }),
    });
    expect(again.status, await again.clone().text()).toBe(200);
  });
});

describe("turning MCP off", () => {
  let apiAgent: TestProvider;
  beforeAll(async () => {
    apiAgent = (await authorize(s, owner, { name: "API", resource: "v1" })).provider;
  });
  it("answers 404 again, and tokens stop working", async () => {
    await s.setMcp(false);
    const res = await fetch(`${s.base}/mcp`, {
      method: "POST",
      headers: { ...bearer(ownerAgent), "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(404);
    expect((await fetch(`${s.base}/.well-known/oauth-protected-resource`)).status).toBe(404);
    const token = await fetch(`${s.base}/api/auth/oauth2/token`, { method: "POST" });
    expect(token.status).toBe(404);
    const api = await fetch(`${s.base}/v1/tags`, { headers: bearer(apiAgent) });
    expect(api.status).toBe(401);
    expect((await v1("/v1/instance/mcp", { cookie: owner })).body.enabled).toBe(false);
  });
});
