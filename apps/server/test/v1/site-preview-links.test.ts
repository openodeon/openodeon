/**
 * Preview links and the draft endpoint: a signed token that opens the
 * draft site of one event without an account, on the event's canonical host, until it expires.
 */
import { createKeyring, previewToken, readPreviewToken } from "@openodeon/core";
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
  it("returns a link on the platform hostname, good for 24 hours by default", async () => {
    const before = Math.floor(Date.now() / 1000);
    const link = await ok(s, "POST", links(), {});
    const { eventId: named, expiresAt } = readPreviewToken(SECRET, link.token);
    expect(named).toBe(eventId);
    expect(expiresAt - before).toBeGreaterThanOrEqual(86_400);
    expect(expiresAt - before).toBeLessThan(86_400 + 60);
    expect(link).toEqual({
      url: `https://fest.${BASE}/_/preview/${link.token}/`,
      token: link.token,
      expiresAt: new Date(expiresAt * 1000).toISOString(),
    });
    expect(link.token).toMatch(new RegExp(`^${eventId}\\.[0-9]+\\.[A-Za-z0-9_-]{43}$`));
  });

  it("takes expiresIn in seconds, up to 7 days", async () => {
    const hour = await ok(s, "POST", links(), { expiresIn: 3600 });
    const left = readPreviewToken(SECRET, hour.token).expiresAt - Date.now() / 1000;
    expect(left).toBeGreaterThan(3500);
    expect(left).toBeLessThanOrEqual(3600);
    await ok(s, "POST", links(), { expiresIn: 604_800 });
    for (const expiresIn of [604_801, 59, 0, -1, 1.5, "1h"]) {
      const r = await call(s, "POST", links(), { expiresIn });
      expect(r.status, String(expiresIn)).toBe(400);
      expect(r.body.error).toMatchObject({ code: "invalid_body", field: "expiresIn" });
    }
  });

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

  it("uses the primary custom name while it is not in error", async () => {
    await owner.query(
      `INSERT INTO site_domains (org_id, event_id, kind, hostname, is_primary, status, verified_at)
       VALUES ($1, $2, 'custom', 'www.preview-fest.example', true, 'verified', now())`,
      [orgId, eventId],
    );
    expect((await ok(s, "POST", links(), {})).url).toMatch(
      /^https:\/\/www\.preview-fest\.example\/_\/preview\//,
    );
    await owner.query("UPDATE site_domains SET status = 'error' WHERE kind = 'custom'");
    expect((await ok(s, "POST", links(), {})).url).toMatch(
      new RegExp(`^https://fest\\.${BASE.replaceAll(".", "\\.")}/_/preview/`),
    );
    await owner.query("DELETE FROM site_domains WHERE kind = 'custom'");
  });

  it("knows its event and its site", async () => {
    const unknown = await call(s, "POST", links("00000000-0000-4000-8000-00000000dead"), {});
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("event_not_found");
    const bare = (
      await ok(s, "POST", "/v1/events", {
        name: { en: "Fest" },
        slug: "bare",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      })
    ).id;
    const none = await call(s, "POST", links(bare), {});
    expect(none.status).toBe(404);
    expect(none.body.error.code).toBe("site_not_found");
  });

  it("falls back to ODEON_SITE_URL without a base domain, and says when there is none", async () => {
    const as = await plain.signIn("owner@plain.test");
    await plain.createOrg(as, "plain-org");
    const { event } = await siteOf(plain, as, "plain-fest");
    const link = await ok(plain, "POST", links(event), {}, as);
    expect(link.url).toBe(`http://localhost:3001/_/preview/${link.token}/`);
    // Its token opens the draft on that server.
    const opened = await draft(plain, `token=${link.token}`);
    expect(opened.status).toBe(200);
    expect(opened.body.site.title).toBe("Preview Fest");
    // Another install's secret signs nothing here.
    expect((await draft(s, `token=${link.token}`)).status).toBe(401);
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

  it("a deleted event's link opens nothing", async () => {
    const { event } = await siteOf(s, cookie, "gone");
    const { token } = await ok(s, "POST", links(event), {});
    expect((await draft(s, `token=${token}`)).status).toBe(200);
    await ok(s, "DELETE", `/v1/events/${event}`);
    const res = await draft(s, `token=${token}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("event_not_found");
  });
});

describe("the app snapshot's website address", () => {
  const appEvent = async (server: Server, slug: string, locale: string) => {
    const pointer = await call(
      server,
      "GET",
      `/v1/snapshots/current?slug=${slug}&locale=${locale}&surface=app`,
      undefined,
      "",
    );
    expect(pointer.status, JSON.stringify(pointer.body)).toBe(200);
    const snap = await call(server, "GET", `/v1/snapshots/${pointer.body.name}`, undefined, "");
    return snap.body.event as {
      siteUrl?: string;
      pageUrls?: Record<string, string>;
      formsUrl?: string;
      ticketsUrl?: string;
      ticketsCurrency?: string;
    };
  };

  it("names the live site's home and pages in the snapshot's locale, on the canonical host", async () => {
    const { event, page: home } = await siteOf(s, cookie, "addressed");
    const about = (
      await ok(s, "POST", `/v1/pages?event=${event}`, {
        slug: { en: "about", fr: "a-propos" },
        title: { en: "About", fr: "À propos" },
      })
    ).id as string;
    // Nothing is published: no address of the site. The forms' pages are served all the same.
    expect(await appEvent(s, "addressed", "fr")).not.toHaveProperty("siteUrl");
    const platform = `https://addressed.${BASE}`;
    expect((await appEvent(s, "addressed", "en")).formsUrl).toBe(`${platform}/form`);
    expect((await appEvent(s, "addressed", "fr")).formsUrl).toBe(`${platform}/fr/form`);
    expect((await appEvent(s, "addressed", "fr-CA")).formsUrl).toBe(`${platform}/fr/form`);
    // It is the address staff share, less the form's key.
    const form = await ok(s, "POST", `/v1/forms?event=${event}`, {
      key: "contact",
      name: "Contact",
      fields: [],
      status: "published",
    });
    expect((await ok(s, "GET", `/v1/forms/${form.id}/link`)).url).toBe(`${platform}/form/contact`);
    for (const p of [home, about]) await ok(s, "POST", `/v1/pages/${p}/publish`);
    await ok(s, "POST", `/v1/site/publish?event=${event}`, {});

    const host = `https://addressed.${BASE}`;
    expect(await appEvent(s, "addressed", "en")).toMatchObject({
      siteUrl: `${host}/`,
      pageUrls: { [home]: `${host}/`, [about]: `${host}/about` },
    });
    expect(await appEvent(s, "addressed", "fr")).toMatchObject({
      siteUrl: `${host}/fr/`,
      pageUrls: { [home]: `${host}/fr/`, [about]: `${host}/fr/a-propos` },
    });
    // A locale the site does not serve uses the first one of its chain that it does.
    expect((await appEvent(s, "addressed", "fr-CA")).siteUrl).toBe(`${host}/fr/`);

    // A primary custom name becomes the address; unpublishing removes it.
    await owner.query(
      `INSERT INTO site_domains (org_id, event_id, kind, hostname, is_primary, status, verified_at)
       VALUES ($1, $2, 'custom', 'www.addressed.example', true, 'verified', now())`,
      [orgId, event],
    );
    expect((await appEvent(s, "addressed", "en")).pageUrls).toEqual({
      [home]: "https://www.addressed.example/",
      [about]: "https://www.addressed.example/about",
    });
    // The forms' pages move with the canonical host, at once: the pointer names another snapshot.
    expect((await appEvent(s, "addressed", "en")).formsUrl).toBe(
      "https://www.addressed.example/form",
    );
    expect((await appEvent(s, "addressed", "fr")).formsUrl).toBe(
      "https://www.addressed.example/fr/form",
    );
    expect((await ok(s, "GET", `/v1/forms/${form.id}/link`)).url).toBe(
      "https://www.addressed.example/form/contact",
    );
    await ok(s, "POST", `/v1/site/unpublish?event=${event}`, {});
    expect(await appEvent(s, "addressed", "en")).not.toHaveProperty("pageUrls");
    expect((await appEvent(s, "addressed", "en")).formsUrl).toBe(
      "https://www.addressed.example/form",
    );
    // A primary name in `error` is not the address any more: the platform hostname is again.
    await owner.query(
      "UPDATE site_domains SET status = 'error' WHERE hostname = 'www.addressed.example'",
    );
    expect((await appEvent(s, "addressed", "fr")).formsUrl).toBe(`${platform}/fr/form`);
  });

  it("names the checkout while the event sells tickets, as the forms' pages", async () => {
    const { event } = await siteOf(s, cookie, "selling");
    const edition = (
      await ok(s, "POST", `/v1/editions?event=${event}`, {
        name: { en: "2099" },
        timeZone: "UTC",
        startsOn: "2099-07-08",
        endsOn: "2099-07-14",
      })
    ).id as string;
    // No ticket settings: nothing on sale, no address.
    expect(await appEvent(s, "selling", "en")).not.toHaveProperty("ticketsUrl");
    await owner.query(
      `INSERT INTO ticket_settings (org_id, event_id, edition_id, currency, sales_open,
          schema_version)
        VALUES ($1, $2, $3, 'EUR', false, 1)`,
      [orgId, event, edition],
    );
    expect(await appEvent(s, "selling", "en")).not.toHaveProperty("ticketsUrl");
    // Sales open: the pointer moves to a snapshot that names the checkout in its locale.
    await owner.query("UPDATE ticket_settings SET sales_open = true WHERE edition_id = $1", [
      edition,
    ]);
    const platform = `https://selling.${BASE}`;
    expect(await appEvent(s, "selling", "en")).toMatchObject({
      ticketsUrl: `${platform}/tickets`,
      ticketsCurrency: "EUR",
    });
    expect((await appEvent(s, "selling", "fr")).ticketsUrl).toBe(`${platform}/fr/tickets`);
    // The event without the product sells nothing.
    await owner.query(
      `INSERT INTO event_products (org_id, event_id, product, enabled)
        VALUES ($1, $2, 'tickets', false)`,
      [orgId, event],
    );
    expect(await appEvent(s, "selling", "en")).not.toHaveProperty("ticketsUrl");
    expect(await appEvent(s, "selling", "en")).not.toHaveProperty("ticketsCurrency");
  });

  it("uses ODEON_SITE_URL for an event without a hostname", async () => {
    const as = await plain.signIn("owner@plain-app.test");
    await plain.createOrg(as, "plain-app-org");
    const { event, page } = await siteOf(plain, as, "plain-app");
    await ok(plain, "POST", `/v1/pages/${page}/publish`, undefined, as);
    await ok(plain, "POST", `/v1/site/publish?event=${event}`, {}, as);
    expect(await appEvent(plain, "plain-app", "fr")).toMatchObject({
      siteUrl: "http://localhost:3001/fr/",
      pageUrls: { [page]: "http://localhost:3001/fr/" },
      formsUrl: `http://localhost:3001/form/${event}/fr`,
    });
    expect((await appEvent(plain, "plain-app", "en")).formsUrl).toBe(
      `http://localhost:3001/form/${event}`,
    ); // And the checkout, while the event sells tickets.
    const edition = (
      await ok(
        plain,
        "POST",
        `/v1/editions?event=${event}`,
        { name: { en: "2099" }, timeZone: "UTC", startsOn: "2099-07-08", endsOn: "2099-07-14" },
        as,
      )
    ).id as string;
    const plainOwner = new pg.Pool({ connectionString: plain.ownerUrl });
    try {
      await plainOwner.query(
        `INSERT INTO ticket_settings (org_id, event_id, edition_id, currency, sales_open,
            schema_version)
          SELECT org_id, id, $2, 'EUR', true, 1 FROM events WHERE id = $1`,
        [event, edition],
      );
    } finally {
      await plainOwner.end();
    }
    expect((await appEvent(plain, "plain-app", "fr")).ticketsUrl).toBe(
      `http://localhost:3001/tickets/${event}/fr`,
    );
  });

  it("gives no address for forms when the install knows none for websites", async () => {
    const bare = await testServer();
    try {
      const as = await bare.signIn("owner@bare-app.test");
      await bare.createOrg(as, "bare-app-org");
      await siteOf(bare, as, "bare-app");
      expect(await appEvent(bare, "bare-app", "en")).not.toHaveProperty("formsUrl");
    } finally {
      await bare.close();
    }
  });
});
