/**
 * The server's output in the protocol, kept in packages/codegen/verify/server/proto<N>: the app
 * snapshot of a client that renders every app block type, over an app with every app block
 * fixture (`snapshot.json`), and every feed over the fixtures (`feeds/<path>.json`, by the path
 * under `/v1/feeds`, a custom collection's included).
 * This test fails when the server's output changes; `ODEON_UPDATE_SERVER_OUTPUT=1` rewrites the files.
 * The codegen verify scripts (`verify:swift`, `verify:kotlin`, `verify:rust`) then decode them with
 * the generated decoders. When a protocol is superseded, its decoders are frozen and keep reading
 * what the current server sends in that protocol (VERSIONING.md, "Apps already on phones").
 *
 * Times, cursors and what the run makes (ids, the organization, media signatures, map style
 * hashes) differ on every run, so they are replaced with fixed values before comparing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { withOrg } from "@openodeon/db";
import { seedApp, seedFixtures, type SeedResult } from "@openodeon/core";
import {
  appCapabilities,
  blockRegistry,
  FEED_COLLECTIONS,
  fixtureApp,
  fixtureArticles,
  fixtureCollection,
  fixtureEvent,
  fixtureForm,
  fixtureSeasons,
  fixtureSessions,
  fixtureTicketTypes,
  PROTOCOL,
  type App,
} from "@openodeon/schema";
import { format } from "oxfmt";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BASE_URL, localFiles } from "../helpers.ts";
import { appClient, feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

const OUT = new URL("../../../../packages/codegen/verify/server/", import.meta.url);
const update = process.env.ODEON_UPDATE_SERVER_OUTPUT === "1";

/** Every feed the server serves, by its path under `/v1/feeds`: the fixture collection's last. */
const FEED_PATHS = [...FEED_COLLECTIONS, `collections/${fixtureCollection.key}`];

let s: SliceServer;
let seed: SeedResult;
/** The venue's edition: only a venue has seasons. */
let venueEdition: string;
/** Ids the run made, by the value the files give them. */
const made = new Map<string, string>();

async function created(path: string, body: unknown, as: string) {
  const res = await s.request(path, { method: "POST", cookie: s.cookie, json: body });
  expect(res.status, await res.clone().text()).toBe(201);
  const doc = await json<{ id: string; resolvedEditionId?: string }>(res);
  made.set(doc.id, as);
  return doc;
}

/** A fixture as a create request takes it: without its id and schema version. */
const body = <T extends { id: string; schemaVersion: number }>({
  id: _id,
  schemaVersion: _v,
  ...rest
}: T) => rest;

/**
 * The fixture app with one more screen: the block fixtures an app screen takes (a fixture holding a
 * link the app refuses does not) that the fixture app does not already hold.
 */
function everyAppBlock(): App {
  const held = new Set(fixtureApp.screens.flatMap((sc) => sc.blocks.map((b) => b.id)));
  const onApp = blockRegistry.pageBlocksSchema("app");
  const blocks = blockRegistry
    .all()
    .flatMap((d) => d.fixtures.map((f) => f.block))
    .filter((b) => !held.has(b.id) && onApp.safeParse([b]).success);
  return {
    ...fixtureApp,
    screens: [
      ...fixtureApp.screens,
      {
        id: "every-block",
        title: { en: "Every block", fr: "Tous les blocs" },
        blocks: blocks as App["screens"][number]["blocks"],
      },
    ],
  };
}

