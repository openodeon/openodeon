import {
  currentCapabilities,
  canonicalJson,
  capsHash,
  fixtureEdition,
  fixtureEvent,
  fixtureActivities,
  fixtureSessions,
  layoutSnapshotSchema,
  sha256Hex,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  buildSnapshot,
  coreBindingKind,
  decodeCursor,
  encodeCursor,
  flattenDocs,
  loadCore,
  parseCaps,
  resourceDef,
} from "../src/index.ts";

const event = {
  id: fixtureEvent.id,
  perpetual: fixtureEvent.perpetual,
  timeZone: fixtureEdition.timeZone,
  defaultLocale: fixtureEvent.locales.defaultLocale,
  enabledLocales: fixtureEvent.locales.enabledLocales,
  editionId: fixtureEdition.id,
  dayStartsAt: "06:00",
};

/** The activities feed's flattening: the activity's translatable fields, a title in every item. */
const ACTIVITY_FIELDS = resourceDef("activities").translatable;
const flatten = (
  core: ReturnType<typeof loadCore>,
  docs: Record<string, unknown>[],
  locale: string,
  ev: typeof event,
) => flattenDocs(core, docs, ACTIVITY_FIELDS, ["title"], locale, ev);

describe("binding adapter", () => {
  it("defaults to napi and rejects unknown names", () => {
    expect(coreBindingKind({})).toBe("napi");
    expect(coreBindingKind({ ODEON_CORE_BINDING: "" })).toBe("napi");
    expect(coreBindingKind({ ODEON_CORE_BINDING: "wasm" })).toBe("wasm");
    expect(() => coreBindingKind({ ODEON_CORE_BINDING: "jni" })).toThrow();
    expect(loadCore().kind).toBe("napi");
  });

  // The wasm fallback (ODEON_CORE_BINDING=wasm) must keep giving the same answers as napi.
  it("napi and the wasm fallback give the same answers", () => {
    const [n, w] = [loadCore("napi"), loadCore("wasm")];
    expect(w.kind).toBe("wasm");
    const items = JSON.stringify(fixtureSessions);
    const chain = n.localeChain("fr-CA", "en");
    expect(w.localeChain("fr-CA", "en")).toEqual(chain);
    expect(w.flatten(items, ["title", "description"], chain)).toBe(
      n.flatten(items, ["title", "description"], chain),
    );
    expect(w.pick('{"de":"x"}', ["fr"])).toBe(n.pick('{"de":"x"}', ["fr"]));
    expect(n.pick('{"de":"x"}', ["fr"])).toBeNull();
    const q = JSON.stringify({ source: "sessions", filter: { day: "2027-07-10" }, sort: "start" });
    const ctx = JSON.stringify({ now: "2027-07-10T08:00:00Z", timeZone: "Europe/Paris" });
    expect(w.resolveQuery(q, items, ctx)).toBe(n.resolveQuery(q, items, ctx));
  });

  it("napi and wasm agree on the website functions", () => {
    const [n, w] = [loadCore("napi"), loadCore("wasm")];
    const chain = n.localeChain("fr-CA", "en");
    const hero = {
      id: "b1",
      type: "hero@1",
      props: { heading: { en: "Welcome", fr: "Bienvenue" }, link: { label: { de: "Los" } } },
    };
    const layout = JSON.stringify({
      screens: [],
      pages: [{ id: "p1", blocks: [{ id: "s1", type: "section@1", children: [hero] }] }],
    });
    const paths = JSON.stringify({ "hero@1": ["heading", "link.label"] });
    const flat = n.flattenBlocks(layout, paths, chain);
    expect(w.flattenBlocks(layout, paths, chain)).toBe(flat);
    expect(JSON.parse(flat).pages[0].blocks[0].children[0].props).toEqual({
      heading: "Bienvenue",
      link: {},
    });
    const site = JSON.stringify({ title: { en: "Fest" }, footer: { text: { fr: "Salut" } } });
    const sitePaths = ["title", "footer.text"];
    expect(JSON.parse(n.flattenPaths(site, sitePaths, chain))).toEqual({
      title: "Fest",
      footer: { text: "Salut" },
    });
    expect(w.flattenPaths(site, sitePaths, chain)).toBe(n.flattenPaths(site, sitePaths, chain));

    const fallbacks = JSON.stringify({ "section@1": "unwrap" });
    const compiled = n.compileLayout(flat, ["hero@1"], fallbacks);
    expect(w.compileLayout(flat, ["hero@1"], fallbacks)).toBe(compiled);
    expect(JSON.parse(compiled).layout.pages[0].blocks.map((b: { id: string }) => b.id)).toEqual([
      "b1",
    ]);
    expect(JSON.parse(compiled).report).toEqual([
      { blockId: "s1", from: "section@1", outcome: "unwrapped" },
    ]);

    const ev = JSON.stringify({ ...event, startsOn: "2027-07-09", endsOn: "2027-07-11" });
    const now = "2027-07-10T08:00:00Z";
    expect(w.moment(ev, now)).toBe(n.moment(ev, now));
    expect(JSON.parse(n.moment(ev, now)).moment).toBe("during");
    expect(JSON.parse(n.moment(JSON.stringify(event), now))).toEqual({ moment: "before" });
    for (const core of [n, w]) expect(() => core.moment("{}", now)).toThrow(/invalid context/);
  });
});

