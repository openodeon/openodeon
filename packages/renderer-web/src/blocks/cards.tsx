/**
 * `cards@1`: cards with an image, a heading, a text and a link, two abreast (`grid`) or one per
 * row (`list`). A card's photo lies behind its text under a dark layer; a card without one sits
 * on the surface colour. The link is a button whose target covers the whole card (`data-card`).
 *
 * A link that does not resolve is left out and the card stays. A card with nothing left is
 * skipped, and a block without a card renders nothing, the heading included. The photo is
 * decorative when the card has a heading or a text; alone, it keeps the media item's alt text.
 */
import { cardsBlock } from "@openodeon/schema";
import { defineBlockRenderer } from "./contract.ts";
import { cardsCss } from "./cards.css.ts";
import {
  BlockHeading,
  cx,
  Markdown,
  mediaImage,
  MediaImage,
  resolveLink,
  type ImageOptions,
} from "./helpers.tsx";

/** A card's photo: half the page in the grid, all of it in the list. */
const IMAGE_OPTIONS: Record<string, ImageOptions> = {
  grid: { width: 960, widths: [480, 640, 960, 1280], sizes: "(min-width:720px) 50vw, 100vw" },
  list: { width: 1280, sizes: "100vw" },
};

export default defineBlockRenderer({
  definition: cardsBlock,
  css: cardsCss,
  render: ({ ctx, props, variant }) => {
    const cards = (props.items ?? [])
      .map((item) => ({
        ...item,
        body: item.body?.trim(),
        hasImage: mediaImage(ctx, item.imageId) !== null,
        to: resolveLink(ctx, item.link),
      }))
      .filter((c) => c.hasImage || c.heading || c.body || c.to);
    if (cards.length === 0) return null;
    return (
      <section class={cx("band cards", `cards-${variant}`)}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          <ul class="cards-items">
            {cards.map((c) => (
              <li
                class={cx("cards-card", c.hasImage && "cards-photo")}
                data-card={c.to ? true : undefined}
              >
                <MediaImage
                  ctx={ctx}
                  id={c.imageId}
                  decorative={Boolean(c.heading || c.body)}
                  {...(IMAGE_OPTIONS[variant] ?? IMAGE_OPTIONS.grid)}
                />
                <div class="cards-body">
                  {c.heading ? <h3 class="cards-heading">{c.heading}</h3> : null}
                  <Markdown ctx={ctx} text={c.body} />
                  {c.to ? (
                    <a
                      class="cta"
                      href={c.to.href}
                      rel={c.to.external ? "noopener" : undefined}
                      data-card-link
                    >
                      {c.to.label}
                    </a>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  },
});
