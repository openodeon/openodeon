import { describe, expect, it } from "vitest";
import {
  App,
  APP_COLOR_PRESETS,
  appCapabilities,
  appContrastIssues,
  AppControls,
  appVersionBodySchema,
  blockRegistry,
  currentCapabilities,
  defaultAppControls,
  fixtureApp,
  killedBlockTypes,
  killSwitchSchema,
} from "../src/index.ts";

describe("the app document", () => {
  it("tabs, More entries and the home screen name its screens, each once", () => {
    const bad = (changes: Partial<App>) => App.schema.safeParse({ ...fixtureApp, ...changes });
    expect(bad({ homeScreenId: "nowhere" }).success).toBe(false);
    expect(bad({ tabs: [{ id: "x", screenId: "nowhere", icon: "home" }] }).success).toBe(false);
    expect(bad({ more: [{ id: "again", screenId: "home", icon: "home" }] }).success).toBe(false);
    expect(bad({ more: [{ id: "home", screenId: "faq", icon: "home" }] }).success).toBe(false);
    expect(bad({ tabs: [] }).success).toBe(false);
    const six = Array.from({ length: 6 }, (_, i) => ({
      id: `t${i}`,
      screenId: "home",
      icon: "home" as const,
    }));
    expect(bad({ tabs: six }).success).toBe(false);
    const twice = [fixtureApp.screens[0]!, fixtureApp.screens[0]!];
    expect(bad({ screens: twice, tabs: [fixtureApp.tabs[0]!], more: [] }).success).toBe(false);
    // A screen in no tab is allowed.
    expect(bad({ more: [] }).success).toBe(true);
  });

  it("a screen's blocks link to screens, never to a page of the website", () => {
    const withLink = (link: unknown) => {
      const blocks = [{ id: "go", type: "button@1", props: { link } }];
      const [first, ...rest] = fixtureApp.screens;
      return App.schema.safeParse({ ...fixtureApp, screens: [{ ...first!, blocks }, ...rest] });
    };
    const page = { kind: "page", pageId: "9a9e0000-0000-4000-8000-000000000001" };
    expect(withLink({ kind: "screen", screenId: "faq" }).success).toBe(true);
    expect(withLink({ kind: "url", url: "https://festival.example" }).success).toBe(true);
    expect(withLink(page).success).toBe(false);
    const cards = {
      id: "cards",
      type: "cards@1",
      props: { items: [{ id: "a", link: page }] },
    };
    const [first, ...rest] = fixtureApp.screens;
    expect(
      App.schema.safeParse({ ...fixtureApp, screens: [{ ...first!, blocks: [cards] }, ...rest] })
        .success,
    ).toBe(false);
  });

  it("a screen is a flat list of blocks of the app surface", () => {
    const withBlocks = (blocks: unknown[]) => {
      const [first, ...rest] = fixtureApp.screens;
      return App.schema.safeParse({ ...fixtureApp, screens: [{ ...first!, blocks }, ...rest] });
    };
    const text = { id: "text", type: "richText@1", props: {} };
    expect(withBlocks([text]).success).toBe(true);
    const section = withBlocks([{ id: "group", type: "section@1", props: {}, children: [text] }]);
    expect(section.error?.issues.map((i) => i.message)).toContain("block_not_on_surface");
    const embed = { id: "frame", type: "embed@1", props: { url: "https://festival.example/x" } };
    expect(withBlocks([embed]).success).toBe(false);
  });

  it("a version body holds the document and the app catalog's overrides", () => {
    const body = { schemaVersion: 1, app: fixtureApp, strings: { fr: { "app.tab.more": "Plus" } } };
    expect(appVersionBodySchema.parse(body)).toEqual(body);
  });

  it("contrast is checked on the one palette", () => {
    expect(appContrastIssues(fixtureApp.theme)).toEqual([]);
    const issues = appContrastIssues({ colors: { text: "#777777", background: "#888888" } });
    expect(issues).toEqual([expect.objectContaining({ text: "text", on: "background" })]);
  });

  it("each color preset passes the contrast check", () => {
    for (const colors of Object.values(APP_COLOR_PRESETS)) {
      expect(appContrastIssues({ colors })).toEqual([]);
    }
  });
});

describe("controls", () => {
  it("kill switches name a block type", () => {
    expect(killSwitchSchema.safeParse("block:schedule@1").success).toBe(true);
    expect(killSwitchSchema.safeParse("feature:favorites").success).toBe(false);
    expect(killSwitchSchema.safeParse("block:schedule").success).toBe(false);
    expect(killedBlockTypes(["block:hero@1", "block:schedule@2"])).toEqual([
      "hero@1",
      "schedule@2",
    ]);
  });

  it("the default controls change nothing and are valid", () => {
    expect(AppControls.parse(defaultAppControls())).toEqual(defaultAppControls());
    const dup = { ...defaultAppControls(), killSwitches: ["block:hero@1", "block:hero@1"] };
    expect(AppControls.safeParse(dup).success).toBe(false);
  });
});

describe("app capabilities", () => {
  it("lists the block types defined for the app surface", () => {
    const app = appCapabilities();
    expect(app).toEqual(
      currentCapabilities().filter((t) => blockRegistry.get(t)!.surfaces.includes("app")),
    );
    expect(app).not.toContain("embed@1");
    expect(app).not.toContain("section@1");
    expect(app).toContain("form@1");
    expect(app).toContain("schedule@1");
  });
});
