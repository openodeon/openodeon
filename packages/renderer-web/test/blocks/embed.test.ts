import { embedBlock, type BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext, goldenBlock, ORIGIN } from "../harness.ts";

goldenBlock("embed");

const embed = (props: Record<string, unknown>): BlockJson =>
  ({ id: "e", type: embedBlock.type, props }) as BlockJson;

describe("embed@1", () => {
  it("frames an https address in a sandbox, titled and as tall as the block says", () => {
    const html = renderBlock(
      fixtureContext(),
      embed({ title: "Ticket shop", url: "https://shop.example/embed?a=1&b=2", height: 640 }),
    );
    expect(html).toMatch(/^<section data-block-id="e" class="band embed">/);
    expect(html).toContain('src="https://shop.example/embed?a=1&amp;b=2"');
    expect(html).toContain('title="Ticket shop"');
    expect(html).toContain('style="block-size:640px"');
    expect(html).toContain(
      'sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-same-origin"',
    );
    expect(html).not.toContain("allow-top-navigation");
    expect(html).toContain('loading="lazy"');
  });

  it("falls back to a title and a height of its own", () => {
    const html = renderBlock(fixtureContext(), embed({ url: "https://maps.example/embed" }));
    expect(html).toContain('title="Embedded content"');
    expect(html).toContain('style="block-size:480px"');
    const odd = renderBlock(fixtureContext(), embed({ url: "https://maps.example/", height: -5 }));
    expect(odd).toContain('style="block-size:480px"');
  });

  it("renders nothing for an address that is not https", () => {
    for (const url of [
      "http://shop.example/embed",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//shop.example/embed",
      "nope",
      "",
      undefined,
    ]) {
      expect(renderBlock(fixtureContext(), embed({ title: "Shop", url })), String(url)).toBe("");
    }
  });

  it("keeps a frame of the site's own origin from lifting its sandbox", () => {
    const html = renderBlock(fixtureContext(), embed({ url: `${ORIGIN}/_/media/a/b/c` }));
    expect(html).toContain(
      'sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"',
    );
  });

  it("draws a placeholder instead of the frame in the editor's preview", () => {
    const ctx = { ...fixtureContext(), frames: "placeholder" as const };
    const html = renderBlock(ctx, embed({ title: "Shop", url: "https://shop.example/embed" }));
    expect(html).not.toContain("<iframe");
    expect(html).toContain("data-odeon-frame-placeholder");
    expect(html).toContain("shop.example");
  });
});
