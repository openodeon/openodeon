import { fixturePages, heroBlock, type BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { heroCss } from "../../src/blocks/hero.css.ts";
import { fixtureContext, goldenBlock, render, VIDEO_ID, withVideo } from "../harness.ts";

goldenBlock("hero");

const IMAGE = "3ed1a000-0000-4000-8000-000000000001";
const PDF = "3ed1a000-0000-4000-8000-000000000002";
const LOGO = "3ed1a000-0000-4000-8000-000000000003";
const LEGAL = fixturePages[1]!.id;

const hero = (props: Record<string, unknown>, variant?: string): BlockJson =>
  ({ id: "h", type: heroBlock.type, variant, props }) as BlockJson;

describe("hero@1", () => {
  it("puts the text over the photo, shaded as the block says, with the heading as the h1", () => {
    const html = renderBlock(
      fixtureContext(),
      hero({ eyebrow: "July", heading: "Demo", text: "By the lake.", imageId: IMAGE }),
    );
    expect(html).toMatch(/^<section data-block-id="h" class="hero hero-image hero-shade-medium">/);
    expect(html).toContain('<p class="hero-eyebrow">July</p>');
    expect(html).toContain('<h1 class="display hero-name">Demo</h1>');
    expect(html).toContain('<p class="lede">By the lake.</p>');
    expect(html).toContain('class="hero-photo"');
    expect(html).toContain('alt="The band on stage under blue lights"');
    for (const shade of ["light", "strong"]) {
      const shaded = renderBlock(fixtureContext(), hero({ imageId: IMAGE, shade }));
      expect(shaded).toContain(`hero-shade-${shade}`);
    }
  });

  it("sets a long heading smaller over a photo", () => {
    const html = renderBlock(
      fixtureContext(),
      hero({ heading: "A festival with a very long name indeed" }),
    );
    expect(html).toContain('class="display hero-name hero-name-long"');
  });

  it("keeps the text when the image is missing or is not an image, without a shade", () => {
    for (const imageId of [PDF, "00000000-0000-4000-8000-000000000000", undefined]) {
      const html = renderBlock(fixtureContext(), hero({ heading: "Demo", imageId }));
      expect(html).not.toContain("<img");
      expect(html).not.toContain("hero-shade");
      expect(html).toContain("Demo</h1>");
    }
  });

  it("shows the whole image beside the text as a poster, and text alone as minimal", () => {
    const poster = renderBlock(
      fixtureContext(),
      hero({ heading: "Demo", imageId: IMAGE }, "poster"),
    );
    expect(poster).toMatch(/^<section data-block-id="h" class="band hero hero-poster">/);
    expect(poster).toContain('class="hero-art"');
    expect(poster.indexOf("<h1")).toBeLessThan(poster.indexOf("<img"));
    const minimal = renderBlock(
      fixtureContext(),
      hero({ heading: "Demo", imageId: IMAGE }, "minimal"),
    );
    expect(minimal).toMatch(/^<section data-block-id="h" class="band hero hero-minimal">/);
    expect(minimal).not.toContain("<img");
  });

  it("leaves the button out when its link does not resolve, and keeps the rest", () => {
    const ctx = fixtureContext("en", { change: (s) => (s.pages![1]!.draft = true) });
    const html = renderBlock(
      ctx,
      hero({ heading: "Demo", link: { kind: "page", pageId: LEGAL, label: "Legal" } }),
    );
    expect(html).not.toContain("<a ");
    expect(html).toContain("Demo</h1>");
    const live = renderBlock(
      fixtureContext(),
      hero({ heading: "Demo", link: { kind: "page", pageId: LEGAL, label: "Legal" } }),
    );
    expect(live).toContain('<a class="cta hero-cta" href="/legal">Legal</a>');
  });

  it("renders nothing with nothing to show", () => {
    expect(renderBlock(fixtureContext(), hero({}))).toBe("");
    expect(renderBlock(fixtureContext(), hero({ imageId: PDF, shade: "strong" }))).toBe("");
    expect(renderBlock(fixtureContext(), hero({ imageId: IMAGE }, "minimal"))).toBe("");
    expect(renderBlock(fixtureContext(), hero({ imageId: IMAGE }))).toContain("<img");
  });

  it("loads first the image of the first hero the page shows, and the others lazily", () => {
    const during = render("/").html;
    const first = /<img class="hero-photo"[^>]*>/.exec(during)![0];
    expect(first).toContain('fetchpriority="high"');
    expect(first).not.toContain("loading=");
    const lazy = renderBlock(fixtureContext(), hero({ imageId: IMAGE }));
    expect(lazy).toContain('loading="lazy"');
    expect(lazy).not.toContain("fetchpriority");
  });

  it("is placed by the shell's moments, and only the first hero keeps the h1", () => {
    const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;
    const during = render("/", { moment: "during" }).html;
    expect(during).toContain('data-block-id="fx-hero-image"');
    expect(during).not.toContain('data-block-id="fx-hero-poster"');
    expect(during).not.toContain('data-block-id="fx-hero-minimal"');
    const before = render("/", { moment: "before" }).html;
    expect(before).toContain('data-block-id="fx-hero-poster"');
    expect(count(before, /<h1[\s>]/g)).toBe(1);
    expect(before).toContain('<h2 class="display hero-name">Line-up out now</h2>');
    expect(render("/", { moment: "after" }).html).toContain('data-block-id="fx-hero-minimal"');
  });

  describe("a logo", () => {
    it("is the heading's content, named by the heading, at its own size and ratio", () => {
      for (const variant of ["image", "poster", "minimal", "video"]) {
        const html = renderBlock(
          fixtureContext(),
          hero({ eyebrow: "July", heading: "Demo", logoId: LOGO, imageId: IMAGE }, variant),
        );
        expect(html).toMatch(
          /<h1 class="display (hero-name )?hero-logo-heading"><img class="hero-logo hero-logo-sized" style="--logo-ratio:3" src="\/_\/media\/[^"]+\/3ed1a000-0000-4000-8000-000000000003\/sig3" width="240" height="80" alt="Demo" loading="lazy" decoding="async"\/><\/h1>/,
        );
        expect(html).not.toContain(">Demo</h1>");
        expect(html).toContain('<p class="hero-eyebrow">July</p>');
      }
    });

    it("is named by the event without a heading, and alone is enough to show the hero", () => {
      const ctx = fixtureContext();
      const named = { ...ctx, event: { ...ctx.event, name: "Demo Festival" } };
      expect(renderBlock(named, hero({ logoId: LOGO }, "minimal"))).toContain(
        'alt="Demo Festival"',
      );
      // An event without a name of its own: the site's title.
      expect(ctx.site.title).toBeTruthy();
      expect(renderBlock(ctx, hero({ logoId: LOGO }))).toContain(`alt="${ctx.site.title}"`);
    });

    it("loads first in the hero that opens the page", () => {
      const ctx = fixtureContext();
      const html = renderBlock(
        { ...ctx, page: { ...ctx.page!, blocks: [hero({ heading: "Demo", logoId: LOGO })] } },
        hero({ heading: "Demo", logoId: LOGO }),
      );
      expect(/<img class="hero-logo[^>]*>/.exec(html)![0]).not.toContain("loading=");
    });

    it("leaves the heading's text when the logo is not an image or is missing", () => {
      for (const logoId of [PDF, "00000000-0000-4000-8000-000000000000"]) {
        const html = renderBlock(fixtureContext(), hero({ heading: "Demo", logoId }));
        expect(html).toContain('<h1 class="display hero-name">Demo</h1>');
        expect(html).not.toContain("hero-logo");
      }
      expect(renderBlock(fixtureContext(), hero({ logoId: PDF }))).toBe("");
    });

    it("is boxed in at most 28rem by 7.5rem to 12rem, never wider than the column", () => {
      expect(heroCss).toContain("--hero-logo-h:clamp(7.5rem,30vw,12rem)");
      expect(heroCss).toContain(
        ".hero-logo-sized{inline-size:min(28rem,100%,var(--hero-logo-h) * var(--logo-ratio));max-block-size:none}",
      );
    });
  });

  it("draws the eyebrow, heading and text over a photo in the on-photo colour, not a brand colour", () => {
    expect(heroCss).toContain(
      ".hero-image:has(.hero-photo) .hero-eyebrow{color:var(--hero-on-photo)}",
    );
    expect(heroCss).toContain(
      ".hero-image:has(.hero-photo) .hero-body{--text:var(--hero-on-photo)}",
    );
    expect(heroCss).not.toMatch(/--accent(-text)?:/);
    expect(heroCss).toContain(".hero-eyebrow{color:var(--accent-text);");
  });

  describe("the video style", () => {
    const ctx = () => ({ ...fixtureContext(), data: withVideo(fixtureContext().data) });
    const film = (props: Record<string, unknown> = {}) =>
      renderBlock(
        ctx(),
        hero({ heading: "Demo", imageId: IMAGE, videoId: VIDEO_ID, ...props }, "video"),
      );

    it("lays a silent loop over the photo, which loads nothing and does not play by itself", () => {
      const html = film();
      expect(html).toMatch(
        /^<section data-block-id="h" class="hero hero-image hero-video hero-shade-medium">/,
      );
      // The photo is still there: it shows first, and alone without a script.
      expect(html).toContain('<img class="hero-photo"');
      expect(html).toContain(
        '<video class="hero-photo hero-film" muted="" loop="" playsinline="" preload="none" disablepictureinpicture="true" aria-hidden="true" tabindex="-1" data-odeon-video="">',
      );
      expect(html).toMatch(
        /<source src="\/_\/media\/[^"]+\/3ed1a000-0000-4000-8000-000000000006\/sig6" type="video\/mp4"\/>/,
      );
      expect(html).not.toContain("autoplay");
      expect(html).not.toContain("controls");
    });

    it("renders the button that pauses it, hidden until it plays, with both of its names", () => {
      expect(film()).toContain(
        '<button type="button" class="hero-pause" aria-label="Pause the video" data-odeon-video-toggle="" data-pause-label="Pause the video" data-play-label="Play the video" hidden="">',
      );
    });

    it("is an image hero when the video is missing, or is not a video", () => {
      const missing = renderBlock(
        fixtureContext(),
        hero({ heading: "Demo", imageId: IMAGE, videoId: VIDEO_ID }, "video"),
      );
      expect(missing).toMatch(
        /^<section data-block-id="h" class="hero hero-image hero-shade-medium">/,
      );
      expect(missing).not.toContain("<video");
      expect(missing).not.toContain("hero-pause");
      expect(film({ videoId: IMAGE })).not.toContain("<video");
      expect(film({ videoId: PDF })).not.toContain("<video");
    });

    it("plays no video in another style", () => {
      const html = renderBlock(ctx(), hero({ heading: "Demo", imageId: IMAGE, videoId: VIDEO_ID }));
      expect(html).not.toContain("<video");
    });

    it("shows a video without a photo, shaded for the text", () => {
      const html = film({ imageId: undefined });
      expect(html).toContain("hero-video hero-shade-medium");
      expect(html).not.toContain("<img");
    });
  });
});
