import { createHash } from "node:crypto";
import { OpenAPIHono } from "@hono/zod-openapi";
import { seedFixtures, type SeedResult } from "@openodeon/core";
import { appCapabilities, capsHash, CLIENT_HEADER, layoutSnapshotSchema } from "@openodeon/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clientProtocol } from "../../src/v1/client.ts";
import type { V1Env } from "../../src/v1/env.ts";
import { appClient, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let seed: SeedResult;

beforeAll(async () => {
  s = await sliceServer();
  seed = await seedFixtures(s.db, s.orgId);
});
afterAll(() => s?.close());

interface Pointer {
  name: string;
  proto: number;
  minSupportedBuild: number;
  recommendedBuild: number;
}

/** What `get` answers once `ok` says so: a feed serves a write when no older transaction runs. */
async function eventually<T>(get: () => Promise<T>, ok: (t: T) => boolean, ms = 10_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (ok(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function pointer(query: string, headers: Record<string, string> = {}) {
  const res = await s.request(`/v1/snapshots/current?slug=${seed.eventSlug}&${query}`, {
    headers,
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return { res, body: await json<Pointer>(res) };
}

async function snapshot(name: string) {
  const res = await s.request(`/v1/snapshots/${name}`);
  expect(res.status).toBe(200);
  const text = await res.text();
  return { res, text, body: JSON.parse(text) as Record<string, unknown> };
}

describe("the pointer by event id", () => {
  it("names the same snapshot as the slug does", async () => {
    // The feeds' heads move until the seed's writes are served: both are read between two moves.
    const both = await eventually(
      async () => {
        const bySlug = await pointer("locale=fr&caps=schedule@1", appClient(1));
        const res = await s.request(`/v1/snapshots/current?event=${seed.eventId}&locale=fr`, {
          headers: appClient(1),
        });
        return { status: res.status, byEvent: await json<Pointer>(res), bySlug: bySlug.body };
      },
      (x) => JSON.stringify(x.byEvent) === JSON.stringify(x.bySlug),
    );
    expect(both.status).toBe(200);
    expect(both.byEvent).toEqual(both.bySlug);
  });

  it("wants exactly one of event and slug, and a live event", async () => {
    const get = async (query: string) => {
      const res = await s.request(`/v1/snapshots/current?${query}`);
      return [res.status, (await json<{ error: { code: string } }>(res)).error.code];
    };
    expect(await get("locale=fr")).toEqual([400, "invalid_query"]);
    expect(await get(`slug=${seed.eventSlug}&event=${seed.eventId}`)).toEqual([
      400,
      "invalid_query",
    ]);
    expect(await get("event=nope")).toEqual([404, "event_not_found"]);
    expect(await get(`event=${crypto.randomUUID()}`)).toEqual([404, "event_not_found"]);
  });

  it("is never ambiguous, where a slug two organizations use is", async () => {
    const cookie = await s.signIn("other@snapshots.test");
    await s.createOrg(cookie, "org-b");
    const created = await s.request("/v1/events", {
      method: "POST",
      cookie,
      json: {
        name: { en: "Fest" },
        slug: seed.eventSlug,
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      },
    });
    expect(created.status).toBe(201);
    const { id } = await json<{ id: string }>(created);
    try {
      expect((await s.request(`/v1/snapshots/current?slug=${seed.eventSlug}`)).status).toBe(409);
      for (const eventId of [seed.eventId, id]) {
        expect((await s.request(`/v1/snapshots/current?event=${eventId}`)).status).toBe(200);
      }
    } finally {
      await s.request(`/v1/events/${id}`, { method: "DELETE", cookie });
    }
    expect((await s.request(`/v1/snapshots/current?event=${id}`)).status).toBe(404);
  });
});

describe("layout snapshots", () => {
  it("the pointer names an immutable snapshot whose sha256 is its name", async () => {
    const { res, body } = await pointer("locale=fr&caps=schedule@1", appClient(1));
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(body).toMatchObject({ proto: 1, minSupportedBuild: 0, recommendedBuild: 0 });

    const snap = await snapshot(body.name);
    expect(snap.res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(createHash("sha256").update(snap.text).digest("hex")).toBe(body.name);
    const parsed = layoutSnapshotSchema.parse(snap.body);
    expect(parsed.event).toMatchObject({
      timeZone: "Europe/Paris",
      defaultLocale: "en",
      enabledLocales: ["en", "fr"],
      editionId: seed.editionId,
      dayStartsAt: "06:00",
      startsOn: "2027-07-09",
    });
    expect(parsed.screens[0]!.title).toBe("Programme");
    // The seeded fixture app, published as version 1.
    expect(parsed.app).toMatchObject({ version: 1, homeScreenId: "home", name: "Festival démo" });
    expect(parsed.killSwitches).toEqual([]);
    expect(parsed.screens[0]!.blocks[0]).toMatchObject({ type: "schedule@1", variant: "list" });
    expect(parsed.capsHash).toBe(capsHash(["schedule@1"]));
    expect(parsed.strings).toEqual({});

    const etag = snap.res.headers.get("etag")!;
    const again = await s.request(`/v1/snapshots/${body.name}`, {
      headers: { "if-none-match": etag },
    });
    expect(again.status).toBe(304);

    // Same input, same name: the pointer is stable until something changes.
    expect((await pointer("locale=fr&caps=schedule@1", appClient(1))).body.name).toBe(body.name);
  });

  it("serves the seeded fixture site on the web surface, built on the first request", async () => {
    const { body } = await pointer("surface=web&locale=fr");
    const snap = layoutSnapshotSchema.parse((await snapshot(body.name)).body);
    expect(snap.site).toMatchObject({ version: 1, title: "Festival démo" });
    expect(snap.pages!.map((p) => p.slug)).toEqual(["infos-pratiques", "legal"]);
    expect(snap.screens).toEqual([]);
    expect(snap.event.startsOn).toBeDefined();
    expect((await pointer("surface=web&locale=fr")).body.name).toBe(body.name);
  });

  it("is flattened per locale through the fallback chain", async () => {
    const en = await pointer("locale=en&caps=schedule@1");
    const de = await pointer("locale=de-AT&caps=schedule@1");
    const title = async (name: string) =>
      layoutSnapshotSchema.parse((await snapshot(name)).body).screens[0]!.title;
    expect(await title(en.body.name)).toBe("Schedule");
    // The document has no German: the event's default locale.
    expect(await title(de.body.name)).toBe("Schedule");
    expect(de.body.name).not.toBe(en.body.name);
    // Without a locale: the event's default.
    expect((await pointer("caps=schedule@1")).body.name).toBe(en.body.name);
  });

  it("falls back for a client without schedule@1", async () => {
    const { body } = await pointer("locale=fr&caps=", appClient(1, []));
    const snap = layoutSnapshotSchema.parse((await snapshot(body.name)).body);
    expect(snap.screens[0]!.blocks).toEqual([]);
    expect(snap.capsHash).toBe(capsHash([]));
    const withBlock = await pointer("locale=fr&caps=schedule@1", appClient(1));
    expect(withBlock.body.name).not.toBe(body.name);
  });

  it("takes the caps hash alone once the list was sent, and the generated app hash always", async () => {
    const caps = ["richText@1", "schedule@1"];
    const hashOnly = (types: string[]) =>
      s.request(`/v1/snapshots/current?slug=${seed.eventSlug}&locale=fr`, {
        headers: appClient(1, types),
      });
    const unknown = await hashOnly(caps);
    expect(unknown.status).toBe(400);
    expect((await json<{ error: { code: string } }>(unknown)).error.code).toBe("caps_unknown");
    const listed = await pointer(`locale=fr&caps=${caps.join(",")}`, appClient(1, caps));
    const later = await hashOnly(caps);
    expect(later.status).toBe(200);
    expect((await json<Pointer>(later)).name).toBe(listed.body.name);
    // A binary built from this commit never needs to send its list.
    const generated = await hashOnly(appCapabilities());
    expect(generated.status).toBe(200);
    const snap = layoutSnapshotSchema.parse(
      (await snapshot((await json<Pointer>(generated)).name)).body,
    );
    expect(snap.capsHash).toBe(capsHash(appCapabilities()));
  });

  it("carries the controls: builds of the client's platform, maintenance, kill switches", async () => {
    const c = await s.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('odeon.org_id', $1, true)", [s.orgId]);
      await c.query("UPDATE apps SET controls = $1 WHERE event_id = $2", [
        JSON.stringify({
          minSupportedBuild: { ios: 7 },
          recommendedBuild: { ios: 9, android: 3 },
          maintenance: { enabled: true, message: { fr: "Pause" } },
          killSwitches: ["block:schedule@1", "block:video@1"],
        }),
        seed.eventId,
      ]);
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    try {
      const ios = await pointer("locale=fr&caps=schedule@1", appClient(1));
      expect(ios.body).toMatchObject({ minSupportedBuild: 7, recommendedBuild: 9 });
      const snap = layoutSnapshotSchema.parse((await snapshot(ios.body.name)).body);
      expect([snap.minSupportedBuild, snap.recommendedBuild]).toEqual([7, 9]);
      expect(snap.maintenance).toEqual({ message: "Pause" });
      expect(snap.killSwitches).toEqual(["block:schedule@1", "block:video@1"]);
      expect(snap.screens.flatMap((x) => x.blocks)).toEqual([]);
      const other = await pointer("locale=fr&caps=schedule@1");
      expect(other.body).toMatchObject({ minSupportedBuild: 0, recommendedBuild: 0 });
    } finally {
      const c2 = await s.pool.connect();
      await c2.query("BEGIN");
      await c2.query("SELECT set_config('odeon.org_id', $1, true)", [s.orgId]);
      await c2.query(
        `UPDATE apps SET controls = '{"minSupportedBuild":{},"recommendedBuild":{},"maintenance":{"enabled":false},"killSwitches":[]}' WHERE event_id = $1`,
        [seed.eventId],
      );
      await c2.query("COMMIT");
      c2.release();
    }
  });

  it("rejects bad input with codes", async () => {
    const code = async (url: string) =>
      (await json<{ error: { code: string } }>(await s.request(url))).error.code;
    expect(await code("/v1/snapshots/current?slug=nope")).toBe("event_not_found");
    expect(await code(`/v1/snapshots/current?slug=${seed.eventSlug}&caps=bad`)).toBe(
      "invalid_caps",
    );
    expect(await code(`/v1/snapshots/current?slug=${seed.eventSlug}&locale=x y`)).toBe(
      "invalid_locale",
    );
    expect(await code(`/v1/snapshots/${"0".repeat(64)}`)).toBe("not_found");
    expect(await code("/v1/snapshots/nope")).toBe("not_found");
  });
});

describe("protocol", () => {
  const app = new OpenAPIHono<V1Env>();
  app.use(clientProtocol());
  app.get("/p", (c) => c.json({ proto: c.get("proto"), client: c.get("client") }));
  const req = (header?: string) =>
    app.request("/p", { headers: header ? { [CLIENT_HEADER]: header } : {} });

  it("serves the current protocol, also to clients that don't say or are newer", async () => {
    for (const header of [
      appClient(1)[CLIENT_HEADER],
      undefined,
      "garbage",
      appClient(9)[CLIENT_HEADER],
    ]) {
      const res = await req(header);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-odeon-proto")).toBe("1");
      expect((await json<{ proto: number }>(res)).proto).toBe(1);
    }
    const body = await json<{ client: Record<string, unknown> }>(
      await req(appClient(1)[CLIENT_HEADER]),
    );
    expect(body.client).toMatchObject({ platform: "ios", appVersion: "1.0.0", build: 1, proto: 1 });
  });

  it("applies to every /v1 route", async () => {
    const res = await s.request(`/v1/feeds/sessions?edition=${seed.editionId}`, {
      headers: appClient(1),
    });
    expect(res.headers.get("x-odeon-proto")).toBe("1");
  });
});
