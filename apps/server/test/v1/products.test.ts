/**
 * Products per event: the operator API that sets an event's `site` and `app`, and each gated write
 * refused with `403 product_disabled` while the product is off.
 */
import { createHash, randomBytes } from "node:crypto";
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
const productsOf = async (event: string) => (await ok(as("GET", `/v1/events/${event}`))).products;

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
  await event("other");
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
});

describe("the site off", () => {
  let draftPageId: string;

  beforeAll(async () => {
    await ok(
      as("POST", `/v1/forms?event=${eventId}`, {
        key: "contact",
        name: "Contact",
        fields: [{ key: "email", type: "email", label: { en: "Email" }, required: true }],
        submitLabel: { en: "Send" },
        status: "published",
      }),
      201,
    );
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
});
