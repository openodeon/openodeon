// The website model on the Rust core: compileSite and its steps, the pre-pass with a test-only
// schedule@2, app snapshots and the preview's input.
import {
  canonicalJson,
  capsHash,
  currentCapabilities,
  fixtureEdition,
  fixtureEvent,
  fixtureApp,
  fixturePages,
  fixtureSite,
  fixtureSiteSnapshot,
  layoutSnapshotSchema,
  type LayoutSnapshot,
  type Page,
  type SiteVersionBody,
  type StoredBlock,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { buildSnapshot, loadCore, ServiceError } from "../src/index.ts";
import {
  compileSite,
  fallbackTable,
  previewInput,
  versionInput,
  type CompileSiteInput,
} from "@openodeon/document";

const core = loadCore();

const event = {
  id: fixtureEvent.id,
  perpetual: fixtureEvent.perpetual,
  timeZone: fixtureEdition.timeZone,
  defaultLocale: fixtureEvent.locales.defaultLocale,
  enabledLocales: fixtureEvent.locales.enabledLocales,
  editionId: fixtureEdition.id,
  dayStartsAt: fixtureEdition.dayStartsAt!,
};
const webEvent = { ...event, startsOn: fixtureEdition.startsOn, endsOn: fixtureEdition.endsOn };

const body: SiteVersionBody = {
  schemaVersion: 1,
  site: fixtureSite,
  pages: fixturePages,
  strings: { site: { fr: { "site.nav.menu": "Menu" }, en: { "site.nav.menu": "Open" } } },
};

const web = (o: Partial<CompileSiteInput> = {}): CompileSiteInput => ({
  ...versionInput(3, body, {
    surface: "web",
    locale: "fr",
    caps: currentCapabilities(),
    proto: 1,
    event: webEvent,
    minSupportedBuild: 1,
    recommendedBuild: 1,
  }),
  ...o,
});

const pageOf = (blocks: StoredBlock[], o: Partial<Page> = {}): Page => ({
  ...fixturePages[1]!,
  blocks: blocks as Page["blocks"],
  ...o,
});
const one = (blocks: StoredBlock[], o: Partial<CompileSiteInput> = {}) => {
  const page = pageOf(blocks);
  const input = web({
    site: { version: 1, doc: { ...fixtureSite, homePageId: page.id }, pages: [page] },
    ...o,
  });
  return (compileSite(core, input).snapshot as LayoutSnapshot).pages![0]!.blocks;
};

describe("compileSite", () => {
  it("compiles the fixture site to the fixture web snapshot, with napi and with wasm", () => {
    const napi = compileSite(core, web());
    expect(JSON.parse(canonicalJson(napi.snapshot))).toEqual(
      JSON.parse(canonicalJson(fixtureSiteSnapshot)),
    );
    layoutSnapshotSchema.parse(napi.snapshot);
    const wasm = compileSite(loadCore("wasm"), web());
    expect(canonicalJson(wasm.snapshot)).toBe(canonicalJson(napi.snapshot));
    expect(wasm.name).toBe(napi.name);
  });

  it("gives every page its slug in each enabled locale through the fallback chain", () => {
    const s = compileSite(core, web({ locale: "en" })).snapshot as LayoutSnapshot;
    expect(s.pages!.map((p) => [p.slug, p.slugs])).toEqual([
      ["practical-info", { en: "practical-info", fr: "infos-pratiques" }],
      ["legal", { en: "legal", fr: "legal" }],
    ]);
    expect(s.site!.title).toBe("Demo Festival");
    expect(s.strings).toEqual({ "site.nav.menu": "Open" });
    // A regional locale takes its language's overrides and texts.
    const ca = compileSite(core, web({ locale: "fr-CA" })).snapshot as LayoutSnapshot;
    expect(ca.strings).toEqual({ "site.nav.menu": "Menu" });
    expect(ca.site!.title).toBe("Festival démo");
  });

  it("takes a required text from the event's other locales when the chain holds none", () => {
    const page = pageOf([], { title: { fr: "Mentions" }, slug: { fr: "mentions" } });
    const s = compileSite(
      core,
      web({
        locale: "en",
        site: {
          version: 1,
          doc: { ...fixtureSite, homePageId: page.id, title: { fr: "Festival" } },
          pages: [page],
        },
      }),
    ).snapshot as LayoutSnapshot;
    expect(s.site!.title).toBe("Festival");
    expect(s.pages![0]).toMatchObject({
      title: "Mentions",
      slug: "mentions",
      slugs: { en: "mentions", fr: "mentions" },
    });
  });

  it("leaves out blocks whose type is not defined for the surface", () => {
    const blocks: StoredBlock[] = [
      { id: "both", type: "richText@1", props: {} },
      { id: "timed", type: "richText@1", props: {}, moments: ["during"] },
      {
        id: "sec",
        type: "section@1",
        props: {},
        children: [{ id: "child", type: "richText@1", props: {} }],
      },
    ];
    expect(one(blocks)).toEqual([
      { id: "both", type: "richText@1", props: {} },
      { id: "timed", type: "richText@1", props: {}, moments: ["during"] },
      {
        id: "sec",
        type: "section@1",
        props: {},
        children: [{ id: "child", type: "richText@1", props: {} }],
      },
    ]);
    // `embed@1` is a web block: an app screen never holds it.
    const app = compileSite(core, {
      surface: "app",
      locale: "en",
      caps: currentCapabilities(),
      proto: 1,
      event,
      app: {
        doc: {
          ...fixtureApp,
          screens: [
            {
              id: "home",
              title: { en: "Home" },
              blocks: [
                { id: "e", type: "embed@1", props: { url: "https://example.com/x" } },
                { id: "t", type: "richText@1", props: { body: { en: "Hello", fr: "Bonjour" } } },
              ],
            },
          ],
          tabs: [{ id: "home", screenId: "home", icon: "home" }],
          more: [],
        },
      },
    }).snapshot as LayoutSnapshot;
    expect(app.screens[0]!.blocks).toEqual([
      { id: "t", type: "richText@1", props: { body: "Hello" } },
    ]);
    expect(app).not.toHaveProperty("pages");
    expect(app).not.toHaveProperty("site");
  });

  it("lists the other editions its blocks name, on a page and on a screen alike", () => {
    const past = "0e000000-0000-4000-8000-000000002025";
    const older = "0e000000-0000-4000-8000-000000002024";
    const gone = "0e000000-0000-4000-8000-000000002000";
    const lineup = (id: string, edition?: string): StoredBlock => ({
      id,
      type: "lineup@1",
      props: { query: { source: "participants", sort: "rank", ...(edition ? { edition } : {}) } },
    });
    const blocks = [
      lineup("now"),
      lineup("same", fixtureEdition.id),
      {
        id: "sec",
        type: "section@1",
        props: {},
        children: [lineup("then", past)],
      },
      lineup("lost", gone),
    ];
    const texts = {
      editions: {
        [past]: {
          name: { en: "Fest 2025", fr: "Fest 2025 (fr)" },
          timeZone: "Europe/London",
          dayStartsAt: "06:00",
          startsOn: "2025-07-04",
          endsOn: "2025-07-06",
        },
        // Named by no block: not listed.
        [older]: { timeZone: "Europe/Paris", dayStartsAt: "00:00" },
      },
    };
    const page = pageOf(blocks);
    const snapshot = compileSite(
      core,
      web({
        site: { version: 1, doc: { ...fixtureSite, homePageId: page.id }, pages: [page] },
        texts,
      }),
    ).snapshot as LayoutSnapshot;
    // An edition the event does not hold is not listed: its block stays, and renders nothing.
    expect(snapshot.event.editions).toEqual({
      [past]: {
        name: "Fest 2025 (fr)",
        timeZone: "Europe/London",
        dayStartsAt: "06:00",
        startsOn: "2025-07-04",
        endsOn: "2025-07-06",
      },
    });
    expect(snapshot.pages![0]!.blocks.map((b) => b.id)).toEqual(["now", "same", "sec", "lost"]);
    expect(compileSite(core, web()).snapshot.event).not.toHaveProperty("editions");

    // A screen of the app is compiled as a page is: the block stays, the edition is listed.
    const app = compileSite(core, {
      surface: "app",
      locale: "en",
      caps: currentCapabilities(),
      proto: 1,
      event,
      texts,
      app: {
        doc: {
          ...fixtureApp,
          screens: [
            {
              id: "home",
              title: { en: "Home" },
              blocks: [lineup("now"), lineup("then", past), lineup("lost", gone)],
            },
          ],
          tabs: [{ id: "home", screenId: "home", icon: "home" }],
          more: [],
        },
      },
    }).snapshot as LayoutSnapshot;
    expect(app.screens[0]!.blocks.map((b) => b.id)).toEqual(["now", "then", "lost"]);
    expect(app.event.editions).toEqual({
      [past]: {
        name: "Fest 2025",
        timeZone: "Europe/London",
        dayStartsAt: "06:00",
        startsOn: "2025-07-04",
        endsOn: "2025-07-06",
      },
    });
  });

  it("flattens through the chain and leaves out a value no locale of it holds", () => {
    const blocks: StoredBlock[] = [
      {
        id: "t",
        type: "richText@1",
        props: { heading: { de: "Nur Deutsch" }, body: { en: "Body", fr: "Corps" } },
      },
    ];
    expect(one(blocks)[0]!.props).toEqual({ body: "Corps" });
    expect(one(blocks, { locale: "es" })[0]!.props).toEqual({ body: "Body" });
  });

  it("unwraps a section and hides a block for a client without them", () => {
    const blocks: StoredBlock[] = [
      {
        id: "sec",
        type: "section@1",
        variant: "columns",
        props: {},
        children: [
          { id: "a", type: "richText@1", props: {} },
          { id: "h", type: "hero@1", props: {} },
        ],
      },
      { id: "b", type: "hero@1", variant: "poster", props: {} },
    ];
    expect(fallbackTable()).toMatchObject({ "section@1": "unwrap", "hero@1": null });
    expect(one(blocks, { caps: ["richText@1"] })).toEqual([
      { id: "a", type: "richText@1", props: {} },
    ]);
    expect(one(blocks, { caps: ["hero@1", "section@1"] }).map((b) => b.id)).toEqual(["sec", "b"]);
  });

  it("needs a home page that is one of the pages", () => {
    const fails = (doc: typeof fixtureSite) => {
      try {
        compileSite(core, web({ site: { version: 1, doc, pages: fixturePages } }));
      } catch (err) {
        return (err as ServiceError).code;
      }
      return null;
    };
    const { homePageId: _home, ...without } = fixtureSite;
    expect(fails(without)).toBe("home_page_missing");
    expect(fails({ ...fixtureSite, homePageId: fixtureEdition.id })).toBe("home_page_missing");
    expect(fails(fixtureSite)).toBeNull();
  });
});

describe("app snapshots", () => {
  const CLIENTS: [string, string[]][] = [
    ["fr", ["schedule@1"]],
    ["en", currentCapabilities()],
    ["de-AT", ["schedule@1"]],
    ["en", []],
  ];
  const fixedEvent = { ...event, dayStartsAt: "06:00" };

  it("keep their names when a live version has no app overrides", () => {
    for (const [locale, caps] of CLIENTS) {
      const { name } = buildSnapshot(core, { event: fixedEvent, locale, caps, proto: 1 });
      expect(
        buildSnapshot(core, {
          event: fixedEvent,
          locale,
          caps,
          proto: 1,
          live: { version: 1, body },
        }).name,
      ).toBe(name);
    }
  });

  it("carry the app catalog's overrides of the live app version, never the site's", () => {
    const s = buildSnapshot(core, {
      event: fixedEvent,
      locale: "fr-CA",
      caps: ["schedule@1"],
      proto: 1,
      live: { version: 2, body },
      app: {
        version: 1,
        doc: fixtureApp,
        strings: { fr: { "app.tab.more": "Encore" }, en: { "app.tab.more": "Extra" } },
      },
    }).snapshot as LayoutSnapshot;
    expect(s.strings).toEqual({ "app.tab.more": "Encore" });
    expect(s.screens[0]!.title).toBe("Programme");
    expect(s).not.toHaveProperty("pages");
  });

  it("a web snapshot needs a live version", () => {
    expect(() =>
      buildSnapshot(core, { event: fixedEvent, locale: "fr", caps: [], proto: 1, surface: "web" }),
    ).toThrow("site_not_published");
    const s = buildSnapshot(core, {
      event: webEvent,
      locale: "fr",
      caps: currentCapabilities(),
      proto: 1,
      surface: "web",
      live: { version: 3, body },
    }).snapshot as LayoutSnapshot;
    expect(s.screens).toEqual([]);
    expect(s.site!.version).toBe(3);
    expect(s.capsHash).toBe(capsHash(currentCapabilities()));
  });
});

describe("previewInput", () => {
  const docs = {
    site: { ...fixtureSite, id: "x", eventId: fixtureEvent.id, liveVersion: 4, updatedAt: "t" },
    pages: [
      { ...fixturePages[1]!, eventId: fixtureEvent.id, updatedAt: "t", createdAt: "t" },
      { ...fixturePages[0]!, status: "draft" as const },
    ],
    strings: { fr: { "site.nav.menu": "Menu" } },
    event: fixtureEvent,
    edition: fixtureEdition,
    locale: "fr",
    now: "2027-01-01T00:00:00Z",
  };

  it("shapes API documents: pages in order, drafts marked, the next version number", () => {
    const input = previewInput(docs);
    expect(input.event).toEqual(webEvent);
    expect(input.site!.version).toBe(5);
    expect(input.site!.doc).toEqual(fixtureSite);
    expect(input.site!.pages.map((p) => [p.id, p.draft])).toEqual([
      [fixturePages[0]!.id, true],
      [fixturePages[1]!.id, undefined],
    ]);
    expect(input.site!.pages[1]).not.toHaveProperty("updatedAt");
    const s = compileSite(core, input).snapshot as LayoutSnapshot;
    expect(s.pages!.map((p) => p.draft)).toEqual([true, undefined]);
    expect(s.strings).toEqual({ "site.nav.menu": "Menu" });
    expect(previewInput({ ...docs, site: fixtureSite }).site!.version).toBe(1);
  });

  it("compiles one page whole and the others without their blocks", () => {
    const whole = compileSite(core, previewInput(docs)).snapshot as LayoutSnapshot;
    const only = compileSite(core, previewInput({ ...docs, page: fixturePages[1]!.id }))
      .snapshot as LayoutSnapshot;
    expect(only.pages![0]!.blocks).toEqual([]);
    expect(only.pages![1]).toEqual(whole.pages![1]);
    expect({ ...only.pages![0], blocks: whole.pages![0]!.blocks }).toEqual(whole.pages![0]);
    expect(only.navigation).toEqual(whole.navigation);
  });
});
