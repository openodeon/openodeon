/** The app screen: every block fixture, the document, links and a block that throws. */
import { buttonBlock, type StoredBlock } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { APP_BLOCKS, renderAppBlock, renderAppScreen } from "../../src/app/index.ts";
import { appFixtures, stageContext, stageInput } from "./harness.ts";

const fixture = (
  definition: { fixtures: readonly { name: string; block: StoredBlock }[] },
  name: string,
) => definition.fixtures.find((f) => f.name === name)!.block;
const button = (id: string, link: Record<string, unknown>): StoredBlock =>
  ({ id, type: "button@1", props: { link } }) as StoredBlock;

describe("renderAppScreen", () => {
  it("draws every fixture of every block of the app surface, in English and German", () => {
    expect([...new Set(appFixtures().map((f) => f.type))].sort()).toEqual([...APP_BLOCKS]);
    for (const { fixture } of appFixtures())
      for (const locale of ["en", "de"]) {
        // The stage's context throws what a block throws.
        const ctx = stageContext([fixture.block], { locale, venue: fixture.venue });
        expect(typeof renderAppBlock(ctx, ctx.screen!.blocks[0]!)).toBe("string");
      }
  });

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
