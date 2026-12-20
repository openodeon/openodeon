import { describe, expect, it } from "vitest";
import { App, fixtureApp } from "../src/index.ts";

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
});