describe("feed cursor", () => {
  const byLengthThenBytes = (x: string, y: string) =>
    x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);

  it("encodes (epoch, xid, seq) as one decimal that sorts like the triple", () => {
    const a = encodeCursor({ epoch: 0n, xid: 999n, seq: 5n });
    const b = encodeCursor({ epoch: 0n, xid: 1000n, seq: 1n });
    const c = encodeCursor({ epoch: 0n, xid: 1000n, seq: 12n });
    expect([c, a, b].sort(byLengthThenBytes)).toEqual([a, b, c]);
    expect(decodeCursor(c)).toEqual({ epoch: 0n, xid: 1000n, seq: 12n });
    expect(decodeCursor("0")).toEqual({ epoch: 0n, xid: 0n, seq: 0n });
    for (const bad of ["", "-1", "01", "1.5", "abc", "1".repeat(61)]) {
      expect(decodeCursor(bad), bad).toBeNull();
    }
  });

  it("puts a later epoch after every position of an earlier one", () => {
    const maxXid = 2n ** 64n - 1n;
    const maxSeq = 2n ** 63n - 1n;
    const old = encodeCursor({ epoch: 0n, xid: maxXid, seq: maxSeq });
    const epoch = 1_800_000_000n;
    const older = encodeCursor({ epoch: epoch - 1n, xid: maxXid, seq: maxSeq });
    const first = encodeCursor({ epoch, xid: 0n, seq: 0n });
    const later = encodeCursor({ epoch, xid: 1n, seq: 7n });
    expect([later, first, older, old].sort(byLengthThenBytes)).toEqual([old, older, first, later]);
    expect(decodeCursor(older)).toEqual({ epoch: epoch - 1n, xid: maxXid, seq: maxSeq });
    expect(decodeCursor(later)).toEqual({ epoch, xid: 1n, seq: 7n });
  });
});

describe("flattening", () => {
  const core = loadCore();
  const byId = (items: Record<string, unknown>[]) =>
    Object.fromEntries(items.map((i) => [i.id, i]));

  it("follows locale, prefixes, then the event default", () => {
    const fr = byId(flatten(core, fixtureActivities, "fr-CA", event));
    expect(fr[fixtureActivities[0]!.id]!.title).toBe("Les coulisses du festival");
    // English only: falls back to the default locale.
    expect(fr[fixtureActivities[1]!.id]!.title).toBe("Sound engineering 101");
    // Description only in French: absent in English.
    const en = byId(flatten(core, fixtureActivities, "en", event));
    expect(en[fixtureActivities[1]!.id]).not.toHaveProperty("description");
  });

  it("never drops a required title: it falls back to another enabled locale", () => {
    const french = { id: "ac710000-0000-4000-8000-0000000000ff", title: { fr: "Les Étoiles" } };
    const en = byId(flatten(core, [french], "en", event));
    expect(en[french.id]!.title).toBe("Les Étoiles");
  });
});

