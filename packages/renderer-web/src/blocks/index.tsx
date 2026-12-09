/**
 * The block registry: every block type of the schema and its renderer. `SUPPORTED_BLOCKS`, the web
 * client's capability set, is the types whose file holds a renderer and not a stub.
 *
 * This file is the only place that names every block. A block is added or written in its own
 * file (`blocks/<name>.tsx`), never here.
 */
import type { BlockJson, SnapshotEvent } from "@openodeon/schema";
import { raw } from "hono/html";
import { blockEdition, editionFeed, inEdition } from "../editions.ts";
import { escapeHtml } from "../markdown.ts";
import { blockHoldsSlot, type KeyedRequest } from "../promos.ts";
import { flatBlocks } from "../query.ts";
import type { FeedName, RenderContext } from "../types.ts";
import activities from "./activities.tsx";
import button from "./button.tsx";
import cards from "./cards.tsx";
import collection from "./collection.tsx";
import type { BlockRenderer } from "./contract.ts";
import countdown from "./countdown.tsx";
import embed from "./embed.tsx";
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
import section from "./section.tsx";
import sponsors from "./sponsors.tsx";
import tickets from "./tickets.tsx";
import video from "./video.tsx";

const RENDERERS: readonly BlockRenderer[] = [
  activities,
  button,
  cards,
  collection,
  countdown,
  embed,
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
  section,
  sponsors,
  tickets,
  video,
];

/** Every block type of the schema, with its renderer. */
export const BLOCK_RENDERERS: ReadonlyMap<string, BlockRenderer> = new Map(
  RENDERERS.map((r) => [r.definition.type, r]),
);

/** Block types this renderer draws: the web client's capability set, sorted. */
export const SUPPORTED_BLOCKS: readonly string[] = RENDERERS.map((r) => r.definition.type).sort();

/** The CSS of the given block types (every block by default), in registry order. */
export function blockCss(types?: Iterable<string>): string {
  const wanted = types ? new Set(types) : undefined;
  return RENDERERS.filter((r) => !wanted || wanted.has(r.definition.type))
    .map((r) => r.css)
    .join("");
}

/**
 * The feeds a list of blocks reads: each query's source and what each renderer declares. A custom
 * collection's query reads `collection:<key>` and `collections`, whose schema presents its items.
 * A block whose query names another edition reads that edition's feeds (`<feed>@<id>`), and none
 * when the snapshot's `event` does not list it.
 */
export function blockFeeds(blocks: readonly BlockJson[], event?: SnapshotEvent): Set<string> {
  const feeds = new Set<string>();
  for (const block of flatBlocks(blocks)) {
    const renderer = BLOCK_RENDERERS.get(block.type);
    if (!renderer) continue;
    const edition = blockEdition(block, event?.editionId ?? null);
    if (edition && !event?.editions?.[edition]) continue;
    const add = (feed: string) => feeds.add(editionFeed(feed, edition));
    for (const feed of renderer.reads) add(feed satisfies FeedName);
    // Promos are the edition shown's: a block of another edition holds no slot.
    if (renderer.promo && !edition) feeds.add("promos");
    const query = block.props.query as { source?: unknown; collection?: unknown } | undefined;
    if (typeof query?.source !== "string") continue;
    if (query.source !== "custom") add(query.source);
    else if (typeof query.collection === "string") {
      add(`collection:${query.collection}`);
      feeds.add("collections");
    }
  }
  return feeds;
}

function variantOf(renderer: BlockRenderer, block: BlockJson): string {
  const { definition } = renderer;
  return block.variant !== undefined && definition.variants.includes(block.variant)
    ? block.variant
    : definition.defaultVariant;
}

/**
 * The promo slots of a page's blocks, already filtered to the current moment, in reading order:
 * what the page draws in one call before its blocks render. A block of another edition holds
 * none, nor does a list block that shows a few items of its list (`blockHoldsSlot`). A block whose
 * slot cannot be worked out holds none; its render reports what threw.
 */
export function blockPromoRequests(
  ctx: RenderContext,
  blocks: readonly BlockJson[],
): KeyedRequest[] {
  const out: KeyedRequest[] = [];
  for (const block of flatBlocks(blocks)) {
    const renderer = BLOCK_RENDERERS.get(block.type);
    if (!renderer?.promo || blockEdition(block, ctx.snapshot.event.editionId)) continue;
    try {
      const request = renderer.promo({
        ctx,
        block,
        props: block.props,
        variant: variantOf(renderer, block),
      });
      if (request && blockHoldsSlot(block, request)) out.push({ key: block.id, request });
    } catch {
      // Rendering the block throws the same, and reports it.
    }
  }
  return out;
}

