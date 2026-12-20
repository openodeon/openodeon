import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
beforeAll(async () => {
  s = await sliceServer();
});
afterAll(() => s?.close());

const eventBody = {
  name: { en: "Fest" },
  slug: "summer-fest",
  perpetual: false,
  locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
};

async function makeEdition(cookie: string, slug = "summer-fest") {
  const ev = await json<{ id: string }>(
    await s.request("/v1/events", { method: "POST", cookie, json: { ...eventBody, slug } }),
  );
  const ed = await json<{ id: string }>(
    await s.request(`/v1/editions?event=${ev.id}`, {
      method: "POST",
      cookie,
      json: {
        timeZone: "Europe/Paris",
        name: { en: "Summer 2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
    }),
  );
  return { eventId: ev.id, editionId: ed.id };
}

const sessionBody = (editionId: string) => ({
  editionId,
  label: { en: "Opening", fr: "Ouverture" },
  startsAt: "2027-07-09T18:00:00Z",
  endsAt: "2027-07-09T19:30:00Z",
});

describe("REST", () => {
  it("creates, lists, reads, updates and deletes events", async () => {
    const res = await s.request("/v1/events", {
      method: "POST",
      cookie: s.cookie,
      json: eventBody,
    });
    expect(res.status).toBe(201);
    const ev = await json<{ id: string; orgId: string; schemaVersion: number }>(res);
    expect(ev).toMatchObject({ ...eventBody, orgId: s.orgId, schemaVersion: 1 });

    const dup = await s.request("/v1/events", {
      method: "POST",
      cookie: s.cookie,
      json: eventBody,
    });
    expect(dup.status).toBe(409);
    expect(await json(dup)).toEqual({ error: { code: "slug_taken" } });

    const list = await json<{ items: { id: string }[] }>(
      await s.request("/v1/events", { cookie: s.cookie }),
    );
    expect(list.items.map((e) => e.id)).toContain(ev.id);

    const patched = await s.request(`/v1/events/${ev.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] } },
    });
    expect(await json(patched)).toMatchObject({
      id: ev.id,
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] },
    });

    const bad = await s.request(`/v1/events/${ev.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { locales: { defaultLocale: "de", enabledLocales: ["en"] } },
    });
    expect(bad.status).toBe(400);
    expect(await json(bad)).toEqual({
      error: { code: "invalid_body", field: "locales.defaultLocale" },
    });

    expect(
      (await s.request(`/v1/events/${ev.id}`, { method: "DELETE", cookie: s.cookie })).status,
    ).toBe(204);
    expect((await s.request(`/v1/events/${ev.id}`, { cookie: s.cookie })).status).toBe(404);
  });

  it("isolates organizations through the API", async () => {
    const { editionId } = await makeEdition(s.cookie, "isolated-fest");
    const mine = await json<{ id: string }>(
      await s.request("/v1/sessions", {
        method: "POST",
        cookie: s.cookie,
        json: sessionBody(editionId),
      }),
    );
    const other = await s.signIn("org-b@example.test");
    await s.createOrg(other, "org-b");

    expect((await s.request(`/v1/sessions/${mine.id}`, { cookie: other })).status).toBe(404);
    const list = await json<{ items: unknown[] }>(
      await s.request("/v1/sessions", { cookie: other }),
    );
    expect(list.items).toEqual([]);
    expect(
      (
        await s.request(`/v1/sessions/${mine.id}`, {
          method: "PATCH",
          cookie: other,
          json: { minimumAge: 12 },
        })
      ).status,
    ).toBe(404);
    expect(
      (await s.request(`/v1/sessions/${mine.id}`, { method: "DELETE", cookie: other })).status,
    ).toBe(404);
    // Writing into another organization's edition is refused as if it did not exist.
    const cross = await s.request("/v1/sessions", {
      method: "POST",
      cookie: other,
      json: sessionBody(editionId),
    });
    expect(cross.status).toBe(422);
    expect((await s.request(`/v1/sessions/${mine.id}`, { cookie: s.cookie })).status).toBe(200);
  });
});
