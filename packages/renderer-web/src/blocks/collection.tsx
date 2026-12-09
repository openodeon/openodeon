/**
 * `collection@1`: the items of one custom collection, each a card of what
 * `presentCollectionItem` gives with the collection's schema from the `collections` feed.
 *
 * - `grid`: cards in columns, the picture on top, the text cut after four lines.
 * - `list`: rows with a square picture beside the texts, the whole text.
 *
 * A card shows the item's picture, title, subtitle, text (as paragraphs, not markdown) and, last,
 * its link as an outbound link named by its host. Under the texts it lists at most
 * `FIELDS_SHOWN` of the item's other values, label and value, formatted as `../collections.tsx`
 * says; a reference links to its item's page when that item has one. The title links to the
 * item's own page when the site names a page for the collection's items
 * (`site.detailPages.collections`), and that link covers the card; the link out and the links of
 * the values stay links of their own above it.
 *
 * When one item of the block has a picture, the others get a placeholder of their title's first
 * letter so the cards line up; when none has, the block has no picture column.
 *
 * A query that resolves to nothing, or a collection the `collections` feed does not hold, renders
 * nothing, the heading included.
 */
import {
  collectionBlock,
  presentCollectionItem,
  type CollectionItemPresentation,
  type CustomItem,
} from "@openodeon/schema";
import type { Child } from "hono/jsx";
import {
  collectionItemHref,
  collectionSchemas,
  fieldValue,
  formatters,
  hostOf,
  Paragraphs,
  refResolver,
} from "../collections.tsx";
import type { RenderContext } from "../types.ts";
import { collectionCss } from "./collection.css.ts";
import { defineBlockRenderer } from "./contract.ts";
import { BlockHeading, cx, mediaImage, MediaImage } from "./helpers.tsx";

/** How many of an item's other values a card lists: the rest is for the item's own page. */
const FIELDS_SHOWN = 3;

const initial = (text: string) => Array.from(text.trim())[0] ?? "";

interface Card {
  id: string;
  item: CollectionItemPresentation;
  fields: { label: string; value: Child }[];
  hasImage: boolean;
  /** The item's own page, when its collection has them and it has a title to link. */
  href: string | null;
}

function CardView({
  ctx,
  card,
  variant,
  pictures,
}: {
  ctx: RenderContext;
  card: Card;
  variant: string;
  /** Some card of the block has a picture: one without gets a placeholder. */
  pictures: boolean;
}) {
  const { item, fields } = card;
  return (
    <li class="collection-item" data-card={card.href ? "" : undefined}>
      {card.hasImage ? (
        <MediaImage
          ctx={ctx}
          id={item.imageId}
          class="collection-image"
          {...(variant === "list"
            ? {
                ratio: 1,
                widths: [96, 192, 288, 384],
                width: 192,
                sizes: "(min-width: 600px) 9rem, 6rem",
              }
            : {
                ratio: 16 / 9,
                widths: [360, 480, 720, 960],
                width: 480,
                sizes: "(min-width: 720px) 30vw, 100vw",
              })}
        />
      ) : pictures ? (
        <span class="collection-ph" aria-hidden="true">
          {initial(item.title)}
        </span>
      ) : null}
      <div class="collection-body">
        {item.title ? (
          <h3 class="collection-title">
            {card.href ? (
              <a href={card.href} data-card-link="">
                {item.title}
              </a>
            ) : (
              item.title
            )}
          </h3>
        ) : null}
        {item.subtitle ? <p class="collection-subtitle">{item.subtitle}</p> : null}
        {item.text ? <Paragraphs text={item.text} class="collection-text" /> : null}
        {fields.length ? (
          <dl class="collection-fields">
            {fields.map((f) => (
              <div>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {item.link ? (
          <p class="collection-link">
            <a href={item.link} rel="noopener">
              {hostOf(item.link)}
              {item.title ? <span class="visually-hidden">: {item.title}</span> : null}
            </a>
          </p>
        ) : null}
      </div>
    </li>
  );
}

export default defineBlockRenderer({
  definition: collectionBlock,
  css: collectionCss,
  reads: ["collections"],
  render: ({ ctx, props, variant }) => {
    const query = props.query;
    if (query?.source !== "custom" || !query.collection) return null;
    const key = query.collection;
    const schemas = collectionSchemas(ctx.data);
    if (!schemas.has(key)) return null;
    const schema = schemas.get(key);
    const items = ctx.data.query(query) as CustomItem[];
    const format = formatters(ctx);
    const ref = refResolver(ctx, schemas);
    const cards: Card[] = items
      .map((raw) => {
        const item = presentCollectionItem(schema, raw);
        const fields: Card["fields"] = [];
        for (const field of item.fields) {
          if (fields.length === FIELDS_SHOWN) break;
          const value = fieldValue(ctx, format, ref, field);
          if (value !== null) fields.push({ label: field.label, value });
        }
        return {
          id: raw.id,
          item,
          fields,
          hasImage: mediaImage(ctx, item.imageId) !== null,
          href: item.title ? collectionItemHref(ctx, key, raw, item.title) : null,
        };
      })
      .filter(
        (c) => c.item.title || c.hasImage || c.item.subtitle || c.item.text || c.fields.length,
      );
    if (cards.length === 0) return null;
    const pictures = cards.some((c) => c.hasImage);
    return (
      <section
        class={cx("band collection", `collection-${variant}`, !pictures && "collection-bare")}
      >
        <div class="wrap">
          <BlockHeading text={props.heading} />
          <ul class="collection-items">
            {cards.map((card) => (
              <CardView ctx={ctx} card={card} variant={variant} pictures={pictures} />
            ))}
          </ul>
        </div>
      </section>
    );
  },
});
