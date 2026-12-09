/**
 * A promo on a page: the sponsor's image at the width of the content column and at its own
 * ratio, never cropped, its space reserved by the size the feed gives. The image is the whole
 * promo: a screen reader reads its alt text, and a link's name is that text.
 *
 * - A `url` link opens in a new tab with `rel="sponsored noopener"`. An `entity` or `form` link
 *   is an ordinary link to the item's or the form's page. A promo without a link, or whose link
 *   leads to nothing public, is the image alone.
 * - The element carries the promo's id and its slot (`data-odeon-promo`, `data-odeon-promo-slot`),
 *   which the page counters count impressions and clicks by.
 *
 * No class, attribute or address here holds `ad`, `ads`, `banner` or `sponsor` as a word: filter
 * lists hide what they name (`test/filter-lists.test.ts`).
 */
import type { PromoItem, PromoSlot } from "@openodeon/schema";
import { resolveLink } from "./links.ts";
import { imageModel, mediaUrl } from "./media.ts";
import { promosOf, promoParts } from "./promos.ts";
import type { RenderContext } from "./types.ts";

/** Widths offered for the content column, from a phone to a wide screen at twice the density. */
const WIDTHS = [480, 640, 960, 1280, 1920, 2560] as const;
/** The content column: the page's width less its gutters (`--wrap`, `--gutter`). */
const SIZES = "(min-width: 76rem) 70rem, 92vw";
/** The widest the content column is, in CSS pixels (70rem): picks `src`. */
const TARGET = 1120;

export function PromoView({
  ctx,
  item,
  slot,
  hidden,
}: {
  ctx: RenderContext;
  item: PromoItem;
  slot: PromoSlot;
  hidden?: boolean;
}) {
  const { image } = item;
  const contentType = ctx.data.get("media", image.id)?.contentType ?? "image/*";
  const model = imageModel(
    ctx,
    { url: image.url, width: image.width, height: image.height, alt: image.alt, contentType },
    { width: TARGET, widths: WIDTHS, sizes: SIZES },
  );
  if (!model) return null;
  // The original is the widest candidate when no variant reaches it: a 1200 pixel file is what the
  // admin asks for, wider than the variant below it.
  const original = mediaUrl(ctx, image);
  const widest = Number(/(\d+)w$/.exec(model.srcset ?? "")?.[1] ?? 0);
  const whole = model.srcset !== undefined && original !== null && image.width > widest;
  const src = whole && (model.width ?? 0) < TARGET ? original : model.src;
  const size = src === original ? image : { width: model.width, height: model.height };
  const link = resolveLink(ctx, item.link);
  const img = (
    <img
      class="promo-image"
      src={src}
      srcset={whole ? `${model.srcset}, ${original} ${image.width}w` : model.srcset}
      sizes={model.sizes}
      width={size.width ?? image.width}
      height={size.height ?? image.height}
      // A linked image is the link's name: without alt text, the place it leads to.
      alt={model.alt || (link ? link.label : "")}
      loading="lazy"
      decoding="async"
    />
  );
  const external = item.link?.kind === "url";
  return (
    <div
      class="promo"
      data-odeon-promo={item.id}
      data-odeon-promo-slot={slot}
      hidden={hidden ? true : undefined}
    >
      {link ? (
        <a
          href={link.href}
          rel={external ? "sponsored noopener" : undefined}
          target={external ? "_blank" : undefined}
        >
          {img}
        </a>
      ) : (
        img
      )}
    </div>
  );
}

/**
 * The promo of a slot that shows one alone, a `promo@1` block or a detail page, in a band of its
 * own at the width of the content column. Null when the slot shows none: no wrapper, no space.
 */
export function promoBand(ctx: RenderContext, key: string, slot: PromoSlot) {
  const [shown] = promosOf(ctx.promos, key);
  const promo = shown ? PromoView({ ctx, item: shown.item, slot }) : null;
  return promo ? (
    <div class="band promo-band">
      <div class="wrap">{promo}</div>
    </div>
  ) : null;
}

/**
 * Whether a promo of a filtered list is hidden by the request's pick: while a pick leaves an item
 * out, only the first promo, above the list, stays, and with nothing left none does. The client
 * runtime applies the same rule as the visitor picks (`client/filter.ts`).
 */
export function promoHidden(index: number, shown: number, total: number): boolean {
  return shown === 0 || (index > 0 && shown < total);
}

/**
 * The rows of a block's list cut where its promos go, each part with the promo that opens it.
 * `key` is the block's id, `shown` how many rows the request's pick leaves.
 */
export function listParts<T>(
  ctx: RenderContext,
  key: string,
  slot: PromoSlot,
  rows: readonly T[],
  shown = rows.length,
): { promo: unknown; rows: T[] }[] {
  const promos = promosOf(ctx.promos, key);
  return promoParts(rows, promos).map((part) => ({
    promo: part.promo ? (
      <PromoView
        ctx={ctx}
        item={part.promo.item}
        slot={slot}
        hidden={promoHidden(promos.indexOf(part.promo), shown, rows.length)}
      />
    ) : null,
    rows: part.rows,
  }));
}

/**
 * The promo that goes before group `index` of a block's grouped list, or null. `shown` and
 * `total` count the rows the request's pick leaves and all of them.
 */
export function groupPromo(
  ctx: RenderContext,
  key: string,
  slot: PromoSlot,
  index: number,
  shown: number,
  total: number,
) {
  const promos = promosOf(ctx.promos, key);
  const at = promos.findIndex((p) => p.before === index);
  if (at === -1) return null;
  return (
    <PromoView
      ctx={ctx}
      item={promos[at]!.item}
      slot={slot}
      hidden={promoHidden(at, shown, total)}
    />
  );
}
