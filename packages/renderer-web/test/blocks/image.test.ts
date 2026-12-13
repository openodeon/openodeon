import { imageBlock, type BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext, goldenBlock } from "../harness.ts";

goldenBlock("image");

const IMAGE = "3ed1a000-0000-4000-8000-000000000001";
const PDF = "3ed1a000-0000-4000-8000-000000000002";
const LOGO = "3ed1a000-0000-4000-8000-000000000003";
const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;

const image = (props: Record<string, unknown>, variant?: string): BlockJson =>
  ({ id: "i", type: imageBlock.type, variant, props }) as BlockJson;
const three = [
  { id: "a", imageId: IMAGE, caption: "The main stage" },
  { id: "b", imageId: PDF, caption: "Not an image" },
  { id: "c", imageId: LOGO },
];

describe("image@1", () => {
  it("shows the first image alone as single, at its own proportions", () => {
    const html = renderBlock(fixtureContext(), image({ items: three }));
    expect(html).toMatch(/^<section data-block-id="i" class="band image image-single">/);
    expect(count(html, /<figure/g)).toBe(1);
    expect(html).toContain("/sig1/w960.webp 960w");
    expect(html).toContain("/sig1/w960.avif 960w");
    expect(html).not.toContain("-cover");
    expect(html).toContain('alt="The band on stage under blue lights"');
    expect(html).toContain("<figcaption>The main stage</figcaption>");
    expect(html).toContain('loading="lazy"');
  });

  it("shows every image in a grid, cropped to 4:3, leaving out what is not an image", () => {
    const html = renderBlock(
      fixtureContext(),
      image({ heading: "Last year", items: three }, "grid"),
    );
    expect(html).toContain('class="band image image-grid"');
    expect(html).toContain('<h2 class="block-heading">Last year</h2>');
    expect(count(html, /<figure/g)).toBe(2);
    // The whole image, cropped by the page: the same files as anywhere else it shows.
    expect(html).toMatch(
      /<img [^>]*\/sig1\/w640\.webp 569w[^>]* data-crop="" style="--crop:1\.3333"/,
    );
    expect(html).not.toContain("-cover");
    expect(html).not.toContain("Not an image");
    // An SVG is served as it is, with the media item's alt text.
    expect(html).toContain('alt="Brasserie du Coin logo"');
    expect(count(html, /<figcaption/g)).toBe(1);
  });

  it("makes the carousel a labelled, focusable row with its buttons hidden", () => {
    const html = renderBlock(fixtureContext(), image({ items: three }, "carousel"));
    expect(html).toContain('class="band image image-carousel"');
    expect(html).toContain(
      '<div class="image-track" role="region" aria-label="Images" tabindex="0" data-odeon-carousel-track',
    );
    expect(count(html, /<figure/g)).toBe(2);
    expect(count(html, /<button type="button"[^>]*data-odeon-carousel-[a-z]+="true" hidden/g)).toBe(
      2,
    );
    expect(html).toContain('aria-label="Previous image" data-odeon-carousel-previous');
    expect(html).toContain('aria-label="Next image" data-odeon-carousel-next');
    const named = renderBlock(
      fixtureContext(),
      image({ heading: "2026", items: three }, "carousel"),
    );
    expect(named).toContain('aria-label="2026"');
  });

  it("links each image to itself, whole and as wide as it comes up to 1920, and holds one empty viewer for them", () => {
    const html = renderBlock(
      fixtureContext(),
      image({ heading: "Last year", items: three }, "grid"),
    );
    expect(count(html, /<a class="image-open" href="[^"]+" title="View full screen"/g)).toBe(2);
    expect(html).toMatch(
      /<a class="image-open" href="[^"]*\/sig1\/w1280\.webp"[^>]*data-odeon-picture/,
    );
    // An SVG is its own file.
    expect(html).toMatch(/<a class="image-open" href="[^"]*\/sig3"/);
    expect(count(html, /<dialog /g)).toBe(1);
    expect(html).toContain('<dialog class="image-viewer" aria-label="Last year" data-odeon-viewer');
    expect(html).toContain('data-odeon-viewer-position="{index} of {count}" hidden');
    expect(html).toContain('<div class="image-viewer-track" data-odeon-viewer-track=""></div>');
    expect(html).toContain('aria-label="Close"');
    expect(count(html, /<button type="button"[^>]*data-odeon-viewer-[a-z]+="" hidden/g)).toBe(2);
    for (const variant of ["single", "carousel"])
      expect(
        count(renderBlock(fixtureContext(), image({ items: three }, variant)), /<dialog /g),
      ).toBe(1);
  });

  it("renders nothing without an image to show, the heading included", () => {
    for (const variant of ["single", "grid", "carousel"]) {
      expect(renderBlock(fixtureContext(), image({ heading: "Photos", items: [] }, variant))).toBe(
        "",
      );
      expect(
        renderBlock(
          fixtureContext(),
          image({ heading: "Photos", items: [{ id: "a", imageId: PDF }] }, variant),
        ),
      ).toBe("");
    }
    expect(renderBlock(fixtureContext(), image({ heading: "Photos" }))).toBe("");
  });
});
