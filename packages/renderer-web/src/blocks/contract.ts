/**
 * The contract between the shell and a block renderer.
 *
 * A block is one file, `blocks/<name>.tsx`, whose default export is `defineBlockRenderer(...)`.
 * The registry in `blocks/index.tsx` imports every file.
 *
 * The renderer gets flattened props typed from the schema, the render context, and the rendered
 * children of a `section`. It returns one root element, or `null` to render nothing. The shell
 * puts `data-block-id` on that root, evaluates `moments`, keeps the one-`<h1>` rule and catches a
 * renderer that throws.
 */
import type { BlockDefinition, BlockJson } from "@openodeon/schema";
import type { Child } from "hono/jsx";
import type { PromoRequest } from "../promos.ts";
import type { FeedName, RenderContext } from "../types.ts";

/**
 * A stored type as one locale carries it: every translatable value (`{ locale: text }`) is its
 * text. A map of anything but text (a query's `data` filter) is kept.
 */
export type Flat<T> = T extends readonly (infer U)[]
  ? Flat<U>[]
  : T extends object
    ? string extends keyof T
      ? T[string] extends string
        ? string
        : T
      : { [K in keyof T]: Flat<T[K]> }
    : T;

/** What a zod schema parses to, without importing zod. */
type Output<S> = S extends { _zod: { output: infer O } } ? O : never;

/** The flattened props of a block definition, as a snapshot carries them (`flatProps`). */
export type BlockPropsOf<D extends BlockDefinition> = Flat<Output<D["props"]>>;

export interface BlockRenderProps<D extends BlockDefinition = BlockDefinition> {
  ctx: RenderContext;
  /** The block as the snapshot holds it: `id`, `type`, `variant`, `moments`. */
  block: BlockJson;
  props: BlockPropsOf<D>;
  /** One of the definition's variants: the default one when the block names none or an unknown one. */
  variant: string;
  /** The rendered children of a block that holds some (`section`). Empty otherwise. */
  children: Child;
}

export type BlockRender<D extends BlockDefinition = BlockDefinition> = (
  props: BlockRenderProps<D>,
) => Child;

export interface BlockRenderer<D extends BlockDefinition = BlockDefinition> {
  definition: D;
  render: BlockRender<D>;
  /** The block's own CSS. Logical properties only. */
  css: string;
  /**
   * Feeds the block reads besides the source of its `query` prop and `media`: the places a
   * schedule names, the tags a lineup groups by. The caller syncs them before rendering
   * (`routeFeeds`).
   */
  reads: readonly FeedName[];
  /**
   * The promo slot the block holds, for the page's one draw before its blocks render: a
   * `promo@1` block, or the list of a lineup, a schedule or a places block with the shape of its
   * rows. Null when it holds none as it will render. The block reads what was drawn from
   * `ctx.promos` by its id.
   */
  promo?: (props: Omit<BlockRenderProps<D>, "children">) => PromoRequest | null;
}

export function defineBlockRenderer<D extends BlockDefinition>(input: {
  definition: D;
  render: BlockRender<D>;
  css?: string;
  reads?: readonly FeedName[];
  promo?: BlockRenderer<D>["promo"];
}): BlockRenderer<D> {
  return {
    definition: input.definition,
    render: input.render,
    css: input.css ?? "",
    reads: input.reads ?? [],
    ...(input.promo ? { promo: input.promo } : {}),
  };
}