describe("snapshots", () => {
  const core = loadCore();
  const base = { event, locale: "fr", caps: ["schedule@1"] };

  it("builds the default app in the current protocol, translated, named by its content", () => {
    const { name, snapshot } = buildSnapshot(core, { ...base, proto: 1 });
    const s = layoutSnapshotSchema.parse(snapshot);
    expect(name).toBe(sha256Hex(canonicalJson(snapshot)));
    expect(s.event).toEqual(event);
    expect(s.capsHash).toBe(capsHash(["schedule@1"]));
    expect(s.screens.map((x) => x.id)).toEqual([
      "home",
      "schedule",
      "lineup",
      "map",
      "news",
      "info",
    ]);
    expect(s.screens[1]!.title).toBe("Programme");
    expect(s.screens[1]!.blocks).toEqual([
      expect.objectContaining({ type: "schedule@1", variant: "list" }),
    ]);
    // Only the schedule block survives on the home screen, with its moment.
    expect(s.screens[0]!.blocks).toEqual([
      expect.objectContaining({ type: "schedule@1", moments: ["during"] }),
    ]);
    expect(s.app).toMatchObject({ homeScreenId: "home" });
    expect(s.app).not.toHaveProperty("version");
    expect(s.app!.navigation.tabs.map((t) => [t.screenId, t.icon])).toEqual([
      ["home", "home"],
      ["schedule", "calendar"],
      ["lineup", "music"],
      ["map", "map"],
    ]);
    expect(s.app!.navigation.tabs[1]!.label).toBe("Programme");
    expect(s.app!.navigation.more.map((t) => t.screenId)).toEqual(["news", "info"]);
    expect(s.killSwitches).toEqual([]);
    expect(s).not.toHaveProperty("maintenance");
    expect(buildSnapshot(core, { ...base, proto: 1 }).name).toBe(name);
  });

  it("gives a venue's default home its upcoming shows at every moment, without a countdown", () => {
    const venue = { ...event, perpetual: true as const };
    const { snapshot } = buildSnapshot(core, {
      ...base,
      event: venue,
      caps: ["schedule@1", "countdown@1"],
      proto: 1,
    });
    expect(snapshot.screens[0]!.blocks).toEqual([
      {
        id: "home-coming-up",
        type: "schedule@1",
        props: expect.objectContaining({
          query: { source: "sessions", filter: { when: "upcoming" }, sort: "start", limit: 5 },
        }),
      },
    ]);
    // Its programme is an agenda by month, where a festival's is a list by day.
    expect(snapshot.screens[1]!.blocks).toEqual([
      {
        id: "schedule-upcoming",
        type: "schedule@1",
        variant: "agenda",
        props: { query: { source: "sessions", filter: { when: "upcoming" }, sort: "start" } },
      },
    ]);
  });

  it("falls back for a client without schedule@1", () => {
    const { snapshot } = buildSnapshot(core, { ...base, caps: [], proto: 1 });
    expect(snapshot.screens.flatMap((x) => x.blocks)).toEqual([]);
    expect(snapshot.capsHash).toBe(capsHash([]));
  });

  it("applies the controls: builds of the client's platform, maintenance, kill switches", () => {
    const controls = {
      minSupportedBuild: { ios: 40, android: 7 },
      recommendedBuild: { ios: 42 },
      maintenance: { enabled: true, message: { en: "Back soon", fr: "Bientôt de retour" } },
      killSwitches: ["block:video@1", "block:schedule@1"],
      notificationsAtLaunch: "every" as const,
    };
    const ios = buildSnapshot(core, { ...base, proto: 1, controls, platform: "ios" }).snapshot;
    expect([ios.minSupportedBuild, ios.recommendedBuild]).toEqual([40, 42]);
    expect(ios.app?.notificationsAtLaunch).toBe("every");
    // `off` is said by leaving it out, so a snapshot without the question is what it always was.
    const quiet = { ...controls, notificationsAtLaunch: "off" as const };
    expect(
      buildSnapshot(core, { ...base, proto: 1, controls: quiet, platform: "ios" }).snapshot.app,
    ).not.toHaveProperty("notificationsAtLaunch");
    expect(ios.maintenance).toEqual({ message: "Bientôt de retour" });
    expect(ios.killSwitches).toEqual(["block:schedule@1", "block:video@1"]);
    // The switched-off type is left out as if the client lacked it; its hash is the client's.
    expect(ios.screens.flatMap((x) => x.blocks)).toEqual([]);
    expect(ios.capsHash).toBe(capsHash(["schedule@1"]));
    const android = buildSnapshot(core, { ...base, proto: 1, controls, platform: "android" });
    expect([android.snapshot.minSupportedBuild, android.snapshot.recommendedBuild]).toEqual([7, 0]);
    const web = buildSnapshot(core, { ...base, proto: 1, controls, platform: "web" }).snapshot;
    expect([web.minSupportedBuild, web.recommendedBuild]).toEqual([0, 0]);
  });

  it("parses the caps parameter", () => {
    expect(parseCaps(undefined)).toEqual(currentCapabilities());
    expect(parseCaps("")).toEqual([]);
    expect(parseCaps("schedule@1, lineup@2,schedule@1")).toEqual(["lineup@2", "schedule@1"]);
    expect(() => parseCaps("nope")).toThrow("invalid_caps");
  });
});
