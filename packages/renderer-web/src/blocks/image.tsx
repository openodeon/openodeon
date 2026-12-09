/**
 * `image@1`: one image (`single`, the first item), a grid, or a carousel. Each image is a figure
 * with its caption; alt text is the media item's own. An item whose media is missing or is not an
 * image is left out, and a block without any image renders nothing, the heading included.
 *
 * The carousel is a row that scrolls sideways and snaps, focusable so the keyboard scrolls it.
 * Its two buttons are `hidden` until a client runtime wires them (`data-odeon-carousel`).
 *
 * Each image is a link to itself, whole and up to 1920 pixels wide (`data-odeon-picture`), as the apps open a
 * picture full screen on a tap. The client runtime shows it in the block's `<dialog>`
 * (`data-odeon-viewer`), on black, paging through the block's images; without the runtime the
 * link is followed.
 */
import { imageBlock, msg } from "@openodeon/schema";
import { defineBlockRenderer } from "./contract.ts";
import { BlockHeading, cx, mediaImage, MediaImage, type ImageOptions } from "./helpers.tsx";
import { imageCss } from "./image.css.ts";

const messages = {
  label: msg("site.block.image.label", "Images"),
  previous: msg("site.block.image.previous", "Previous image"),
  next: msg("site.block.image.next", "Next image"),
  open: msg("site.block.image.open", "View full screen"),
  close: msg("site.block.image.close", "Close"),
  position: msg("site.block.image.position", "{index} of {count}"),
} as const;

/** The widest an image is shown full screen, which is what the schema's field asks of an upload. */
const FULL_WIDTH = 1920;

/** How each variant asks for its images: the grid and the carousel crop to 4:3. */
const IMAGE_OPTIONS: Record<string, ImageOptions> = {
  single: { width: 1280, sizes: "(min-width:1216px) 1216px, 100vw" },
  grid: {
    width: 480,
    ratio: 4 / 3,
    widths: [320, 480, 640, 960],
    sizes: "(min-width:1200px) 25vw, (min-width:720px) 33vw, (min-width:480px) 50vw, 100vw",
  },
  carousel: {
    width: 640,
    ratio: 4 / 3,
    widths: [320, 480, 640, 960, 1280],
    sizes: "(min-width:640px) 512px, 80vw",
  },
};

export default defineBlockRenderer({
  definition: imageBlock,
  css: imageCss,
  render: ({ ctx, props, variant }) => {
    const options = IMAGE_OPTIONS[variant] ?? IMAGE_OPTIONS.single!;
    const shown = (props.items ?? []).filter((item) => mediaImage(ctx, item.imageId) !== null);
    const items = variant === "single" ? shown.slice(0, 1) : shown;
    if (items.length === 0) return null;
    const label = props.heading || ctx.t(messages.label);
    const figures = items.map((item) => (
      <figure class="image-item">
        <a
          class="image-open"
          href={mediaImage(ctx, item.imageId, { width: FULL_WIDTH })?.src}
          title={ctx.t(messages.open)}
          data-odeon-picture=""
        >
          <MediaImage ctx={ctx} id={item.imageId} {...options} />
        </a>
        {item.caption ? <figcaption>{item.caption}</figcaption> : null}
      </figure>
    ));
    // Empty until the runtime opens it: the runtime makes a slide of each link of the block.
    const viewer = (
      <dialog class="image-viewer" aria-label={label} data-odeon-viewer="">
        <div class="image-viewer-bar">
          <p
            class="image-viewer-position"
            aria-live="polite"
            data-odeon-viewer-position={ctx.t(messages.position, {
              index: "{index}",
              count: "{count}",
            })}
            hidden
          />
          <form method="dialog">
            <button
              type="submit"
              class="image-viewer-button image-viewer-close"
              aria-label={ctx.t(messages.close)}
            >
              <span aria-hidden="true">×</span>
            </button>
          </form>
        </div>
        <div class="image-viewer-track" data-odeon-viewer-track="" />
        <button
          type="button"
          class="image-viewer-button image-viewer-previous"
          aria-label={ctx.t(messages.previous)}
          data-odeon-viewer-previous=""
          hidden
        >
          ‹
        </button>
        <button
          type="button"
          class="image-viewer-button image-viewer-next"
          aria-label={ctx.t(messages.next)}
          data-odeon-viewer-next=""
          hidden
        >
          ›
        </button>
      </dialog>
    );
    if (variant === "carousel") {
      return (
        <section class="band image image-carousel">
          <div class="wrap">
            <BlockHeading text={props.heading} />
          </div>
          <div class="image-carousel-wrap" data-odeon-carousel>
            <div
              class="image-track"
              role="region"
              aria-label={label}
              tabindex={0}
              data-odeon-carousel-track
            >
              {figures}
            </div>
            <button
              type="button"
              class="image-carousel-button image-carousel-previous"
              aria-label={ctx.t(messages.previous)}
              data-odeon-carousel-previous
              hidden
            >
              ‹
            </button>
            <button
              type="button"
              class="image-carousel-button image-carousel-next"
              aria-label={ctx.t(messages.next)}
              data-odeon-carousel-next
              hidden
            >
              ›
            </button>
          </div>
          {viewer}
        </section>
      );
    }
    return (
      <section class={cx("band image", `image-${variant}`)}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          <div class="image-list">{figures}</div>
        </div>
        {viewer}
      </section>
    );
  },
});
