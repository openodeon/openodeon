/**
 * Block definitions. Every block is declared once with `defineBlock`:
 *
 * - `type`: `name@major`, e.g. `schedule@1`. A breaking change to a block is a new major.
 * - `surfaces`: where it can be placed.
 * - `props`: zod object with field metadata for the admin form. This is the stored schema:
 *   translatable props hold `{ locale: value }`, at any depth, and every one of them is optional.
 *   The flattened schema (`flatProps`, what a snapshot carries) is derived from it. A type named
 *   with `named()` inside props keeps its name in the flattened schema, which is the one codegen
 *   emits. A list of objects gives each item a stable `id`, so a translation follows its item.
 * - `variants`: display variants; the first is the default. A renderer that does not know a
 *   variant shows the default one.
 * - `children`: the block holds child blocks (`section`). A block with children cannot be a child.
 * - `fallback`: what a renderer that lacks this block shows.
 * - `fixtures`: stored blocks, used by golden tests on every platform after flattening. A fixture
 *   marked `venue` renders against the fixture event as a venue: its seasons, and the sessions of
 *   `fixtureVenueSessions` beside the festival's.
 *
 * `moments` of a placed block belong to the placement, not to its props. They sit
 * beside `props`, so a new major of a block never has to carry them over.
 */
import { z } from "zod";
import { named } from "../fields.ts";
import type { MessageDescriptor } from "../i18n.ts";
import { flattenSchema, translatablePaths } from "../locale.ts";

export const SURFACES = ["web", "app"] as const;
export type Surface = (typeof SURFACES)[number];

/**
 * When a placed block shows. A dated edition is `before` its window, `during` it, or `after` its
 * end; a perpetual event (a venue) is always `open`. Evaluated at render time.
 */
export const MOMENTS = ["before", "during", "after", "open"] as const;
export type Moment = (typeof MOMENTS)[number];
export const momentSchema = named("Moment", z.enum(MOMENTS));

/** `name@major`, e.g. `schedule@1`. */
export type BlockType = `${string}@${number}`;
export const BLOCK_TYPE = /^([a-z][A-Za-z0-9]*)@([1-9][0-9]*)$/;

/** A stored block's id, and a list item's: unique in its page, and usable in an XLIFF unit id. */
export const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Wire shape of a block in a layout snapshot. Props are already flattened to one locale. */
export interface BlockJson {
  id: string;
  type: string;
  /** One of the block's `variants`. Absent means the default variant. */
  variant?: string;
  props: Record<string, unknown>;
  /** Absent or empty: always shown. */
  moments?: Moment[];
  /** Only a block whose definition has `children`. */
  children?: BlockJson[];
}

/** A block as drafts and version bodies store it: translatable props hold `{ locale: value }`. */
export interface StoredBlock {
  id: string;
  type: string;
  variant?: string;
  props: Record<string, unknown>;
  moments?: Moment[];
  children?: StoredBlock[];
}

/**
 * `hide`: the block is left out of the compiled layout. `unwrap`: its children take its place.
 */
export type BlockFallback = "hide" | "unwrap";

export interface BlockFixture {
  name: string;
  block: StoredBlock;
  /** Rendered against the fixture event as a venue (see `fixtures`). */
  venue?: boolean;
}

export interface DefineBlockInput<T extends BlockType, P extends z.ZodObject> {
  type: T;
  label: MessageDescriptor;
  surfaces: readonly Surface[];
  props: P;
  variants: readonly [string, ...string[]];
  children?: boolean;
  fallback: BlockFallback;
  fixtures: readonly BlockFixture[];
}

export interface BlockDefinition<
  T extends BlockType = BlockType,
  P extends z.ZodObject = z.ZodObject,
> extends DefineBlockInput<T, P> {
  /** Type without the major, e.g. `schedule`. */
  name: string;
  major: number;
  defaultVariant: string;
  children: boolean;
  /** Props flattened to one locale, as a snapshot carries them. Named `<Base>Props`. */
  flatProps: z.ZodObject;
  /** Where the translatable values of `props` are: `heading`, `items.*.caption`, `link.label`. */
  translatable: string[];
}

/** Pascal-case base name used by codegen: `schedule@1` → `Schedule`, `schedule@2` → `ScheduleV2`. */
export function blockBaseName(type: string): string {
  const m = BLOCK_TYPE.exec(type);
  if (!m) throw new Error(`invalid block type "${type}"`);
  const base = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1);
  return m[2] === "1" ? base : `${base}V${m[2]}`;
}

export function parseBlockType(type: string): { name: string; major: number } | null {
  const m = BLOCK_TYPE.exec(type);
  return m ? { name: m[1]!, major: Number(m[2]) } : null;
}

export function defineBlock<const T extends BlockType, P extends z.ZodObject>(
  input: DefineBlockInput<T, P>,
): BlockDefinition<T, P> {
  const parsed = parseBlockType(input.type);
  if (!parsed) throw new Error(`invalid block type "${input.type}"`);
  if (input.surfaces.length === 0) throw new Error(`${input.type}: no surfaces`);
  const children = input.children ?? false;
  if (input.fallback === "unwrap" && !children) {
    throw new Error(`${input.type}: only a block with children can unwrap`);
  }
  named(`${blockBaseName(input.type)}Props`, input.props);
  return {
    ...input,
    name: parsed.name,
    major: parsed.major,
    defaultVariant: input.variants[0],
    children,
    flatProps: flattenSchema(input.props) as z.ZodObject,
    translatable: translatablePaths(input.props),
  };
}
