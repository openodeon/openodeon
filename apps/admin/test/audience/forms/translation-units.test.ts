/**
 * The translation view's names for the website's units: the block, the list
 * item's position, the form field and choice, the site document's menu, and where each is edited.
 */
import type { TranslationUnit } from "@openodeon/sdk";
import { describe, expect, it } from "vitest";
import {
  appUnitGroup,
  siteUnitInfo,
  type SiteDocs,
} from "../../../src/routes/translation-site.tsx";

const t = ((m: { message?: string; id: string }, v: Record<string, unknown> = {}) =>
  (m.message ?? m.id).replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]))) as never;
const label = (l: { message?: string; text?: string; id?: string }) =>
  l.text ?? l.message ?? l.id ?? "";

const unit = (entityType: string, entityId: string, field: string): TranslationUnit =>
  ({ entityType, entityId, field, locale: "fr", context: {} }) as unknown as TranslationUnit;

const docs: SiteDocs = {
  pages: new Map([
    [
      "p1",
      {
        id: "p1",
        title: { en: "Home" },
        blocks: [
          {
            id: "gal",
            type: "image@1",
            props: { items: [{ id: "i1" }, { id: "i2", caption: { en: "Stage" } }] },
          },
          {
            id: "sec",
            type: "section@1",
            props: {},
            children: [{ id: "h", type: "hero@1", props: {} }],
          },
        ],
      },
    ],
  ]),
  forms: new Map([
    [
      "f1",
      {
        id: "f1",
        fields: [
          {
            key: "topic",
            label: { en: "Topic" },
            options: [{ value: "press", label: { en: "Press" } }],
          },
        ],
      },
    ],
  ]),
  site: { navigation: [{ id: "n1" }, { id: "n2", children: [{ id: "c1" }] }] },
};
const base = "/o/org/e/fest/ed/ed1";

describe("names of website units", () => {
  it("names a list item inside a block by its position, and opens the block", () => {
    const info = siteUnitInfo(
      t,
      label as never,
      unit("page", "p1", "blocks:gal:items:i2:caption"),
      docs,
      base,
      ["en"],
    );
    expect(info.steps[0]).toBe("Images");
    expect(info.steps[1]).toMatch(/, item 2$/);
    expect(info.to).toBe(`${base}/site/pages/p1`);
    expect(info.search).toEqual({ block: "gal", locale: "fr" });
  });

  it("finds a block inside a section", () => {
    const info = siteUnitInfo(
      t,
      label as never,
      unit("page", "p1", "blocks:h:heading"),
      docs,
      base,
      ["en"],
    );
    expect(info.steps).toEqual(["Hero"]);
  });

  it("says when the block is gone", () => {
    const info = siteUnitInfo(
      t,
      label as never,
      unit("page", "p1", "blocks:zz:heading"),
      docs,
      base,
      ["en"],
    );
    expect(info.steps).toEqual(["A block removed since"]);
  });

  it("names a form's field and choice by their labels", () => {
    const info = siteUnitInfo(
      t,
      label as never,
      unit("form", "f1", "fields:topic:options:press:label"),
      docs,
      base,
      ["en"],
    );
    expect(info.steps).toEqual(["Field “Topic”", "Choice “Press”"]);
    expect(info.to).toBe(`${base}/forms/f1`);
  });

  it("names the menu's items and opens the navigation screen", () => {
    const info = siteUnitInfo(
      t,
      label as never,
      unit("site", "s", "navigation:n2:children:c1:label"),
      docs,
      base,
      ["en"],
    );
    expect(info.steps).toEqual(["Menu, item 2", expect.stringMatching(/, item 1$/)]);
    expect(info.to).toBe(`${base}/site/navigation`);
    const title = siteUnitInfo(t, label as never, unit("site", "s", "title"), docs, base, ["en"]);
    expect(title).toEqual({ steps: [], to: `${base}/site/settings` });
  });
});

describe("names of app units", () => {
  const app: SiteDocs = {
    ...docs,
    app: {
      id: "a1",
      screens: [
        {
          id: "home",
          title: { en: "Home" },
          blocks: [
            { id: "cards", type: "cards@1", props: { items: [{ id: "c1" }, { id: "c2" }] } },
          ],
        },
      ],
      tabs: [{ id: "t1", screenId: "home", icon: "home" }],
      more: [{ id: "m1", screenId: "home", icon: "info", label: { en: "About" } }],
    },
  };
  const info = (type: string, field: string) =>
    siteUnitInfo(t, label as never, unit(type, "a1", field), app, base, ["en"]);
  const group = (type: string, field: string) =>
    appUnitGroup(t, unit(type, "a1", field), app, ["en"]);

  it("opens the screens editor at the screen and the block, in the unit's language", () => {
    expect(info("app", "screens:home:title")).toEqual({
      steps: [],
      to: `${base}/app/screens`,
      search: { screen: "home", locale: "fr" },
    });
    const item = info("app", "screens:home:blocks:cards:items:c2:heading");
    expect(item.steps[0]).toBe("Cards");
    expect(item.steps[1]).toMatch(/, item 2$/);
    expect(item.search).toEqual({ screen: "home", block: "cards", locale: "fr" });
    expect(info("app", "screens:home:blocks:gone:heading").steps).toEqual([
      "A block removed since",
    ]);
  });

  it("names a tab by its label or its screen's title, the name and the maintenance message", () => {
    expect(info("app", "tabs:t1:label")).toEqual({
      steps: ["Tab “Home”"],
      to: `${base}/app/navigation`,
    });
    expect(info("app", "more:m1:label").steps).toEqual(["More tab, “About”"]);
    expect(info("app", "name")).toEqual({ steps: [], to: `${base}/app/theme` });
    expect(info("app_controls", "maintenance:message")).toEqual({
      steps: [],
      to: `${base}/app/operations`,
    });
  });

  it("groups the app's units by screen, navigation and name", () => {
    expect(group("app", "screens:home:title")).toEqual({
      key: "screen:home",
      label: "Screen “Home”",
    });
    expect(group("app", "screens:home:blocks:cards:heading")!.key).toBe("screen:home");
    expect(group("app", "screens:gone:title")!.label).toBe("A screen removed since");
    expect(group("app", "tabs:t1:label")).toEqual({ key: "navigation", label: "Navigation" });
    expect(group("app", "more:m1:label")!.key).toBe("navigation");
    expect(group("app", "name")).toEqual({ key: "name", label: "App name" });
    expect(group("app_controls", "maintenance:message")).toBeNull();
    expect(group("page", "title")).toBeNull();
  });
});