/** `html` with `data-block-id` on its first element; unchanged when the block rendered nothing. */
function withBlockId(html: string, id: string): string {
  return html.replace(/^(\s*<[a-zA-Z][a-zA-Z0-9-]*)/, `$1 data-block-id="${escapeHtml(id)}"`);
}

/**
 * One block as HTML, its root marked with `data-block-id`. Empty when the type is unknown,
 * when the renderer returns nothing, when a block that holds children has none to show, or
 * when the renderer throws (reported through `ctx.report`).
 */
export function renderBlock(shown: RenderContext, block: BlockJson): string {
  const renderer = BLOCK_RENDERERS.get(block.type);
  if (!renderer) return "";
  // A block whose query names another edition is rendered in it, or not at all.
  const ctx = inEdition(shown, blockEdition(block, shown.snapshot.event.editionId));
  if (!ctx) return "";
  const { definition } = renderer;
  let children = "";
  if (definition.children) {
    children = (block.children ?? []).map((child) => renderBlock(ctx, child)).join("");
    if (children === "") return "";
  }
  const variant = variantOf(renderer, block);
  try {
    const node = renderer.render({
      ctx,
      block,
      props: block.props,
      variant,
      children: raw(children),
    });
    if (node === null || node === undefined || typeof node === "boolean") return "";
    return withBlockId(String(node), block.id);
  } catch (error) {
    ctx.report({ blockId: block.id, blockType: block.type, error });
    return "";
  }
}

const H1 = /<h1[\s>]/;

/** Every `<h1>` of a block as an `<h2>`, attributes kept: the page's `<h1>` is already placed. */
function demoteHeadings(html: string): string {
  return html.replace(/<h1(?=[\s>])/g, "<h2").replace(/<\/h1>/g, "</h2>");
}

/**
 * The first block heading (`BlockHeading`, an `<h2>`) as an `<h1 class="h2">`, its own classes
 * kept. Null without one: an `<h2>` a block uses for its groups is not the page's heading.
 */
function promoteHeading(html: string): string | null {
  const open = /<h2(\s+class="block-heading[^>]*)>/.exec(html);
  if (!open) return null;
  const attrs = open[1] ?? "";
  const classed = /\sclass="([^"]*)"/.exec(attrs);
  const rest = classed ? attrs.replace(classed[0], "") : attrs;
  const h1 = `<h1 class="h2${classed?.[1] ? ` ${classed[1]}` : ""}"${rest}>`;
  const afterOpen = open.index + open[0].length;
  const close = html.indexOf("</h2>", afterOpen);
  if (close === -1) return null;
  return `${html.slice(0, open.index)}${h1}${html.slice(afterOpen, close)}</h1>${html.slice(close + "</h2>".length)}`;
}

/**
 * The blocks of a page, already filtered to the current moment. Every page has exactly one
 * `<h1>`: a hero carries it, and any `<h1>` after the first becomes an `<h2>` with the same
 * classes. Without a hero the first block heading (`<h2>`) is promoted, keeping its size through
 * the class `h2`. When no block carries a heading at all, the page title is the `<h1>`, shown
 * above the blocks: a page of text or a programme then opens with its name, and a page without
 * blocks is not blank. `titleHidden` keeps it for screen readers only (the home page, whose title
 * names nothing the header does not).
 */
export function Blocks({
  ctx,
  blocks,
  title,
  titleHidden,
}: {
  ctx: RenderContext;
  blocks: readonly BlockJson[];
  title: string;
  titleHidden?: boolean;
}) {
  const hasHero = flatBlocks(blocks).some((b) => b.type.startsWith("hero@"));
  let needsH1 = true;
  const rendered = blocks.map((block) => {
    const html = renderBlock(ctx, block);
    if (!needsH1) return demoteHeadings(html);
    if (hasHero) {
      if (!H1.test(html)) return html;
      needsH1 = false;
      // The first `<h1>` stays; the same block may hold more (a section with two heroes).
      const at = html.search(H1);
      const end = html.indexOf("</h1>", at) + "</h1>".length;
      return html.slice(0, end) + demoteHeadings(html.slice(end));
    }
    const promoted = promoteHeading(html);
    if (promoted === null) return html;
    needsH1 = false;
    return promoted;
  });
  return (
    <>
      {!needsH1 ? null : titleHidden ? (
        <h1 class="visually-hidden">{title}</h1>
      ) : (
        <div class="band page-head">
          <div class="wrap">
            <h1 class="page-title">{title}</h1>
          </div>
        </div>
      )}
      {raw(rendered.join(""))}
    </>
  );
}
