/**
 * The block registry: every block type the schema defines, by `name@major`.
 */
import { z } from "zod";
import { named } from "../fields.ts";
import { linksFitSurface } from "../link.ts";
import { activitiesBlock } from "./activities.ts";
import { buttonBlock } from "./button.ts";
import { cardsBlock } from "./cards.ts";
import { collectionBlock } from "./collection.ts";
import { countdownBlock } from "./countdown.ts";
import {
  BLOCK_ID,
  momentSchema,
  type BlockDefinition,
  type BlockJson,
  type StoredBlock,
  type Surface,
} from "./define.ts";
import { embedBlock } from "./embed.ts";
import { faqBlock } from "./faq.ts";
import { formBlock } from "./form.ts";
import { heroBlock } from "./hero.ts";
import { imageBlock } from "./image.ts";
import { lineupBlock } from "./lineup.ts";
import { linkListBlock } from "./linkList.ts";
import { mapBlock } from "./map.ts";
import { newsBlock } from "./news.ts";
import { placesBlock } from "./places.ts";
import { promoBlock } from "./promo.ts";
import { richTextBlock } from "./richText.ts";
import { scheduleBlock } from "./schedule.ts";
import { sectionBlock } from "./section.ts";
import { sponsorsBlock } from "./sponsors.ts";
import { ticketsBlock } from "./tickets.ts";
import { videoBlock } from "./video.ts";

/** A page holds at most this many blocks, children included. */
export const PAGE_BLOCKS_MAX = 200;

type Option = z.ZodObject;

/** A union of block options by `type`, with the children of the blocks that hold some. */
function union<B>(
  defs: readonly BlockDefinition[],
  option: (d: BlockDefinition, children?: z.ZodType) => Option,
): z.ZodType<B> {
  const leafOf = new Map(defs.filter((d) => !d.children).map((d) => [d, option(d)]));
  const leaves = [...leafOf.values()];
  const asUnion = (options: Option[]) => {
    const [first, ...rest] = options;
    if (!first) throw new Error("empty block registry");
    return z.discriminatedUnion("type", [first, ...rest]);
  };
  if (leaves.length === defs.length) return asUnion(leaves) as unknown as z.ZodType<B>;
  // A block with children holds blocks without: one level.
  const children = z.array(asUnion(leaves));
  return asUnion(defs.map((d) => leafOf.get(d) ?? option(d, children))) as unknown as z.ZodType<B>;
}

export class BlockRegistry {
  readonly #byType = new Map<string, BlockDefinition>();
  #wire: z.ZodType<BlockJson> | undefined;
  #stored: z.ZodType<StoredBlock> | undefined;
  readonly #pageBlocks = new Map<Surface, z.ZodType<StoredBlock[]>>();

  constructor(defs: readonly BlockDefinition[]) {
    for (const d of defs) {
      if (this.#byType.has(d.type)) throw new Error(`duplicate block type ${d.type}`);
      this.#byType.set(d.type, d);
    }
  }

  get(type: string): BlockDefinition | undefined {
    return this.#byType.get(type);
  }

  /** All definitions, sorted by type. */
  all(): BlockDefinition[] {
    return [...this.#byType.values()].sort((a, b) =>
      a.type < b.type ? -1 : a.type > b.type ? 1 : 0,
    );
  }

  /** Sorted block types. */
  types(): string[] {
    return this.all().map((d) => d.type);
  }

  /** Highest major of a block name. */
  latest(name: string): BlockDefinition | undefined {
    let best: BlockDefinition | undefined;
    for (const d of this.#byType.values()) {
      if (d.name === name && (!best || d.major > best.major)) best = d;
    }
    return best;
  }

  /**
   * Strict wire schema of one block: `{ id, type, variant?, props, moments?, children? }` for a
   * known type with valid flattened props. `variant` is one of the block's variants. `children`
   * exists on blocks that hold some, and none of them is such a block.
   */
  blockSchema(): z.ZodType<BlockJson> {
    this.#wire ??= named(
      "Block",
      union<BlockJson>(this.all(), (d, children) =>
        z.object({
          id: z.string().min(1),
          type: z.literal(d.type),
          variant: z.enum(d.variants).optional(),
          props: d.flatProps,
          moments: z.array(momentSchema).optional(),
          ...(children ? { children: children.optional() } : {}),
        }),
      ),
    );
    return this.#wire;
  }

  /**
   * Strict schema of one stored block: a known type, its stored props (translatable values are
   * `{ locale: value }`), and the placement key `moments`.
   */
  storedBlockSchema(): z.ZodType<StoredBlock> {
    this.#stored ??= named(
      "StoredBlock",
      union<StoredBlock>(this.all(), (d, children) =>
        z.object({
          id: z.string().regex(BLOCK_ID),
          type: z.literal(d.type),
          variant: z.enum(d.variants).optional(),
          props: d.props,
          moments: z.array(momentSchema).optional(),
          ...(children ? { children: children.optional() } : {}),
        }),
      ),
    );
    return this.#stored;
  }

  /**
   * The blocks of a page (`web`) or of an app screen (`app`): stored blocks of types defined for
   * the surface, at most `PAGE_BLOCKS_MAX` with their children, each id unique in the page,
   * children included, and no link of a kind the surface refuses (`LINK_KINDS_REFUSED`). No block
   * of the `app` surface holds children, so a screen's blocks are a flat list.
   */
  pageBlocksSchema(surface: Surface = "web"): z.ZodType<StoredBlock[]> {
    const withChildren = (blocks: StoredBlock[]) =>
      blocks.flatMap((b) => [b, ...(b.children ?? [])]);
    const cached = this.#pageBlocks.get(surface);
    if (cached) return cached;
    const schema = z
      .array(this.storedBlockSchema())
      .refine(
        (blocks) =>
          withChildren(blocks).every((b) => this.#byType.get(b.type)?.surfaces.includes(surface)),
        { message: "block_not_on_surface" },
      )
      .refine((blocks) => withChildren(blocks).length <= PAGE_BLOCKS_MAX, {
        message: "too_many_blocks",
      })
      .refine(
        (blocks) => {
          const ids = withChildren(blocks).map((b) => b.id);
          return new Set(ids).size === ids.length;
        },
        { message: "duplicate_block_id" },
      )
      .refine(
        (blocks) =>
          withChildren(blocks).every((b) => {
            const def = this.#byType.get(b.type);
            return !def || linksFitSurface(def.props, b.props, surface);
          }),
        { message: "link_kind_refused" },
      );
    this.#pageBlocks.set(surface, schema);
    return schema;
  }
}

export const blockRegistry = new BlockRegistry([
  activitiesBlock,
  buttonBlock,
  cardsBlock,
  collectionBlock,
  countdownBlock,
  embedBlock,
  faqBlock,
  formBlock,
  heroBlock,
  imageBlock,
  lineupBlock,
  linkListBlock,
  mapBlock,
  newsBlock,
  placesBlock,
  promoBlock,
  richTextBlock,
  scheduleBlock,
  sectionBlock,
  sponsorsBlock,
  ticketsBlock,
  videoBlock,
]);
