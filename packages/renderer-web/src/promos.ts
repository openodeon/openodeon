/**
 * Which promos a page or an app screen shows. The rules are the Rust core's (`crate::promo`, whose
 * doc comment is their specification): the renderer collects every slot of the page in reading
 * order, hands them to the caller's `drawPromos` in one call with one seed, and reads the answer
 * back by slot. The renderer holds no binding, so the caller passes the function: napi's on the
 * site, wasm's in the admin's preview.
 *
 * A slot is keyed by what renders it: a block by its id, a detail page or screen by `detail`.
 */
import { type BlockJson, isPreviewQuery, type PromoItem, type PromoSlot } from "@openodeon/schema";

/**
 * The slots that run through a list: a block's (`lineup`, `schedule`, `places`), or the apps'
 * search and favorites screens'.
 */
export type PromoListSlot = Extract<
  PromoSlot,
  "lineup" | "schedule" | "places" | "search" | "favorites"
>;

/** One slot of a page or screen, as the core reads it. */
export type PromoRequest =
  | { slot: "block"; promoIds?: string[] }
  | { slot: PromoListSlot; rows: number }
  | { slot: PromoListSlot; groups: number[] }
  | { slot: Extract<PromoSlot, "participant" | "session" | "place" | "activity">; targetId: string }
  | { slot: "more" };

/**
 * Whether a block holds the slot it asks for: a lineup's, schedule's or places block's list does
 * not when its query lists only a few items of it (`isPreviewQuery`), as a home's preview does.
 */
export function blockHoldsSlot(block: BlockJson, request: PromoRequest): boolean {
  if (!("rows" in request) && !("groups" in request)) return true;
  const props = block.props as { query?: Parameters<typeof isPreviewQuery>[0] } | undefined;
  return !isPreviewQuery(props?.query);
}

/** A promo a slot shows, and the row or group of a list it goes before (0 elsewhere). */
export interface PromoShown {
  before: number;
  promoId: string;
}

/**
 * The core's `drawPromos` as both bindings export it: the `promos` feed's items, the slots and
 * the result as JSON, `now` an RFC 3339 instant, `seed` a whole number from 0 to 2^32 - 1.
 */
export type DrawPromos = (items: string, slots: string, now: string, seed: number) => string;

/**
 * What the caller passes to draw promos: the core's function and the seed of this render. The
 * site draws a fresh random seed for each render; the admin's preview keeps one until the editor
 * asks to draw again. Never derive it from the clock.
 */
export interface PromoDrawer {
  draw: DrawPromos;
  seed: number;
}

/** The promos of one render. */
export interface PagePromos {
  /** The promos each slot shows, by its key, in the order of the list. */
  slots: ReadonlyMap<string, readonly PromoShown[]>;
  /** The feed's items, by id. */
  items: ReadonlyMap<string, PromoItem>;
  /** At least one slot shows a promo. */
  shown: boolean;
  /** The next instant a promo of these slots starts or stops: a cached page must not outlive it. */
  nextChange?: string;
}

/** A slot of a page and the key its renderer reads it back by. */
export interface KeyedRequest {
  key: string;
  request: PromoRequest;
}

/** The key of a detail page's or screen's slot. */
export const DETAIL_SLOT_KEY = "detail";

/**
 * Draws every slot of a page in one call. Undefined when there is nothing to draw: no drawer,
 * no slot, or no promo in the feed. A call that throws is reported, and the page shows no promo.
 */
export function drawPagePromos(
  drawer: PromoDrawer | undefined,
  items: readonly PromoItem[],
  requests: readonly KeyedRequest[],
  now: Date,
  report: (error: unknown) => void,
): PagePromos | undefined {
  if (!drawer || items.length === 0 || requests.length === 0) return undefined;
  let drawn: { slots: PromoShown[][]; nextChange?: string };
  try {
    drawn = JSON.parse(
      drawer.draw(
        JSON.stringify(items),
        JSON.stringify(requests.map((r) => r.request)),
        now.toISOString(),
        drawer.seed >>> 0,
      ),
    ) as typeof drawn;
  } catch (error) {
    report(error);
    return undefined;
  }
  const slots = new Map<string, readonly PromoShown[]>();
  requests.forEach((r, i) => slots.set(r.key, drawn.slots[i] ?? []));
  return {
    slots,
    items: new Map(items.map((item) => [item.id, item])),
    shown: drawn.slots.some((s) => s.length > 0),
    ...(drawn.nextChange ? { nextChange: drawn.nextChange } : {}),
  };
}

/** The promos a slot shows, each with its item. Empty without promos or for an unknown key. */
export function promosOf(
  promos: PagePromos | undefined,
  key: string,
): { before: number; item: PromoItem }[] {
  return (promos?.slots.get(key) ?? []).flatMap((s) => {
    const item = promos?.items.get(s.promoId);
    return item ? [{ before: s.before, item }] : [];
  });
}

/**
 * A list cut where promos go: each part with the promo that goes before it. A promo before row
 * or group `n` opens the part that starts there; the first part has none when no promo goes
 * before the first row.
 */
export function promoParts<T, P extends { before: number }>(
  rows: readonly T[],
  shown: readonly P[],
): { promo?: P; rows: T[] }[] {
  const at = new Map(shown.map((p) => [p.before, p]));
  const parts: { promo?: P; rows: T[] }[] = [];
  rows.forEach((row, i) => {
    const promo = at.get(i);
    if (promo || parts.length === 0) parts.push({ ...(promo ? { promo } : {}), rows: [] });
    parts.at(-1)!.rows.push(row);
  });
  return parts;
}
