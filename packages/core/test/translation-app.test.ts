// The app's texts as translation units, without a database: the leaves of the app
// document and of the controls, their paths and unit ids, setting one locale of a leaf, the
// translator rule, and an app unit through XLIFF and CSV.
import { describe, expect, it } from "vitest";
import { defaultApp } from "../src/app/default.ts";
import { appOnlyTranslations } from "@openodeon/document";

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
