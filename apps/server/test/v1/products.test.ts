/**
 * Products per event: how an event's `site` and `app` resolve (the operator's override, else the
 * install's default, else on), the operator API that lists and sets them and the install settings
 * that `GET /v1/instance` and `GET /v1/me` show, each gated write refused with `403
 * product_disabled` while what stays allowed works, and everything back once the product is on
 * again. Also the `events` limit at 0 and 1.
 */
import { createHash, randomBytes } from "node:crypto";
import type { OrganizationEventProducts } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localFiles, testServer } from "../helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let owner: pg.Pool;
let token: string;
let cookie: string;
let orgId: string;
let eventId: string;
let otherEventId: string;
let homeId: string;

type Body = Record<string, any>;

async function call(
  method: string,
  path: string,
  o: { body?: unknown; token?: string; cookie?: string; headers?: Record<string, string> } = {},
) {
  const res = await s.request(path, {
    method,
    headers: {
      ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
      ...o.headers,
    },
    ...(o.cookie ? { cookie: o.cookie } : {}),
    ...(o.body !== undefined ? { json: o.body } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as Body };
}
const op = (method: string, path: string, body?: unknown) => call(method, path, { token, body });
const as = (method: string, path: string, body?: unknown) => call(method, path, { cookie, body });
const ok = async (p: Promise<{ status: number; body: Body }>, status = 200) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};
const refused = async (p: Promise<{ status: number; body: Body }>, product: "site" | "app") => {
  const r = await p;
  expect([r.status, r.body?.error], JSON.stringify(r.body)).toEqual([
    403,
    { code: "product_disabled", product },
  ]);
};
const setProducts = (event: string, products: Record<string, boolean | null>) =>
  ok(op("PUT", `/v1/instance/organizations/${orgId}/events/${event}/products`, products));
const listed = async () =>
  (await ok(op("GET", `/v1/instance/organizations/${orgId}/events`))) as {
    items: OrganizationEventProducts[];
    nextCursor: null;
  };
const productsOf = async (event: string) => (await ok(as("GET", `/v1/events/${event}`))).products;
const setting = (key: string, value: unknown) =>
  owner.query(
    `INSERT INTO instance_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)],
  );

beforeAll(async () => {
  s = await testServer(localFiles());
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  token = `odeon_op_${randomBytes(32).toString("base64url")}`;
  await owner.query("INSERT INTO operator_tokens (name, token_hash) VALUES ('console', $1)", [
    createHash("sha256").update(token).digest("hex"),
  ]);
  cookie = await s.signIn("owner@products.test");
  orgId = await s.createOrg(cookie, "products");
  const event = (slug: string) =>
    ok(
      as("POST", "/v1/events", {
        name: { en: "Fest" },
        slug,
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      }),
      201,
    );
  eventId = (await event("fest")).id;
  otherEventId = (await event("other")).id;
  await ok(
    as("POST", `/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: "2099" },
      startsOn: "2099-07-09",
      endsOn: "2099-07-11",
    }),
    201,
  );
  // A live site and a live app, each at version 1, to freeze.
  homeId = (
    await ok(
      as("POST", `/v1/pages?event=${eventId}`, {
        slug: { en: "home" },
        title: { en: "Home" },
        status: "published",
      }),
      201,
    )
  ).id;
  await ok(as("PATCH", `/v1/site?event=${eventId}`, { title: { en: "Fest" }, homePageId: homeId }));
  await ok(as("POST", `/v1/site/publish?event=${eventId}`, {}));
  await ok(as("PATCH", `/v1/app?event=${eventId}`, { name: { en: "Fest" } }));
  await ok(as("POST", `/v1/app/publish?event=${eventId}`, {}));
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("resolving an event's products", () => {
  it("has all on when nothing is set, as a self-hosted install wants", async () => {
    expect(await productsOf(eventId)).toEqual({ site: true, app: true, tickets: true });
    const list = (await ok(as("GET", "/v1/events"))).items as Body[];
    expect(list.map((e) => e.products)).toEqual([
      { site: true, app: true, tickets: true },
      { site: true, app: true, tickets: true },
    ]);
    expect((await listed()).items).toEqual([
      {
        eventId,
        eventSlug: "fest",
        name: "Fest",
        products: {
          site: { enabled: true, source: "default" },
          app: { enabled: true, source: "default" },
          tickets: { enabled: true, source: "default" },
        },
      },
      {
        eventId: otherEventId,
        eventSlug: "other",
        name: "Fest",
        products: {
          site: { enabled: true, source: "default" },
          app: { enabled: true, source: "default" },
          tickets: { enabled: true, source: "default" },
        },
      },
    ]);
  });

  it("follows the install's default, and an event's override over it", async () => {
    await setting("products.default", []);
    expect(await productsOf(eventId)).toEqual({ site: false, app: false, tickets: false });
    await setting("products.default", ["app"]);
    expect(await productsOf(eventId)).toEqual({ site: false, app: true, tickets: false });
    const set = await setProducts(eventId, { site: true });
    expect(set).toMatchObject({
      eventId,
      products: {
        site: { enabled: true, source: "event" },
        app: { enabled: true, source: "default" },
      },
    });
    expect(await productsOf(eventId)).toEqual({ site: true, app: true, tickets: false });
    expect(await productsOf(otherEventId)).toEqual({ site: false, app: true, tickets: false });
    // A value of the wrong type reads as absent: all on.
    await setting("products.default", "site");
    expect(await productsOf(otherEventId)).toEqual({ site: true, app: true, tickets: true });
    await owner.query("DELETE FROM instance_settings WHERE key = 'products.default'");
    const removed = await setProducts(eventId, { site: null });
    expect(removed.products.site).toEqual({ enabled: true, source: "default" });
  });

  it("shows the install's settings to the operator and the contact address to members", async () => {
    let info = await ok(op("GET", "/v1/instance"));
    expect(info.products).toEqual({ default: ["site", "app", "tickets"], contactUrl: null });
    expect((await ok(as("GET", "/v1/me"))).instance.products).toEqual({ contactUrl: null });
    await setting("products.default", ["app", "site", "nope"]);
    await setting("products.contact_url", "https://example.test/plans");
    info = await ok(op("GET", "/v1/instance"));
    expect(info.products).toEqual({
      default: ["site", "app"],
      contactUrl: "https://example.test/plans",
    });
    const viewer = await s.memberWithRole("viewer@products.test", orgId, "viewer");
    expect((await ok(call("GET", "/v1/me", { cookie: viewer }))).instance.products).toEqual({
      contactUrl: "https://example.test/plans",
    });
    await owner.query("DELETE FROM instance_settings WHERE key LIKE 'products.%'");
  });
});

