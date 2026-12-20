/**
 * Preview links and the draft endpoint: a signed token that opens the
 * draft site of one event without an account, on the event's canonical host, until it expires.
 */
import { createKeyring, previewToken } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testServer } from "../helpers.ts";

const BASE = "sites.odeon.test";
const SECRET = "preview-links-test-secret-0123456789abcdef";
const SITE_URL = "http://localhost:3001/";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let plain: Server;
let owner: pg.Pool;
let cookie = "";
let orgId = "";
let eventId = "";
let pageId = "";
const roles: Record<string, string> = {};

const resolver = {
  cname: async () => [],
  a: async () => [],
  aaaa: async () => [],
  txt: async () => [],
};

async function call(
  server: Server,
  method: string,
  path: string,
  body?: unknown,
  as: string | undefined = cookie,
) {
  const res = await server.request(path, { method, cookie: as, json: body });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}
async function ok(server: Server, method: string, path: string, body?: unknown, as = cookie) {
  const r = await call(server, method, path, body, as);
  expect(r.status, `${method} ${path} ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}
const links = (event = eventId) => `/v1/site/preview-links?event=${event}`;
const draft = (server: Server, query: string) =>
  call(server, "GET", `/v1/site/draft?${query}`, undefined, "");

async function siteOf(server: Server, as: string, slug: string) {
  const event = (
    await ok(
      server,
      "POST",
      "/v1/events",
      {
        name: { en: "Fest" },
        slug,
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      },
      as,
    )
  ).id as string;
  const page = (
    await ok(
      server,
      "POST",
      `/v1/pages?event=${event}`,
      {
        slug: { en: "home", fr: "accueil" },
        title: { en: "Home", fr: "Accueil" },
        blocks: [
          { id: "t", type: "richText@1", props: { body: { en: "Draft text", fr: "Brouillon" } } },
        ],
      },
      as,
    )
  ).id as string;
  await ok(
    server,
    "PATCH",
    `/v1/site?event=${event}`,
    { title: { en: "Preview Fest" }, homePageId: page },
    as,
  );
  return { event, page };
}

beforeAll(async () => {
  s = await testServer(undefined, {
    config: { authSecret: SECRET },
    site: {
      baseDomain: BASE,
      apiHost: "api.odeon.test",
      ipv4: [],
      ipv6: [],
      keys: createKeyring("k".repeat(32)),
      resolver,
    },
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@preview.test");
  orgId = await s.createOrg(cookie, "preview-org");
  ({ event: eventId, page: pageId } = await siteOf(s, cookie, "fest"));
  for (const role of ["editor", "viewer", "translator"]) {
    roles[role] = await s.memberWithRole(`${role}@preview.test`, orgId, role);
  }
  plain = await testServer(undefined, { config: { site: { url: SITE_URL } } });
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
  await plain?.close();
});

describe("POST /v1/site/preview-links", () => {
  it("needs site:write and is audited without the token", async () => {
    for (const role of ["viewer", "translator"]) {
      const r = await call(s, "POST", links(), {}, roles[role]);
      expect(r.status, role).toBe(403);
      expect(r.body.error).toEqual({ code: "forbidden", permission: "site:write" });
    }
    expect((await call(s, "POST", links(), {}, "")).status).toBe(401);
    const link = await ok(s, "POST", links(), {}, roles.editor);
    const audit = await owner.query(
      `SELECT entity_type, summary FROM audit_log WHERE action = 'site.preview_link'
       ORDER BY created_at DESC LIMIT 1`,
    );
    expect(audit.rows[0]).toEqual({
      entity_type: "site",
      summary: { eventId, expiresAt: link.expiresAt },
    });
    expect(JSON.stringify(audit.rows)).not.toContain(link.token.split(".")[2]);
  });
});

describe("GET /v1/site/draft", () => {
  it("returns the snapshot site.preview compiles, without a session, never cached", async () => {
    const { token } = await ok(s, "POST", links(), {});
    const res = await draft(s, `token=${token}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const preview = await ok(s, "GET", `/v1/site/preview?event=${eventId}`);
    expect(res.body).toEqual(preview);
    // The draft: a page that was never published, marked as such.
    expect(res.body.pages).toMatchObject([
      {
        id: pageId,
        slug: "home",
        draft: true,
        blocks: [{ id: "t", props: { body: "Draft text" } }],
      },
    ]);
    const fr = await draft(s, `token=${token}&locale=fr`);
    expect(fr.body.locale).toBe("fr");
    expect(fr.body.pages[0]).toMatchObject({ slug: "accueil", title: "Accueil" });
    expect(fr.body).toEqual(await ok(s, "GET", `/v1/site/preview?event=${eventId}&locale=fr`));
    expect((await draft(s, `token=${token}&locale=not_a_locale`)).body.error.code).toBe(
      "invalid_locale",
    );
  });

  it("answers 401 for a token it did not sign and 410 for an expired one", async () => {
    const { token } = await ok(s, "POST", links(), {});
    const [event, expiry, signature] = token.split(".") as [string, string, string];
    const other = "00000000-0000-4000-8000-00000000dead";
    for (const bad of [
      "",
      "nope",
      `${event}.${expiry}`,
      `${event}.${Number(expiry) + 1}.${signature}`,
      `${other}.${expiry}.${signature}`,
      `${event}.${expiry}.${signature.slice(0, -2)}AA`,
      `${event}.${expiry}.${signature}.x`,
      previewToken("another-secret-another-secret-0123456789", event, Number(expiry)),
    ]) {
      const res = await draft(s, `token=${encodeURIComponent(bad)}`);
      expect(res.status, bad).toBe(401);
      expect(res.body).toEqual({ error: { code: "preview_token_invalid" } });
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    expect((await draft(s, "")).status).toBe(400);
    const past = previewToken(SECRET, eventId, Math.floor(Date.now() / 1000) - 1);
    const expired = await draft(s, `token=${past}`);
    expect(expired.status).toBe(410);
    expect(expired.body).toEqual({ error: { code: "preview_token_expired" } });
  });
});
