/**
 * The app block registry: every block type of the app surface and its app renderer. This file is
 * the only place that names every block. A block is written in its own file
 * (`app/blocks/<name>.tsx`), never here.
 */
import type { BlockJson } from "@openodeon/schema";
import { escapeHtml } from "../../markdown.ts";
import { blockEdition } from "../../editions.ts";
import { showsAt } from "../../query.ts";
import { blockHoldsSlot, type KeyedRequest } from "../../promos.ts";
import type { AppBarItem, AppBlockRenderer, AppContext } from "../contract.ts";
import { appInEdition } from "../editions.ts";
import activities from "./activities.tsx";
import button from "./button.tsx";
import cards from "./cards.tsx";
import collection from "./collection.tsx";
import countdown from "./countdown.tsx";
import faq from "./faq.tsx";
import form from "./form.tsx";
import hero from "./hero.tsx";
import image from "./image.tsx";
import lineup from "./lineup.tsx";
import linkList from "./linkList.tsx";
import map from "./map.tsx";
import news from "./news.tsx";
import places from "./places.tsx";
import promo from "./promo.tsx";
import richText from "./richText.tsx";
import schedule from "./schedule.tsx";
import sponsors from "./sponsors.tsx";
import tickets from "./tickets.tsx";
import video from "./video.tsx";

const RENDERERS = [
  activities,
  button,
  cards,
  collection,
  countdown,
  faq,
  form,
  hero,
  image,
  lineup,
  linkList,
  map,
  news,
  places,
  promo,
  richText,
  schedule,
  sponsors,
  tickets,
  video,
] as unknown as readonly AppBlockRenderer[];

/** Every block type of the app surface, with its app renderer. */
export const APP_BLOCK_RENDERERS: ReadonlyMap<string, AppBlockRenderer> = new Map(
  RENDERERS.map((r) => [r.definition.type, r]),
);

/** Block types the app screen draws, sorted. */
export const APP_BLOCKS: readonly string[] = RENDERERS.map((r) => r.definition.type).sort();

/** The CSS of the given block types (every block by default), in registry order. */
export function appBlockCss(types?: Iterable<string>): string {
  const wanted = types ? new Set(types) : undefined;
  return RENDERERS.filter((r) => !wanted || wanted.has(r.definition.type))
    .map((r) => r.css)
    .join("");
}

/** `html` with `data-block-id` on its first element; unchanged when the block rendered nothing. */
function withBlockId(html: string, id: string): string {
  return html.replace(/^(\s*<[a-zA-Z][a-zA-Z0-9-]*)/, `$1 data-block-id="${escapeHtml(id)}"`);
}

/**
 * The promo slots of a screen's blocks placed for the current moment, in reading order: what the
 * screen draws in one call before its blocks are drawn. A block of another edition holds none,
 * nor does a list block that shows a few items of its list (`blockHoldsSlot`).
 */
export function appPromoRequests(ctx: AppContext, blocks: readonly BlockJson[]): KeyedRequest[] {
  const out: KeyedRequest[] = [];
  const visible = blocks.filter((b) => showsAt(b, ctx.moment));
  for (const block of visible) {
    const renderer = APP_BLOCK_RENDERERS.get(block.type);
    if (!renderer?.promo || blockEdition(block, ctx.snapshot.event.editionId)) continue;
    try {
      const request = renderer.promo({
        ctx,
        block,
        props: block.props,
        variant: variantOf(renderer, block),
        whole: visible.length === 1,
      });
      if (request && blockHoldsSlot(block, request)) out.push({ key: block.id, request });
    } catch {
      // Drawing the block throws the same, and reports it.
    }
  }
  return out;
}

function variantOf(renderer: AppBlockRenderer, block: BlockJson): string {
  const { definition } = renderer;
  return block.variant !== undefined && definition.variants.includes(block.variant)
    ? block.variant
    : definition.defaultVariant;
}

/**
 * One block as HTML, its root marked with `data-block-id`. Empty when the type is unknown, when
 * the block is not placed for the current moment, when the renderer returns nothing, when its
 * query names another edition the snapshot does not list, or when the renderer throws (reported
 * through `ctx.report`).
 */
export function renderAppBlock(shown: AppContext, block: BlockJson): string {
  const renderer = APP_BLOCK_RENDERERS.get(block.type);
  if (!renderer || !showsAt(block, shown.moment)) return "";
  // A block whose query names another edition is drawn in it, or not at all.
  const ctx = appInEdition(shown, blockEdition(block, shown.snapshot.event.editionId));
  if (!ctx) return "";
  try {
    const node = renderer.render({
      ctx,
      block,
      props: block.props,
      variant: variantOf(renderer, block),
    });
    if (node === null || node === undefined || typeof node === "boolean") return "";
    return withBlockId(String(node), block.id);
  } catch (error) {
    ctx.report({ blockId: block.id, blockType: block.type, error });
    return "";
  }
}

/**
 * A block as its whole screen, when its renderer draws one (a schedule, a full map). Null when it
 * does not, or declines: the block is then drawn among the screen's blocks.
 */
export function renderAppBlockScreen(shown: AppContext, block: BlockJson): string | null {
  const renderer = APP_BLOCK_RENDERERS.get(block.type);
  if (!renderer?.screen) return null;
  const ctx = appInEdition(shown, blockEdition(block, shown.snapshot.event.editionId));
  if (!ctx) return null;
  try {
    const node = renderer.screen({
      ctx,
      block,
      props: block.props,
      variant: variantOf(renderer, block),
    });
    if (node === null || node === undefined || typeof node === "boolean") return null;
    return withBlockId(String(node), block.id);
  } catch (error) {
    ctx.report({ blockId: block.id, blockType: block.type, error });
    return null;
  }
}

/** The title bar's buttons of a block drawn as its whole screen (`renderAppBlockScreen`). */
export function appBlockBar(shown: AppContext, block: BlockJson): AppBarItem[] {
  const renderer = APP_BLOCK_RENDERERS.get(block.type);
  if (!renderer?.bar) return [];
  const ctx = appInEdition(shown, blockEdition(block, shown.snapshot.event.editionId));
  if (!ctx) return [];
  try {
    return renderer.bar({ ctx, block, props: block.props, variant: variantOf(renderer, block) });
  } catch {
    // The screen's own render reports what throws.
    return [];
  }
}