beforeAll(async () => {
  s = await sliceServer("decoders-org", localFiles(), { media: { baseUrl: BASE_URL } });
  seed = await seedFixtures(s.db, s.orgId);
  await withOrg(s.db, s.orgId, (tx) =>
    seedApp(
      tx,
      { orgId: s.orgId, eventId: seed.eventId, ...fixtureEvent.locales },
      everyAppBlock(),
    ),
  );
  // A tombstone in the sessions feed.
  await s.request(`/v1/sessions/${fixtureSessions[9]!.id}`, { method: "DELETE", cookie: s.cookie });
  // The fixture articles are scheduled by dates of their own: one is public from here on, the
  // other never, whatever the day the test runs.
  for (const [article, publishedAt] of [
    [fixtureArticles[0]!, "2026-01-01T00:00:00Z"],
    [fixtureArticles[1]!, "2999-01-01T00:00:00Z"],
  ] as const) {
    const res = await s.request(`/v1/articles/${article.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { status: "published", publishedAt },
    });
    expect(res.status, await res.clone().text()).toBe(200);
  }
  // What the fixture seed leaves out: the form, the ticket types, and seasons, which only a venue
  // has. The files give them their fixture ids.
  await created(`/v1/forms?event=${seed.eventId}`, body(fixtureForm), fixtureForm.id);
  for (const t of fixtureTicketTypes) {
    await created("/v1/ticket-types", { editionId: seed.editionId, ...body(t) }, t.id);
  }
  const venue = await created(
    "/v1/events",
    {
      name: { en: "The Hall" },
      slug: "decoders-hall",
      perpetual: true,
      locales: fixtureEvent.locales,
      edition: { timeZone: "Europe/Paris", dayStartsAt: "06:00" },
    },
    "<venue>",
  );
  venueEdition = venue.resolvedEditionId!;
  made.set(venueEdition, "<venue-edition>");
  for (const season of fixtureSeasons) {
    await created(`/v1/seasons?event=${venue.id}`, body(season), season.id);
  }
  await feedSettled(s.pool);
});
afterAll(() => s?.close());

const FIXED_TIME = "2027-07-01T00:00:00Z";

/** The response's text without what differs from one run to the next. */
function pinned(text: string): unknown {
  let out = text
    // A media file's address ends with a signature of the run's key.
    .replace(/(\/v1\/media-files\/[^/"]+\/[^/"]+\/)[^/"]+/g, "$1signature")
    // A map's styles are named by the hash of what the run built.
    .replace(/"(web|app)":"[0-9a-f]{64}"/g, `"$1":"${"0".repeat(64)}"`)
    .replaceAll(s.orgId, fixtureEvent.orgId);
  for (const [id, as] of made) out = out.replaceAll(id, as);
  return normalize(JSON.parse(out));
}

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        k === "updatedAt" || k === "deletedAt" ? FIXED_TIME : k === "cursor" ? "1" : normalize(v),
      ]),
    );
  }
  return value;
}

async function expectFile(path: string, value: unknown) {
  const file = new URL(path, OUT);
  const r = await format(path, JSON.stringify(value, null, 2));
  if (r.errors.length) throw new Error(r.errors.map((e) => e.message).join("; "));
  if (update || !existsSync(file)) {
    mkdirSync(dirname(fileURLToPath(file)), { recursive: true });
    writeFileSync(file, r.code);
  }
  expect(r.code, `${path} is stale: run with ODEON_UPDATE_SERVER_OUTPUT=1`).toBe(
    readFileSync(file, "utf8"),
  );
}

interface StoredBlockJson {
  type: string;
  children?: StoredBlockJson[];
}

const typesOf = (blocks: StoredBlockJson[]): string[] =>
  blocks.flatMap((b) => [b.type, ...typesOf(b.children ?? [])]);

const proto = PROTOCOL.current;

it("keeps the app snapshot of a client that renders every app block type", async () => {
  const caps = appCapabilities();
  const pointer = await json<{ name: string }>(
    await s.request(
      `/v1/snapshots/current?slug=${seed.eventSlug}&locale=fr&caps=${caps.join(",")}`,
      { headers: appClient(proto, caps) },
    ),
  );
  const snapshot = await json<{ proto: number; screens: { blocks: StoredBlockJson[] }[] }>(
    await s.request(`/v1/snapshots/${pointer.name}`),
  );
  expect(snapshot.proto).toBe(proto);
  const served = new Set(snapshot.screens.flatMap((sc) => typesOf(sc.blocks)));
  expect([...served].sort()).toEqual(caps);
  await expectFile(`proto${proto}/snapshot.json`, pinned(JSON.stringify(snapshot)));
});

it("keeps every feed, each with upserts", async () => {
  const fetched: string[] = [];
  for (const path of FEED_PATHS) {
    const edition = path === "seasons" ? venueEdition : seed.editionId;
    const res = await s.request(`/v1/feeds/${path}?edition=${edition}&locale=fr&since=0`, {
      headers: appClient(proto),
    });
    expect(res.status, `${path}: ${await res.clone().text()}`).toBe(200);
    const feed = await json<{ proto: number; more: boolean; upserts: unknown[] }>(res);
    expect(feed.proto, path).toBe(proto);
    expect(feed.more, `${path}: one page`).toBe(false);
    expect(feed.upserts.length, `${path}: upserts`).toBeGreaterThan(0);
    await expectFile(`proto${proto}/feeds/${path}.json`, pinned(JSON.stringify(feed)));
    fetched.push(path);
  }
  expect(fetched).toEqual(FEED_PATHS);

  // The files are these feeds' and no others.
  const dir = new URL(`proto${proto}/feeds/`, OUT);
  const files = (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length));
  const stale = files.filter((f) => !FEED_PATHS.includes(f));
  if (update) for (const f of stale) rmSync(new URL(`${f}.json`, dir));
  else expect(stale, "files of feeds the server does not serve").toEqual([]);
});
