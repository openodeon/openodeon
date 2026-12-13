/**
 * The contract between the app screen's shell and a block's app renderer.
 *
 * A block is one file, `app/blocks/<name>.tsx`, whose default export is `defineAppBlock(...)`. It
 * draws the block as the iPhone app does (`apps/ios/Sources/BlockRegistry/Blocks`), as HTML, and
 * returns one root element, or `null` when the block shows nothing (a data block whose query
 * resolves to nothing, a link that does not resolve): the shell then leaves it out, as the app
 * does. The shell puts `data-block-id` on the root, evaluates `moments` and catches a renderer
 * that throws.
 */
import type {
  BlockDefinition,
  BlockJson,
  LayoutSnapshot,
  Moment,
  SnapshotApp,
  SnapshotEvent,
} from "@openodeon/schema";
import type { Child } from "hono/jsx";
import type { BlockPropsOf } from "../blocks/contract.ts";
import type { Translate } from "../context.ts";
import type { PagePromos, PromoRequest } from "../promos.ts";
import type { TimeFormat } from "../time.ts";
import type { FeedName, RenderAssets, RenderError, RenderUrls, SiteData } from "../types.ts";
import type { AppTokens } from "./tokens.ts";

export type AppScreen = LayoutSnapshot["screens"][number];

/** What every app block and helper renders with. Built once per `renderAppScreen` call. */
export interface AppContext {
  snapshot: LayoutSnapshot;
  app: SnapshotApp;
  event: SnapshotEvent;
  /** The screen being drawn. Absent when the snapshot holds no such screen. */
  screen?: AppScreen;
  data: SiteData;
  /** BCP 47 tag of the interface and of dates and numbers. */
  locale: string;
  /** IANA time zone of the edition: times are shown in it. */
  timeZone: string;
  now: Date;
  moment: Moment;
  /**
   * What the person picked on this screen, as the phone frame holds it between renders: a
   * schedule's `day`, `view` and `favorites`, a `tag`. `selfHref` writes links that set them.
   */
  query: URLSearchParams;
  urls: RenderUrls;
  assets: RenderAssets;
  /** `placeholder` draws a box where a block would frame another site (a video's player). */
  frames: "live" | "placeholder";
  /**
   * `placeholder` draws the app's placeholder art in place of every picture, as the app does
   * while one loads: what the parity check compares with the app's golden images.
   */
  media: "live" | "placeholder";
  /** The apps' strings (`app` catalog) in `locale`, with the event's overrides. */
  t: Translate;
  /** Dates and times in the edition's time zone and `locale`. */
  format: TimeFormat;
  tokens: AppTokens;
  /** The favorites (`session:<id>`, `participant:<id>`). */
  favorites: ReadonlySet<string>;
  /**
   * Set while drawing in another edition than the one the snapshot is of (`appInEdition`): the
   * context of that one. `event`, `timeZone`, `format` and `data` are then the other edition's.
   */
  shown?: AppContext;
  /**
   * The promos of the screen, drawn before its blocks are. Absent when none was drawn.
   */
  promos?: PagePromos;
  /** Reports a block that threw. */
  report(error: RenderError): void;
}

export interface AppBlockProps<D extends BlockDefinition = BlockDefinition> {
  ctx: AppContext;
  /** The block as the snapshot holds it: `id`, `type`, `variant`, `moments`. */
  block: BlockJson;
  props: BlockPropsOf<D>;
  /** One of the definition's variants: the default one when the block names none or an unknown one. */
  variant: string;
}

export type AppBlockRender<D extends BlockDefinition = BlockDefinition> = (
  props: AppBlockProps<D>,
) => Child;

/**
 * A button a screen puts in the app's title bar, after search: a schedule's favorites filter and
 * its switch between the grid and the list. The bar is the frame's, so the frame draws it; a tap
 * draws the screen again with `query` as what was picked on it.
 */
export interface AppBarItem {
  id: string;
  icon: "heart" | "list" | "grid";
  /** Its accessible name, in the interface locale. */
  label: string;
  /** The screen's picks once tapped, as a query string. */
  query: string;
  /** A toggle's state; absent for a button that is none. */
  on?: boolean;
}

export interface AppBlockRenderer<D extends BlockDefinition = BlockDefinition> {
  definition: D;
  render: AppBlockRender<D>;
  /**
   * The block as a whole screen, when it is the only block the screen shows and the app draws
   * such a screen its own way (a schedule with its day picker under the bar, a full map). Returns
   * `null` to be drawn as a block like any other.
   */
  screen?: AppBlockRender<D>;
  /** The buttons the block's whole screen has in the title bar (`screen` draws none of them). */
  bar?: (props: AppBlockProps<D>) => AppBarItem[];
  /** The block's own CSS. Logical properties only. */
  css: string;
  /** Feeds the block reads besides the source of its `query` prop and `media`. */
  reads: readonly FeedName[];
  /**
   * The promo slot the block holds, for the screen's one draw: a `promo@1` block, or the list of
   * a lineup, a schedule or a places block with the shape of its rows. `whole`: the block is the
   * screen's only one, which the app may draw as the whole screen.
   */
  promo?: (props: AppBlockProps<D> & { whole: boolean }) => PromoRequest | null;
}

export function defineAppBlock<D extends BlockDefinition>(input: {
  definition: D;
  render: AppBlockRender<D>;
  screen?: AppBlockRender<D>;
  bar?: AppBlockRenderer<D>["bar"];
  css?: string;
  reads?: readonly FeedName[];
  promo?: AppBlockRenderer<D>["promo"];
}): AppBlockRenderer<D> {
  return {
    definition: input.definition,
    render: input.render,
    ...(input.screen ? { screen: input.screen } : {}),
    ...(input.bar ? { bar: input.bar } : {}),
    css: input.css ?? "",
    reads: input.reads ?? [],
    ...(input.promo ? { promo: input.promo } : {}),
  };
}