describe("the operator's routes", () => {
  it("are the operator's only, and log each change", async () => {
    const admin = await s.memberWithRole("admin@products.test", orgId, "admin");
    const path = `/v1/instance/organizations/${orgId}/events/${eventId}/products`;
    expect((await call("PUT", path, { cookie: admin, body: { site: false } })).status).toBe(403);
    expect(
      (await call("GET", `/v1/instance/organizations/${orgId}/events`, { cookie: admin })).status,
    ).toBe(403);
    // No route of the organization writes them: an event's products are read-only there, and an
    // update that carries them, as a read event does, leaves them as they are.
    const patched = await ok(
      as("PATCH", `/v1/events/${eventId}`, { products: { site: false, app: false } }),
    );
    expect(patched.products).toEqual({ site: true, app: true, tickets: true });
    expect(await productsOf(eventId)).toEqual({ site: true, app: true, tickets: true });

    await setProducts(eventId, { site: false, app: true });
    await setProducts(eventId, { app: null });
    // An instance admin's session too.
    const bySession = await call("PUT", path, { cookie, body: { site: null } });
    expect(bySession.status).toBe(200);
    const log = await owner.query(
      `SELECT client_name, entity_type, entity_id, summary FROM audit_log
       WHERE org_id = $1 AND action = 'operator.products_set' ORDER BY created_at, id`,
      [orgId],
    );
    expect(log.rows.slice(-3).map((r) => [r.client_name, r.entity_id, r.summary.products])).toEqual(
      [
        ["operator-token:console", eventId, { site: false, app: true }],
        ["operator-token:console", eventId, { app: null }],
        [null, eventId, { site: null }],
      ],
    );
    expect(log.rows.every((r) => r.entity_type === "event")).toBe(true);
  });

  it("refuses what is not an organization, an event of it, or a product", async () => {
    for (const bad of [{ web: true }, { site: "off" }, { app: 1 }]) {
      const r = await op(
        "PUT",
        `/v1/instance/organizations/${orgId}/events/${eventId}/products`,
        bad,
      );
      expect([r.status, r.body.error.code], JSON.stringify(bad)).toEqual([400, "invalid_body"]);
    }
    const nope = await op("GET", "/v1/instance/organizations/nope/events");
    expect([nope.status, nope.body.error.code]).toEqual([404, "organization_not_found"]);
    for (const event of ["not-a-uuid", crypto.randomUUID()]) {
      const r = await op("PUT", `/v1/instance/organizations/${orgId}/events/${event}/products`, {
        site: false,
      });
      expect([r.status, r.body.error.code]).toEqual([404, "event_not_found"]);
    }
    // Another organization's event is not found in this one.
    const otherCookie = await s.signIn("other@products.test");
    const otherOrg = await s.createOrg(otherCookie, "products-other");
    const r = await op("PUT", `/v1/instance/organizations/${otherOrg}/events/${eventId}/products`, {
      site: false,
    });
    expect([r.status, r.body.error.code]).toEqual([404, "event_not_found"]);
  });
});

