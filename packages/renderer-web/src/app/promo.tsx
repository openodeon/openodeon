/**
 * A promo in the app screen: the sponsor's image alone across the screen's inset at its own ratio,
 * never cropped, as iOS and Android draw it. In the app a tap opens the promo's link; here it is
 * drawn and leads nowhere, as the app's links to items are.
 *
 * Which promos show is drawn once per screen (`ctx.promos`, see `../promos.ts`), with the seed
 * the preview holds. The promo carries its id and slot, as on the website.
 */
import type { PromoItem, PromoSlot } from "@openodeon/schema";
import { imageModel, type ImageModel } from "../media.ts";
import { Picture } from "../picture.tsx";
import { drawPagePromos, promoParts, promosOf, type PromoDrawer } from "../promos.ts";
import type { RenderUrls, SiteData } from "../types.ts";
import type { AppContext } from "./contract.ts";
import { alpha } from "./css.ts";
import { sp } from "./tokens.ts";
import { PlaceholderArt } from "./ui.tsx";

export function AppPromo({
  ctx,
  item,
  slot,
}: {
  ctx: AppContext;
  item: PromoItem;
  slot: PromoSlot;
}) {
  const { image } = item;
  const contentType = ctx.data.get("media", image.id)?.contentType ?? "image/*";
  const model =
    ctx.media === "live"
      ? imageModel(
          ctx,
          { url: image.url, width: image.width, height: image.height, alt: image.alt, contentType },
          { width: 720, widths: [480, 720, 960, 1280] },
        )
      : null;
  return (
    <div class="oa-promo" data-odeon-promo={item.id} data-odeon-promo-slot={slot}>
      <span class="oa-promo-frame" style={`aspect-ratio:${image.width}/${image.height}`}>
        {model ? (
          <Picture image={model} sizes="100vw">
            <img
              src={model.src}
              srcset={model.srcset}
              sizes="100vw"
              width={image.width}
              height={image.height}
              alt={model.alt}
              loading="lazy"
              decoding="async"
            />
          </Picture>
        ) : (
          <PlaceholderArt seed={item.id} />
        )}
      </span>
    </div>
  );
}

/** The promo of a slot that shows one alone (a `promo@1` block), or null. */
export function appPromoOf(ctx: AppContext, key: string, slot: PromoSlot) {
  const [shown] = promosOf(ctx.promos, key);
  return shown ? <AppPromo ctx={ctx} item={shown.item} slot={slot} /> : null;
}

/** The promo that goes before group `index` of a block's list, or null. */
export function appGroupPromo(ctx: AppContext, key: string, slot: PromoSlot, index: number) {
  const shown = promosOf(ctx.promos, key).find((p) => p.before === index);
  return shown ? <AppPromo ctx={ctx} item={shown.item} slot={slot} /> : null;
}

/** The rows of a block's list cut where its promos go, each part with the promo that opens it. */
export function appListParts<T>(
  ctx: AppContext,
  key: string,
  slot: PromoSlot,
  rows: readonly T[],
): { promo: unknown; rows: T[] }[] {
  return promoParts(rows, promosOf(ctx.promos, key)).map((part) => ({
    promo: part.promo ? <AppPromo ctx={ctx} item={part.promo.item} slot={slot} /> : null,
    rows: part.rows,
  }));
}

/** The More screen's promo, for the frame that draws the More list. */
export interface AppMorePromo {
  promoId: string;
  /** The image at the list's width; null when the item has no address. */
  image: ImageModel | null;
  width: number;
  height: number;
  alt: string;
}

/**
 * The promo of the apps' More screen (`more`), drawn alone with the caller's seed as the apps
 * draw it: one promo or none, above the list's first row. The More list is not a screen of the
 * snapshot, so the admin's phone draws it around the frame and this hands it the promo. Null
 * without a drawer or with no candidate.
 */
export function appMorePromo(input: {
  data: SiteData;
  now: Date;
  urls: RenderUrls;
  promos?: PromoDrawer;
  onError?: (error: unknown) => void;
}): AppMorePromo | null {
  const drawn = drawPagePromos(
    input.promos,
    input.data.list?.("promos") ?? [],
    [{ key: "more", request: { slot: "more" } }],
    input.now,
    (error) => input.onError?.(error),
  );
  const [shown] = promosOf(drawn, "more");
  if (!shown) return null;
  const { image } = shown.item;
  const contentType = input.data.get("media", image.id)?.contentType ?? "image/*";
  return {
    promoId: shown.item.id,
    image: imageModel(
      { urls: input.urls },
      { url: image.url, width: image.width, height: image.height, alt: image.alt, contentType },
      { width: 720, widths: [480, 720, 960, 1280] },
    ),
    width: image.width,
    height: image.height,
    alt: image.alt ?? "",
  };
}

// A promo through an ungrouped lineup or places list stands 18 points from the rows around it, as
// one before a group does: the group's own gap is 8.
const THROUGH = ".oa-lineup-group>.oa-promo,.oa-places-group>.oa-promo";

export const appPromoCss = `
.oa-promo{padding-inline:var(--inset)}
${THROUGH}{margin-block:calc(${sp(18)} - 8px)}
${THROUGH.replaceAll(">.oa-promo", ">.oa-promo:first-child")}{margin-block-start:0}
.oa-promo-frame{position:relative;display:block;overflow:hidden;border-radius:var(--radius-small);background:var(--surface);box-shadow:inset 0 0 0 1px ${alpha("var(--border)", 70)}}
.oa-promo-frame>img{inline-size:100%;block-size:100%;object-fit:contain}
`;
