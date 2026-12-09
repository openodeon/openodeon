// The app's texts as translation units, without a database: the leaves of the app
// document and of the controls, their paths and unit ids, setting one locale of a leaf, the
// translator rule, and an app unit through XLIFF and CSV.
import { defaultAppControls } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { formatUnitId, parseUnitId, parseXliff, toCsv, toXliff } from "../src/index.ts";
import { defaultApp } from "../src/app/default.ts";
import {
  appLeafInfos,
  appLeaves,
  appOnlyTranslations,
  controlsLeafInfos,
  controlsOnlyTranslations,
  setAppLeaf,
  setControlsLeaf,
} from "@openodeon/document";
import { parseCsvImport } from "../src/translation/exchange.ts";
import type { TranslationUnit } from "../src/translation/view.ts";

const ID = "7a2e2d8e-5a1b-4c7d-9e2f-0a1b2c3d4e5f";

type Json = Record<string, any>;
const app = (): Json => ({
  ...defaultApp({ perpetual: false, enabledLocales: ["en", "fr"] }),
  name: { en: "Fest" },
  tabs: [
    { id: "home", screenId: "home", icon: "home", label: { en: "Start" } },
    { id: "schedule", screenId: "schedule", icon: "calendar" },
  ],
  more: [{ id: "info", screenId: "info", icon: "info", label: { en: "About", fr: "À propos" } }],
});

describe("app document leaves", () => {
  it("names each leaf by its path: the name, each screen with its blocks, then navigation", () => {
    const leaves = appLeafInfos(app());
    expect(leaves.map((l) => l.path)).toEqual([
      "name",
      "screens:home:title",
      "screens:home:blocks:home-countdown:heading",
      "screens:home:blocks:home-up-next:heading",
      "screens:home:blocks:home-news:heading",
      "screens:schedule:title",
      "screens:lineup:title",
      "screens:map:title",
      "screens:news:title",
      "screens:info:title",
      "screens:info:blocks:partners:heading",
      "tabs:home:label",
      "more:info:label",
    ]);
    expect(Object.keys(appLeaves(app()))).toEqual(leaves.map((l) => l.path));
    expect(leaves[0]).toMatchObject({ kind: "text", labelId: "field.app.name.label" });
    expect(leaves[1]!.value).toEqual({ en: "Home", fr: expect.any(String) });
    for (const l of leaves) {
      const a = { entityType: "app", entityId: ID, field: l.path };
      expect(parseUnitId(formatUnitId(a))).toEqual(a);
    }
    const c = { entityType: "app_controls", entityId: ID, field: "maintenance:message" };
    expect(parseUnitId(formatUnitId(c))).toEqual(c);
  });

  it("sets one locale of a leaf where its path says, and nothing else", () => {
    const doc = app();
    expect(setAppLeaf(doc, "screens:home:blocks:home-news:heading", "fr", "Infos")).toBe(true);
    expect(setAppLeaf(doc, "tabs:home:label", "fr", "Début")).toBe(true);
    expect(setAppLeaf(doc, "more:info:label", "fr", undefined)).toBe(true);
    expect(setAppLeaf(doc, "screens:nope:title", "fr", "x")).toBe(false);
    expect(setAppLeaf(doc, "theme", "fr", "x")).toBe(false);
    expect(doc.screens[0].blocks[2].props.heading.fr).toBe("Infos");
    expect(doc.tabs[0].label).toEqual({ en: "Start", fr: "Début" });
    expect(doc.more[0].label).toEqual({ en: "About" });
    expect(appOnlyTranslations(app(), doc, "en")).toBe(true);
    expect(appOnlyTranslations(app(), doc, "fr")).toBe(false);
  });

  it("the translator rule: only leaves outside the source locale may change", () => {
    const title = app();
    title.screens[0].title.en = "Today";
    expect(appOnlyTranslations(app(), title, "en")).toBe(false);
    const moved = app();
    moved.screens[0].blocks.reverse();
    expect(appOnlyTranslations(app(), moved, "en")).toBe(false);
    const icon = app();
    icon.tabs[1].icon = "star";
    expect(appOnlyTranslations(app(), icon, "en")).toBe(false);
    const props = app();
    props.screens[0].blocks[2].props.query.limit = 9;
    expect(appOnlyTranslations(app(), props, "en")).toBe(false);
  });
});

describe("the controls' maintenance message", () => {
  it("is the one leaf, bounded at 2000 characters", () => {
    const controls = {
      ...defaultAppControls(),
      maintenance: { enabled: true, message: { en: "Back soon." } },
    };
    expect(controlsLeafInfos(controls)).toEqual([
      {
        path: "maintenance:message",
        value: { en: "Back soon." },
        kind: "text",
        labelId: "field.appMaintenance.message.label",
        maxLength: 2000,
      },
    ]);
    const next = structuredClone(controls) as Json;
    expect(setControlsLeaf(next, "maintenance:message", "fr", "Bientôt.")).toBe(true);
    expect(controlsOnlyTranslations(controls, next, "en")).toBe(true);
    next.maintenance.enabled = false;
    expect(controlsOnlyTranslations(controls, next, "en")).toBe(false);
    expect(controlsLeafInfos(defaultAppControls())).toEqual([]);
  });
});

function unit(over: Partial<TranslationUnit>): TranslationUnit {
  return {
    id: "",
    entityType: "app",
    entityId: ID,
    field: "",
    sourceLocale: "en",
    locale: "fr",
    state: "missing",
    source: "",
    sourceHash: "h",
    target: null,
    context: {
      entityLabel: "Fest",
      fieldLabelId: null,
      fieldTitle: null,
      kind: "text",
      maxBytes: 65_536,
      maxLength: null,
    },
    glossary: [],
    ...over,
  };
}

describe("exchange", () => {
  it("an app unit and the maintenance message go through XLIFF and CSV as any path unit", () => {
    const heading = unit({
      id: `app:${ID}:screens:home:blocks:home-news:heading`,
      field: "screens:home:blocks:home-news:heading",
      source: "Latest news",
    });
    const message = unit({
      id: `app_controls:${ID}:maintenance:message`,
      entityType: "app_controls",
      field: "maintenance:message",
      state: "outdated",
      source: "Back soon.",
      target: "Bientôt.",
    });
    const xml = toXliff("en", "fr", [heading, message]);
    expect(xml).toContain(`<file id="app.${ID}"`);
    expect(xml).toContain(`<file id="app_controls.${ID}"`);
    expect(parseXliff(xml).units).toEqual([
      { id: heading.id, source: "Latest news", target: null },
      { id: message.id, source: "Back soon.", target: "Bientôt." },
    ]);
    const back = parseCsvImport(toCsv([heading, message]), "fr");
    expect(back.units.map((u) => [u.id, u.source, u.target])).toEqual([
      [heading.id, "Latest news", ""],
      [message.id, "Back soon.", "Bientôt."],
    ]);
  });
});
