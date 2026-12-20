// The website model on the Rust core: compileSite and its steps, the pre-pass with a test-only
// schedule@2, app snapshots and the preview's input.
import {
  canonicalJson,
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
import { buildSnapshot, loadCore } from "../src/index.ts";
import {
  compileSite,
  fallbackTable,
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
});

describe("app snapshots", () => {
  const fixedEvent = { ...event, dayStartsAt: "06:00" };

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
});
