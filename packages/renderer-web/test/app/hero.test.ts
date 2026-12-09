// The hero's logo in the app: the heading's content where pictures are live, the heading's text
// otherwise; and the texts over the picture in white.
import { heroBlock, type StoredBlock } from "@openodeon/schema";
import { expect, it } from "vitest";
import hero from "../../src/app/blocks/hero.tsx";
import { renderAppBlock } from "../../src/app/index.ts";
import { stageContext } from "./harness.ts";

const IMAGE = "3ed1a000-0000-4000-8000-000000000001";
const PDF = "3ed1a000-0000-4000-8000-000000000002";
const LOGO = "3ed1a000-0000-4000-8000-000000000003";

function draw(props: Record<string, unknown>, variant = "image", live = true): string {
  const block = { id: "h", type: heroBlock.type, variant, props } as unknown as StoredBlock;
  const ctx = stageContext([block], { locale: "en" }, live ? { media: "live" } : {});
  return renderAppBlock(ctx, ctx.screen!.blocks[0]!);
}

it("draws the logo as the heading's content, named by the heading, in every style", () => {
  for (const variant of ["image", "poster", "minimal", "video"]) {
    const html = draw(
      { eyebrow: { en: "July" }, heading: { en: "Demo" }, logoId: LOGO, imageId: IMAGE },
      variant,
    );
    expect(html).toMatch(
      /<h1 class="oa-hero-heading oa-hero-logo-heading"><img class="oa-hero-logo oa-hero-logo-sized" style="--logo-ratio:3" src="[^"]+\/3ed1a000-0000-4000-8000-000000000003\/sig3" width="240" height="80" alt="Demo" decoding="async"\/><\/h1>/,
    );
    expect(html).toContain('<p class="oa-hero-eyebrow">July</p>');
  }
});

it("keeps the heading's text for a logo that is not an image, and while pictures are placeholders", () => {
  for (const html of [
    draw({ heading: { en: "Demo" }, logoId: PDF }),
    draw({ heading: { en: "Demo" }, logoId: LOGO }, "image", false),
  ]) {
    expect(html).toContain('<h1 class="oa-hero-heading">Demo</h1>');
    expect(html).not.toContain("oa-hero-logo");
  }
});

it("boxes the logo in 280 by 140 points, never wider than the column, and whitens the texts over the picture", () => {
  const css = hero.css ?? "";
  expect(css).toContain(
    ".oa-hero-logo-sized{inline-size:min(280px,100%,140px * var(--logo-ratio));max-block-size:none}",
  );
  expect(css).toContain(
    ".oa-hero-over :is(.oa-hero-eyebrow,.oa-hero-heading,.oa-hero-text){color:#fff}",
  );
});

it("draws a poster's picture whole, at its own ratio within 560 points of height", () => {
  // The picture is 960 by 640: a crop to 4:5 would cut a poster's words at its sides.
  const html = draw({ heading: { en: "Demo" }, imageId: IMAGE }, "poster");
  expect(html).toContain('class="oa-hero oa-hero-plain oa-hero-poster" style="--poster-ratio:1.5"');
  expect(hero.css ?? "").toContain(
    ".oa-hero-poster-image{aspect-ratio:var(--poster-ratio);inline-size:min(100%,560px * var(--poster-ratio));",
  );
});