describe("the site off", () => {
  let formId: string;
  let draftPageId: string;

  beforeAll(async () => {
    formId = (
      await ok(
        as("POST", `/v1/forms?event=${eventId}`, {
          key: "contact",
          name: "Contact",
          fields: [{ key: "email", type: "email", label: { en: "Email" }, required: true }],
          submitLabel: { en: "Send" },
          status: "published",
        }),
        201,
      )
    ).id;
    draftPageId = (
      await ok(
        as("POST", `/v1/pages?event=${eventId}`, { slug: { en: "about" }, title: { en: "About" } }),
        201,
      )
    ).id;
    await setProducts(eventId, { site: false });
  });

  it("refuses every write and publish of the site", async () => {
    expect(await productsOf(eventId)).toEqual({ site: false, app: true, tickets: true });
    await refused(as("PATCH", `/v1/site?event=${eventId}`, { title: { en: "New" } }), "site");
    await refused(
      as("POST", `/v1/pages?event=${eventId}`, { slug: { en: "new" }, title: { en: "New" } }),
      "site",
    );
    await refused(as("PATCH", `/v1/pages/${homeId}`, { title: { en: "Start" } }), "site");
    await refused(
      as("POST", `/v1/page-blocks/${homeId}`, {
        block: { type: "hero@1", props: { heading: { en: "Hi" } } },
      }),
      "site",
    );
    await refused(as("POST", `/v1/pages/${draftPageId}/publish`, {}), "site");
    await refused(as("POST", `/v1/site/publish?event=${eventId}`, {}), "site");
    await refused(as("POST", `/v1/site/rollback?event=${eventId}`, { version: 1 }), "site");
    await refused(
      as("PUT", `/v1/string-overrides/site/fr/site.error.notFound.title?event=${eventId}`, {
        value: "Introuvable",
      }),
      "site",
    );
    // A translation of the site's pages is a write of the site.
    await refused(
      as("PATCH", `/v1/pages/${homeId}`, { title: { en: "Home", fr: "Accueil" } }),
      "site",
    );
  });

  it("keeps reads, the live site, take-downs, content and the app", async () => {
    expect((await ok(as("GET", `/v1/site?event=${eventId}`))).liveVersion).toBe(1);
    await ok(as("GET", `/v1/pages/${homeId}`));
    await ok(as("GET", `/v1/site/preview?event=${eventId}`));
    await ok(as("GET", `/v1/site-versions?event=${eventId}`));
    // Content, the event's settings and the app are not the site.
    await ok(
      as("POST", `/v1/participants?event=${eventId}`, { kind: "group", name: { en: "Band" } }),
      201,
    );
    await ok(as("PATCH", `/v1/events/${eventId}`, { name: { en: "Fest", fr: "Fête" } }));
    await ok(as("PATCH", `/v1/app?event=${eventId}`, { name: { en: "Fest app" } }));
    await ok(
      as("PUT", `/v1/string-overrides/app/fr/app.schedule.title?event=${eventId}`, {
        value: "Horaires",
      }),
    );
    // Forms belong to neither product.
    await ok(as("PATCH", `/v1/forms/${formId}`, { name: "Renamed" }));
    // Taking things down: a draft page deleted, a form unpublished, the site unpublished.
    await ok(as("POST", `/v1/forms/${formId}/unpublish`, {}));
    await ok(as("DELETE", `/v1/pages/${draftPageId}`), 204);
    expect(await ok(as("POST", `/v1/site/unpublish?event=${eventId}`, {}))).toEqual({
      status: "unpublished",
      liveVersion: null,
    });
  });

  it("gives everything back once on again", async () => {
    await setProducts(eventId, { site: true });
    expect(await ok(as("POST", `/v1/site/rollback?event=${eventId}`, { version: 1 }))).toEqual({
      status: "rolled_back",
      liveVersion: 1,
    });
    await ok(as("PATCH", `/v1/pages/${homeId}`, { title: { en: "Start" } }));
    expect((await ok(as("POST", `/v1/site/publish?event=${eventId}`, {}))).liveVersion).toBe(2);
    await ok(as("POST", `/v1/forms/${formId}/publish`, {}));
  });
});

