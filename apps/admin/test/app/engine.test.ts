/**
 * The app preview in Node with the wasm binding: the draft compiled as an app snapshot,
 * one screen drawn by the app screen renderer with the app's tokens and words, web-only and
 * switched-off block types left out as on phones.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
// The browser glue itself (the package's Node entry reads its file through `import.meta.url`).
import * as wasm from "../../../../crates/bindings-wasm/pkg/core.js";
import { fixtureEdition, fixtureEvent, PROTOCOL } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { previewCore, type CoreModule } from "../../src/editor/preview/core.ts";
import { PreviewEngine } from "../../src/editor/preview/engine.ts";

wasm.initSync({
  module: readFileSync(join(process.cwd(), "../../crates/bindings-wasm/pkg/core_bg.wasm")),
});

const NOW = new Date("2027-07-10T12:00:00Z");

const app = {
  homeScreenId: "home",
  screens: [
    {
      id: "home",
      title: { en: "Home", fr: "Accueil" },
      blocks: [
        {
          id: "h1",
          type: "hero@1",
          variant: "minimal",
          props: { heading: { en: "Gates open at noon" } },
        },
        { id: "w1", type: "embed@1", props: { url: "https://example.com/x" } },
      ],
    },
    { id: "faq", title: { en: "Questions" }, blocks: [] },
  ],
  tabs: [{ id: "t1", screenId: "home", icon: "home" }],
  more: [{ id: "m1", screenId: "faq", icon: "question", label: { en: "Help" } }],
  theme: {
    colors: { background: "#0b0b0c", text: "#eeeeee" },
    density: "compact",
    fontDesign: "rounded",
    motion: "full",
  },
};

function engine() {
  return new PreviewEngine({
    core: previewCore(wasm as unknown as CoreModule),
    event: fixtureEvent,
    edition: fixtureEdition,
    assets: { base: "/admin/assets/site/", css: "site.css", fonts: {} },
    fetchFeed: async (feed) =>
      JSON.stringify({
        proto: PROTOCOL.current,
        collection: feed,
        cursor: "c1",
        upserts: [],
        tombstones: [],
      }),
  });
}

describe("the app preview", () => {
  it("compiles the draft as an app snapshot and draws one screen as the app lays it out", async () => {
    const e = engine();
    await e.prepare();
    const out = await e.renderApp({
      app: app as never,
      screenId: "home",
      locale: "fr",
      moment: "during",
      now: NOW,
    });
    expect(out.screen?.title).toBe("Accueil");
    expect(out.app.app!.navigation.more[0]!.label).toBe("Help");
    expect(out.html).toContain('data-block-id="h1"');
    expect(out.html).not.toContain('data-block-id="w1"');
    expect(out.html).toContain("Gates open at noon");
    // The app's tokens: the palette, a dark one here, the rounded design, compact spacing.
    expect(out.html).toContain("--bg:#0b0b0c");
    expect(out.html).toContain('class="oa-dark"');
    expect(out.html).toContain("ui-rounded");
    expect(out.html).toContain("--d:0.8");
    expect(out.tokens).toMatchObject({ dark: true, density: 0.8, radius: 12 });
    // None of the website's chrome or stylesheet.
    expect(out.html).not.toContain("site.css");
    expect(out.html).not.toContain("colophon");
    expect(out.layout).toBe("blocks");
    expect(out.heroFirst).toBe(false);
    expect(out.bar).toEqual([]);
    // No family in the theme: no font file is declared.
    expect(out.html).not.toContain("@font-face");
  });

  it("declares the theme's families from the admin's own files, and keeps clear of the phone's bars", async () => {
    const e = engine();
    await e.prepare();
    const out = await e.renderApp({
      app: { ...app, theme: { ...app.theme, fonts: { display: "unbounded" } } } as never,
      screenId: "home",
      locale: "fr",
      moment: "during",
      now: NOW,
      insets: { top: 98, bottom: 83 },
    });
    expect(out.html).toContain(
      `@font-face{font-family:'Unbounded';font-style:normal;font-weight:200 900;font-display:swap;src:url("/admin/assets/site/fonts/unbounded.woff2")`,
    );
    expect(out.html).toContain("--font-display:'Unbounded',ui-rounded");
    // The text keeps the phone's own font, in the theme's design.
    expect(out.html).toContain("--font:ui-rounded");
    expect(out.html).toContain(":root{--safe-top:98px;--safe-bottom:83px}");
    expect(out.html).toContain('data-app-screen="home"');
  });

  it("draws a link to a screen, and none to a screen that is gone", async () => {
    const button = (id: string, screenId: string) => ({
      id,
      type: "button@1",
      props: { link: { kind: "screen", screenId, label: { en: "Go" } } },
    });
    const [home, faq] = app.screens;
    const linked = {
      ...app,
      screens: [{ ...home!, blocks: [button("b1", "faq"), button("b2", "nowhere")] }, faq!],
    };
    const e = engine();
    await e.prepare();
    const out = await e.renderApp({
      app: linked as never,
      screenId: "home",
      locale: "en",
      moment: "during",
      now: NOW,
    });
    expect(out.html).toContain('data-block-id="b1"');
    expect(out.html).not.toContain('data-block-id="b2"');
    // The link is the screen's path in the frame, which the phone opens.
    expect(out.html).toContain('href="/screens/faq"');
    // The snapshot a phone gets keeps the link as it is.
    expect(out.app.screens[0]!.blocks[0]!.props.link).toEqual({
      kind: "screen",
      screenId: "faq",
      label: "Go",
    });
  });

  it("draws a block that names another edition over that edition's feed, read with its id", async () => {
    const past = {
      id: "0e000000-0000-4000-8000-000000002025",
      name: { en: "Fest 2025" },
      timeZone: "Europe/London",
      startsOn: "2025-07-04",
      endsOn: "2025-07-06",
    };
    const asked: { feed: string; edition: string }[] = [];
    const e = new PreviewEngine({
      core: previewCore(wasm as unknown as CoreModule),
      event: fixtureEvent,
      edition: fixtureEdition,
      editions: [fixtureEdition, past],
      assets: { base: "/admin/assets/site/", css: "site.css", fonts: {} },
      fetchFeed: async (feed, params) => {
        asked.push({ feed, edition: params.edition });
        const band = {
          id: "9a470000-0000-4000-8000-000000002025",
          kind: "group",
          name: "The Old Band",
          position: 1,
          schemaVersion: 1,
          updatedAt: "2025-01-01T00:00:00Z",
        };
        return JSON.stringify({
          proto: PROTOCOL.current,
          collection: feed,
          cursor: "c1",
          upserts: feed === "participants" && params.edition === past.id ? [band] : [],
          tombstones: [],
        });
      },
    });
    await e.prepare();
    const lineup = (id: string, edition: string) => ({
      id,
      type: "lineup@1",
      props: { query: { source: "participants", edition } },
    });
    const out = await e.renderApp({
      app: {
        ...app,
        screens: [
          {
            ...app.screens[0]!,
            blocks: [
              lineup("then", past.id),
              lineup("never", "0e000000-0000-4000-8000-000000002000"),
            ],
          },
          app.screens[1]!,
        ],
      } as never,
      screenId: "home",
      locale: "en",
      moment: "during",
      now: NOW,
    });
    // The snapshot a phone gets lists the edition, and keeps both blocks.
    expect(out.app.event.editions).toEqual({
      [past.id]: {
        name: "Fest 2025",
        timeZone: "Europe/London",
        dayStartsAt: "00:00",
        startsOn: "2025-07-04",
        endsOn: "2025-07-06",
      },
    });
    expect(out.screen?.blocks.map((b) => b.id)).toEqual(["then", "never"]);
    expect(out.html).toContain("The Old Band");
    expect(out.html).not.toContain('data-block-id="never"');
    expect(asked).toContainEqual({ feed: "participants", edition: past.id });
    // What every edition shares is read once, from the edition the snapshot is of.
    expect(asked.filter((a) => a.feed === "media").map((a) => a.edition)).toEqual([
      fixtureEdition.id,
    ]);
  });

  it("leaves out a block type a kill switch turns off", async () => {
    const e = engine();
    await e.prepare();
    const out = await e.renderApp({
      app: app as never,
      controls: { killSwitches: ["block:hero@1"], maintenance: { enabled: false } },
      screenId: "home",
      locale: "en",
      moment: "during",
      now: NOW,
    });
    expect(out.html).not.toContain('data-block-id="h1"');
    // Nothing left to show: the app's empty state, in the app's words.
    expect(out.layout).toBe("empty");
    expect(out.html).toContain("Nothing here right now");
  });

  it("draws a screen again with what was picked on it", async () => {
    const e = engine();
    await e.prepare();
    const out = await e.renderApp({
      app: app as never,
      screenId: "home",
      query: "day=2027-07-10",
      locale: "en",
      moment: "during",
      now: NOW,
    });
    expect(out.screen?.id).toBe("home");
    expect(out.errors).toEqual([]);
  });
});
