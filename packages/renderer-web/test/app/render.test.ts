/** The app screen's shell: the document, the layouts a screen takes, links, feeds and the stylesheet. */
import {
  buttonBlock,
  collectionBlock,
  heroBlock,
  mapBlock,
  scheduleBlock,
  type StoredBlock,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { appBlockCss } from "../../src/app/blocks/index.tsx";
import { appCss } from "../../src/app/css.ts";
import { appScreenFeeds, renderAppScreen } from "../../src/app/index.ts";
import { appSnapshot, stageInput } from "./harness.ts";

const fixture = (
  definition: { fixtures: readonly { name: string; block: StoredBlock }[] },
  name: string,
) => definition.fixtures.find((f) => f.name === name)!.block;
const button = (id: string, link: Record<string, unknown>): StoredBlock =>
  ({ id, type: "button@1", props: { link } }) as StoredBlock;

describe("renderAppScreen", () => {
  it("draws a screen's blocks in a column, in a document of its own", () => {
    const out = renderAppScreen(stageInput([fixture(buttonBlock, "primary")]));
    expect(out.layout).toBe("blocks");
    expect(out.title).toBe("Golden");
    expect(out.errors).toEqual([]);
    expect(out.html).toMatch(/^<!doctype html><html lang="en"/);
    expect(out.html).toContain('data-app-layout="blocks"');
    expect(out.html).toContain('<main class="oa-screen">');
    // The app's tokens, and nothing of the website's design.
    expect(out.html).toContain("--primary:#c2185b");
    expect(out.html).toContain("--radius:20px");
    expect(out.html).toContain("ui-rounded");
    expect(out.html).not.toMatch(/class="(band|wrap|bar|colophon)\b/);
    expect(out.html).not.toContain("<link");
  });

  it("carries the rules of the blocks the screen holds, and no other block's", () => {
    const out = renderAppScreen(stageInput([fixture(buttonBlock, "primary")]));
    expect(out.html).toContain(".oa-button{");
    expect(out.html).not.toContain(".oa-schedule");
  });

  it("marks a dark palette", () => {
    const out = renderAppScreen(
      stageInput([fixture(buttonBlock, "primary")], { locale: "en", dark: true }),
    );
    expect(out.html).toMatch(/<html lang="en" class="oa-dark"/);
    expect(out.html).toContain("color-scheme:dark");
  });

  it("shows the app's empty state when nothing on the screen shows", () => {
    const none = renderAppScreen(stageInput([]));
    expect(none.layout).toBe("empty");
    expect(none.html).toContain("Nothing here right now");
    // A link that does not resolve draws no button.
    const dead = renderAppScreen(stageInput([button("b", { kind: "screen", screenId: "gone" })]));
    expect(dead.layout).toBe("empty");
    const gone = renderAppScreen({ ...stageInput([]), screenId: "nowhere" });
    expect(gone).toMatchObject({ layout: "empty", title: "" });
  });

  it("leaves out a block placed for another moment", () => {
    const block = { ...fixture(buttonBlock, "primary"), moments: ["after"] } as StoredBlock;
    const input = stageInput([]);
    input.snapshot.screens[0]!.blocks = [block as never];
    expect(renderAppScreen(input).layout).toBe("empty");
    expect(renderAppScreen({ ...input, moment: "after" }).layout).toBe("blocks");
  });

  it("says when a hero opens the screen under the bar", () => {
    const hero = renderAppScreen(
      stageInput([fixture(heroBlock, "image"), fixture(buttonBlock, "primary")]),
    );
    expect(hero.heroFirst).toBe(true);
    expect(hero.html).toContain('<main class="oa-screen oa-screen-hero">');
    // A hero of text alone sits under the title like any block.
    expect(renderAppScreen(stageInput([fixture(heroBlock, "minimal")])).heroFirst).toBe(false);
    expect(
      renderAppScreen(stageInput([fixture(buttonBlock, "primary"), fixture(heroBlock, "image")]))
        .heroFirst,
    ).toBe(false);
  });

  it("draws a schedule alone on its screen as the schedule screen, and a full map as the map", () => {
    const schedule = renderAppScreen(stageInput([fixture(scheduleBlock, "by-day")]));
    expect(schedule.layout).toBe("schedule");
    expect(schedule.html).toContain('<main class="oa-screen oa-screen-whole">');
    expect(
      renderAppScreen(
        stageInput([fixture(scheduleBlock, "by-day"), fixture(buttonBlock, "primary")]),
      ).layout,
    ).toBe("blocks");
    expect(renderAppScreen(stageInput([fixture(mapBlock, "full")])).layout).toBe("map");
    expect(renderAppScreen(stageInput([fixture(mapBlock, "default")])).layout).toBe("blocks");
  });

  it("links to a screen of the app by its path in the frame, and never to a page of the site", () => {
    const input = stageInput([
      button("to-screen", { kind: "screen", screenId: "golden", label: "Here" }),
      button("to-page", { kind: "page", pageId: "9a9e0000-0000-4000-8000-000000000001" }),
      button("to-web", { kind: "url", url: "https://example.com/x" }),
    ]);
    const { html } = renderAppScreen(input);
    expect(html).toContain('href="/screens/golden"');
    expect(html).not.toContain('data-block-id="to-page"');
    expect(html).toContain('href="https://example.com/x"');
  });

  it("reports a block that throws and draws the rest", () => {
    const input = stageInput([fixture(buttonBlock, "primary")]);
    const broken = { id: "broken", type: "schedule@1", props: { query: 3 } } as never;
    input.snapshot.screens[0]!.blocks.unshift(broken);
    const seen: unknown[] = [];
    const out = renderAppScreen({ ...input, onError: (e) => seen.push(e.blockId) });
    expect(out.html).toContain("oa-button");
    expect(out.errors.map((e) => e.blockId)).toEqual(seen);
  });
});

describe("appScreenFeeds", () => {
  it("names the feeds a screen reads: its queries, what its blocks declare, what links resolve against", () => {
    const snapshot = appSnapshot([fixture(scheduleBlock, "by-day"), fixture(mapBlock, "default")]);
    const feeds = appScreenFeeds(snapshot, "golden");
    for (const feed of [
      "media",
      "sessions",
      "places",
      "participants",
      "articles",
      "maps",
      "map-features",
    ])
      expect(feeds).toContain(feed);
    expect(appScreenFeeds(snapshot, "nowhere")).toEqual([
      "activities",
      "articles",
      "media",
      "participants",
      "places",
      "sessions",
    ]);
  });
  it("reads the forms when a block holds a form link, at any depth", () => {
    const link = { kind: "form", formId: "f0a00000-0000-4000-8000-000000000001" };
    expect(appScreenFeeds(appSnapshot([button("b", link)]), "golden")).toContain("forms");
    const list = {
      id: "l",
      type: "linkList@1",
      props: { items: [{ id: "i", link }] },
    } as StoredBlock;
    expect(appScreenFeeds(appSnapshot([list]), "golden")).toContain("forms");
    const elsewhere = button("u", { kind: "url", url: "https://example.org" });
    expect(appScreenFeeds(appSnapshot([elsewhere]), "golden")).not.toContain("forms");
  });
  it("reads a custom collection with the collections' definitions", () => {
    const snapshot = appSnapshot([fixture(collectionBlock, "default")]);
    const feeds = appScreenFeeds(snapshot, "golden");
    expect(feeds).toContain("collection:food-trucks");
    expect(feeds).toContain("collections");
  });
});

describe("the app's stylesheet", () => {
  it("uses logical properties only", () => {
    const physical =
      /(^|[;{\s])(left|right|top|bottom|width|height|min-width|max-width|min-height|max-height|margin-(left|right|top|bottom)|padding-(left|right|top|bottom)|border-(left|right|top|bottom)(-[a-z-]+)?)\s*:/;
    for (const rule of (appCss + appBlockCss()).split("}")) expect(rule).not.toMatch(physical);
    expect(appCss + appBlockCss()).not.toMatch(/text-align:\s*(left|right)/);
  });
});