describe("the app off", () => {
  let draftNotification: string;

  beforeAll(async () => {
    draftNotification = (
      await ok(
        as("POST", `/v1/push-notifications?event=${eventId}`, {
          title: { en: "Hi" },
          audience: {},
        }),
        201,
      )
    ).id;
    await setProducts(eventId, { app: false });
  });

  it("refuses every write and publish of the app, its builds and its notifications", async () => {
    await refused(as("PATCH", `/v1/app?event=${eventId}`, { name: { en: "New" } }), "app");
    await refused(as("POST", `/v1/app/publish?event=${eventId}`, {}), "app");
    await refused(as("POST", `/v1/app/rollback?event=${eventId}`, { version: 1 }), "app");
    await refused(
      as("POST", `/v1/push-notifications?event=${eventId}`, { title: { en: "New" }, audience: {} }),
      "app",
    );
    await refused(
      as("PATCH", `/v1/push-notifications/${draftNotification}`, { title: { en: "Hello" } }),
      "app",
    );
    await refused(as("POST", `/v1/push-notifications/${draftNotification}/send`, {}), "app");
    await refused(
      as("POST", `/v1/push-notifications/${draftNotification}/schedule`, {
        sendAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
      "app",
    );
    await refused(
      call("POST", `/v1/builds?event=${eventId}`, {
        cookie,
        body: { platform: "ios", shellVersion: "0.1.0" },
      }),
      "app",
    );
    await refused(
      as("PATCH", `/v1/app-identity?event=${eventId}`, { iosBundleId: "test.products.app" }),
      "app",
    );
    await refused(
      as("PUT", `/v1/string-overrides/app/fr/app.schedule.title?event=${eventId}`, {
        value: "Programme",
      }),
      "app",
    );
  });

  it("keeps reads, the live app, its controls, take-downs and the site", async () => {
    expect((await ok(as("GET", `/v1/app?event=${eventId}`))).liveVersion).toBe(1);
    await ok(as("GET", `/v1/app-versions?event=${eventId}`));
    const controls = await ok(as("GET", `/v1/app-controls?event=${eventId}`));
    await ok(
      as("PATCH", `/v1/app-controls?event=${eventId}`, {
        maintenance: { enabled: true, message: { en: "Back soon" } },
        killSwitches: [],
        minSupportedBuild: controls.minSupportedBuild,
      }),
    );
    await ok(
      as("DELETE", `/v1/string-overrides/site/fr/site.error.notFound.title?event=${eventId}`),
      404,
    );
    await ok(as("PATCH", `/v1/site?event=${eventId}`, { title: { en: "Still a site" } }));
    await ok(as("DELETE", `/v1/push-notifications/${draftNotification}`), 204);
  });

  it("gives everything back once on again", async () => {
    await setProducts(eventId, { app: true });
    await ok(as("PATCH", `/v1/app?event=${eventId}`, { name: { en: "Fest again" } }));
    expect((await ok(as("POST", `/v1/app/publish?event=${eventId}`, {}))).liveVersion).toBe(2);
    await ok(
      call("POST", `/v1/builds?event=${eventId}`, {
        cookie,
        body: { platform: "ios", shellVersion: "0.1.0" },
      }),
      201,
    );
  });
});

describe("both products off", () => {
  afterAll(async () => {
    await setProducts(eventId, { site: null, app: null });
  });

  it("still builds a form, its settings and its translations, and publishes it", async () => {
    await setProducts(eventId, { site: false, app: false });
    expect(await productsOf(eventId)).toEqual({ site: false, app: false, tickets: true });
    const form = await ok(
      as("POST", `/v1/forms?event=${eventId}`, {
        key: "volunteers",
        name: "Volunteers",
        title: { en: "Join the crew" },
        intro: { en: "Tell us when you are free." },
        fields: [{ key: "email", type: "email", label: { en: "Email" }, required: true }],
        submitLabel: { en: "Send" },
      }),
      201,
    );
    expect(form).toMatchObject({ title: { en: "Join the crew" } });
    await ok(
      as("PATCH", `/v1/forms/${form.id}`, { title: { en: "Join us", fr: "Rejoignez-nous" } }),
    );
    await ok(as("PATCH", `/v1/form-settings/${form.id}`, { notifyEmails: ["crew@products.test"] }));
    await ok(as("POST", `/v1/forms/${form.id}/publish`, {}));
    await ok(as("DELETE", `/v1/forms/${form.id}`), 204);
  });
});

describe("the events limit", () => {
  const create = (slug: string) =>
    as("POST", "/v1/events", {
      name: { en: "Fest" },
      slug,
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    });
  const limit = (events: number | null) =>
    ok(op("PUT", `/v1/instance/organizations/${orgId}/limits`, { events }));

  it("at 0 refuses any event, at the count refuses one more, as `GET /v1/usage` shows", async () => {
    await limit(0);
    const zero = await create("zero");
    expect([zero.status, zero.body.error]).toEqual([
      403,
      { code: "limit_reached", limit: "events" },
    ]);
    const usage = await ok(as("GET", "/v1/usage"));
    expect([usage.limits.events, usage.usage.events]).toEqual([0, 2]);
    await limit(3);
    await ok(create("third"), 201);
    const fourth = await create("fourth");
    expect([fourth.status, fourth.body.error]).toEqual([
      403,
      { code: "limit_reached", limit: "events" },
    ]);
    await limit(null);
  });

  it("at 1 lets a new organization make its first event and no second", async () => {
    const c = await s.signIn("one@products.test");
    const id = await s.createOrg(c, "products-one");
    await ok(op("PUT", `/v1/instance/organizations/${id}/limits`, { events: 1 }));
    const make = (slug: string) =>
      call("POST", "/v1/events", {
        cookie: c,
        body: {
          name: { en: "One" },
          slug,
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en"] },
        },
      });
    expect((await make("first")).status).toBe(201);
    const second = await make("second");
    expect([second.status, second.body.error]).toEqual([
      403,
      { code: "limit_reached", limit: "events" },
    ]);
  });
});
