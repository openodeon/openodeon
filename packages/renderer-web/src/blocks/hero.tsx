/**
 * `hero@1`: the opening of a page. `image` puts the text over a full-width photo, darkened as
 * `shade` says; `poster` shows the whole image, never cropped, beside the text; `minimal` is text
 * alone. The heading is the page's `<h1>` (the shell demotes a later hero's). The button renders
 * nothing when its link does not resolve, and a hero with nothing to show renders nothing.
 *
 * `video` is `image` with a silent loop over the photo. The `<video>` has no `autoplay`
 * and loads nothing by itself: the client runtime starts it for a visitor who did not ask for
 * less motion or less data, and shows the button that pauses it. Without the runtime, and until
 * the first frame, the photo is what shows. A `videoId` that is not a video the library holds
 * leaves the block an `image` hero.
 *
 * A `logoId` that is an image is drawn in place of the heading's text, in every style: the heading
 * element holds the `<img>`, whose `alt` is the heading's text, else the event's name. It keeps its
 * ratio, at most 28rem wide and from 6rem to 12rem high as the screen widens, never wider than the
 * column. A logo that is not an image leaves the heading's text.
 *
 * Over a photo the eyebrow, heading and text are the on-photo colour, never a brand colour.
 *
 * The image of the first hero the page shows at this moment loads first; any other loads lazily.
 */
import { heroBlock, msg, type BlockJson } from "@openodeon/schema";
import { flatBlocks, visibleBlocks } from "../query.ts";
import type { RenderContext } from "../types.ts";
import { defineBlockRenderer } from "./contract.ts";
import { Picture } from "../picture.tsx";
import { cx, LinkButton, MediaImage, mediaImage, mediaVideo, resolveLink } from "./helpers.tsx";
import { heroCss } from "./hero.css.ts";

const messages = {
  pause: msg("site.block.hero.pause", "Pause the video"),
  play: msg("site.block.hero.play", "Play the video"),
};

/** The logo's variants: laid out at most 28rem wide. */
const LOGO = { width: 960, widths: [320, 480, 640, 960, 1280], sizes: "min(28rem, 100vw)" };

/** Whether `block` is the first hero the page shows at this moment: its image opens the page. */
function opensPage(ctx: RenderContext, block: BlockJson): boolean {
  const blocks = (ctx.page?.blocks ?? []) as BlockJson[];
  const first = flatBlocks(visibleBlocks(blocks, ctx.moment)).find((b) =>
    b.type.startsWith("hero@"),
  );
  return first?.id === block.id;
}

export default defineBlockRenderer({
  definition: heroBlock,
  css: heroCss,
  render: ({ ctx, block, props, variant }) => {
    const hasImage = variant !== "minimal" && mediaImage(ctx, props.imageId) !== null;
    const video = variant === "video" ? mediaVideo(ctx, props.videoId) : null;
    const logo = mediaImage(ctx, props.logoId, LOGO);
    const logoRatio = logo?.width && logo.height ? logo.width / logo.height : null;
    if (
      !logo &&
      !props.heading &&
      !props.eyebrow &&
      !props.text &&
      !hasImage &&
      !video &&
      !resolveLink(ctx, props.link)
    ) {
      return null;
    }
    const priority = opensPage(ctx, block);
    const text = (
      <>
        {props.eyebrow ? <p class="hero-eyebrow">{props.eyebrow}</p> : null}
        {logo ? (
          <h1 class={cx("display", variant !== "minimal" && "hero-name", "hero-logo-heading")}>
            <Picture image={logo}>
              <img
                class={cx("hero-logo", logoRatio !== null && "hero-logo-sized")}
                style={
                  logoRatio !== null
                    ? `--logo-ratio:${Math.round(logoRatio * 1000) / 1000}`
                    : undefined
                }
                src={logo.src}
                srcset={logo.srcset}
                sizes={logo.sizes}
                width={logo.width}
                height={logo.height}
                alt={props.heading || ctx.event.name || ctx.site.title}
                loading={priority ? undefined : "lazy"}
                decoding="async"
              />
            </Picture>
          </h1>
        ) : props.heading ? (
          <h1
            class={cx(
              "display",
              variant !== "minimal" && "hero-name",
              (variant === "image" || variant === "video") &&
                props.heading.length > 24 &&
                "hero-name-long",
            )}
          >
            {props.heading}
          </h1>
        ) : null}
        {props.text ? <p class="lede">{props.text}</p> : null}
        <LinkButton ctx={ctx} link={props.link} class="hero-cta" />
      </>
    );
    if (variant === "minimal") {
      return (
        <section class="band hero hero-minimal">
          <div class="wrap">{text}</div>
        </section>
      );
    }
    if (variant === "poster") {
      return (
        <section class="band hero hero-poster">
          <div class="wrap hero-poster-grid">
            <div class="hero-poster-text">{text}</div>
            <MediaImage
              ctx={ctx}
              id={props.imageId}
              class="hero-art"
              priority={priority}
              width={960}
              sizes="(min-width:720px) 40vw, 100vw"
            />
          </div>
        </section>
      );
    }
    return (
      <section
        class={cx(
          "hero hero-image",
          video && "hero-video",
          (hasImage || video) && `hero-shade-${props.shade ?? "medium"}`,
        )}
      >
        <MediaImage
          ctx={ctx}
          id={props.imageId}
          class="hero-photo"
          priority={priority}
          width={1920}
          sizes="100vw"
        />
        {video ? (
          // Decoration behind the text: no sound, no controls, nothing for a screen reader.
          <video
            class="hero-photo hero-film"
            muted
            loop
            playsinline
            preload="none"
            disablepictureinpicture
            aria-hidden="true"
            tabindex={-1}
            data-odeon-video=""
          >
            <source src={video.src} type={video.type} />
          </video>
        ) : null}
        <div class="wrap hero-body">{text}</div>
        {video ? (
          <button
            type="button"
            class="hero-pause"
            aria-label={ctx.t(messages.pause)}
            data-odeon-video-toggle=""
            data-pause-label={ctx.t(messages.pause)}
            data-play-label={ctx.t(messages.play)}
            hidden
          >
            <span aria-hidden="true" />
          </button>
        ) : null}
      </section>
    );
  },
});
