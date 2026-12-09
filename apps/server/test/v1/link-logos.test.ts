// Link logos: an install with a logo.dev key puts it in every snapshot it compiles, and
// an install without one puts nothing.
import { seedFixtures, type SeedResult } from "@openodeon/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { appClient, json, sliceServer, type SliceServer } from "./helpers.ts";

const TOKEN = "pk_test12345678";
let plain: SliceServer;
let keyed: SliceServer;
let plainSeed: SeedResult;
let keyedSeed: SeedResult;

beforeAll(async () => {
  plain = await sliceServer();
  plainSeed = await seedFixtures(plain.db, plain.orgId);
  keyed = await sliceServer("org-a", undefined, { config: { logoDevToken: TOKEN } });
  keyedSeed = await seedFixtures(keyed.db, keyed.orgId);
});
afterAll(async () => {
  await plain?.close();
  await keyed?.close();
});

async function snapshot(s: SliceServer, seed: SeedResult, query: string) {
  const pointer = await s.request(
    `/v1/snapshots/current?event=${seed.eventId}&caps=schedule@1&${query}`,
    {
      headers: appClient(1),
    },
  );
  expect(pointer.status, await pointer.clone().text()).toBe(200);
  const { name } = await json<{ name: string }>(pointer);
  const res = await s.request(`/v1/snapshots/${name}`);
  expect(res.status).toBe(200);
  return { name, body: await json(res) };
}

it("carries the install's key in app and web snapshots", async () => {
  expect((await snapshot(keyed, keyedSeed, "locale=en")).body.logoDevToken).toBe(TOKEN);
  expect((await snapshot(keyed, keyedSeed, "locale=en&surface=web")).body.logoDevToken).toBe(TOKEN);
});

it("carries nothing on an install without a key", async () => {
  expect(await snapshot(plain, plainSeed, "locale=en")).not.toHaveProperty("body.logoDevToken");
  expect(await snapshot(plain, plainSeed, "locale=en&surface=web")).not.toHaveProperty(
    "body.logoDevToken",
  );
});
