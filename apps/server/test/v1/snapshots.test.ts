import { createHash } from "node:crypto";
import { OpenAPIHono } from "@hono/zod-openapi";
import { seedFixtures, type SeedResult } from "@openodeon/core";
import { capsHash, CLIENT_HEADER, layoutSnapshotSchema } from "@openodeon/schema";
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
});
