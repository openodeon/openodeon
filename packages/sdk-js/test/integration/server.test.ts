/**
 * The SDK against the real server app, in process, on a Postgres from testcontainers (the server's
 * own test harness, imported by path: the SDK does not depend on the AGPL server package).
 *
 * Sign-in is Better Auth's email OTP under /api/auth, which is not part of the OpenAPI document, so
 * the harness signs in and the session cookie is passed to the SDK as a header.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL, testServer } from "../../../../apps/server/test/helpers.ts";
import {
  createClient,
  OdeonApiError,
  paginate,
  pages,
  syncFeed,
  type Client,
  type FeedState,
  type SessionResource,
} from "../../src/index.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let client: Client;
let anonymous: Client;
let eventId: string;
let editionId: string;

beforeAll(async () => {
  server = await testServer();
  const cookie = await server.signIn("sdk@example.test");
  await server.createOrg(cookie, "sdk-org");
  // The app in process stands in for fetch.
  const fetch = async (input: string, init: RequestInit) => server.app.request(input, init);
  client = createClient({ baseUrl: BASE_URL, fetch, headers: { cookie, origin: BASE_URL } });
  anonymous = createClient({ baseUrl: BASE_URL, fetch });
});
afterAll(() => server?.close());

/** A committed write reaches the feeds once older transactions on the cluster have ended. */
async function eventually<T>(get: () => Promise<T>, ok: (t: T) => boolean, ms = 10_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (ok(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("the SDK against the server", () => {
  it("creates an event and an edition", async () => {
    const event = await client.events.create({
      name: { en: "SDK Fest" },
      slug: "sdk-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    });
    eventId = event.id;
    const edition = await client.editions.create(
      {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
      { event: eventId },
    );
    editionId = edition.id;
    expect(edition.eventId).toBe(eventId);
    expect((await client.events.get(eventId)).slug).toBe("sdk-fest");
  });

  it("creates, reads, updates, publishes and deletes a session", async () => {
    const created = await client.sessions.create({
      editionId,
      label: { en: "Opening" },
      startsAt: "2027-07-09T18:00:00Z",
    });
    expect(created.status).toBe("draft");

    const read = await client.sessions.get(created.id);
    expect(read.label).toEqual({ en: "Opening" });

    const updated = await client.sessions.update(
      created.id,
      { label: { en: "Opening", fr: "Ouverture" } },
      { ifMatch: read.updatedAt },
    );
    expect(updated.label).toEqual({ en: "Opening", fr: "Ouverture" });

    const published = await client.sessions.publish(created.id, { ifMatch: updated.updatedAt });
    expect(published.status).toBe("published");

    const doomed = await client.sessions.create({ editionId, label: { en: "X" } });
    await expect(client.sessions.delete(doomed.id)).resolves.toBeUndefined();
    const err = await client.sessions.get(doomed.id).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OdeonApiError);
    expect((err as OdeonApiError).status).toBe(404);
  });

  it("pages through a list", async () => {
    for (let i = 0; i < 5; i++)
      await client.sessions.create({ editionId, label: { en: `Slot ${i}` } });
    const all: SessionResource[] = [];
    for await (const s of paginate(client.sessions.list, { edition: editionId, limit: 2 }))
      all.push(s);
    const once = await client.sessions.list({ edition: editionId, limit: 500 });
    expect(all.map((s) => s.id)).toEqual(once.items.map((s) => s.id));
    expect(all.length).toBeGreaterThanOrEqual(6);

    let n = 0;
    for await (const page of pages(client.sessions.list, { edition: editionId, limit: 2 })) {
      expect(page.items.length).toBeLessThanOrEqual(2);
      n++;
    }
    expect(n).toBe(Math.ceil(all.length / 2));
  });

  it("reads the sessions feed without signing in, then gets 304", async () => {
    const opening = (await client.sessions.list({ edition: editionId, status: "published" }))
      .items[0]!;
    // First sync: until the published session is served.
    let state: FeedState = {};
    const synced = await eventually(
      async () => {
        const sync = syncFeed(anonymous.feeds.sessions, { edition: editionId, locale: "fr" });
        const ups: { id: string; title?: string }[] = [];
        for await (const page of sync) ups.push(...page.upserts);
        state = sync.state;
        return ups;
      },
      (ups) => ups.some((u) => u.id === opening.id),
    );
    expect(synced.find((u) => u.id === opening.id)!.title).toBe("Ouverture");
    expect(state.cursor).toBeTruthy();

    // Nothing changed: one empty read records the ETag, the next sync is answered with 304.
    const again = syncFeed(anonymous.feeds.sessions, { edition: editionId, locale: "fr" }, state);
    for await (const page of again) expect(page.upserts).toEqual([]);
    expect(again.state.etag).toBeTruthy();
    const third = syncFeed(
      anonymous.feeds.sessions,
      { edition: editionId, locale: "fr" },
      again.state,
    );
    for await (const _ of third) throw new Error("expected 304");
    expect(third.notModified).toBe(true);
  });
});
