/**
 * The block catalog as the page editor shows it: each block's group,
 * description, icon, variant names and variant glyphs, a short summary of a placed block for the outline, and a new
 * block made from the definition's fixtures.
 *
 * A new block starts from the structure of the variant's fixture, the first block of
 * `defineBlock`'s fixtures being the definition's good defaults: its query, its list items, its
 * settings. Fixtures name media, pages, items and forms that exist only in tests, and hold a demo
 * festival's texts and addresses, so references and links are dropped (a page write refuses an id
 * that names nothing), texts become generic placeholders from the admin's catalog (`Starter`), and
 * every block and list item gets a new id.
 */
import { newBlockId } from "@openodeon/document";
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import {
  blockRegistry,
  PAGE_BLOCKS_MAX,
  type BlockDefinition,
  type LinkTarget,
  type StoredBlock,
} from "@openodeon/schema";
import {
  CalendarClock,
  CalendarDays,
  CalendarRange,
  CircleHelp,
  ClipboardList,
  Clapperboard,
  CodeXml,
  Handshake,
  Images,
  AppWindow,
  ChartGantt,
  Columns2,
  Columns4,
  GalleryHorizontal,
  GalleryThumbnails,
  Image as ImageIcon,
  LayoutGrid,
  LayoutList,
  Link2,
  List,
  ListCollapse,
  Map as MapIcon,
  MapPin,
  Maximize,
  MicVocal,
  Minus,
  MousePointerClick,
  Newspaper,
  PanelRight,
  Play,
  RectangleEllipsis,
  RectangleHorizontal,
  Rows2,
  Rows3,
  Shapes,
  ShoppingCart,
  Sparkles,
  Square,
  Store,
  TextAlignCenter,
  TextAlignStart,
  TextCursorInput,
  Ticket,
  Timer,
  Type,
  Box,
  type LucideIcon,
} from "lucide-react";
import { describeEntity, type FieldDesc } from "../forms/describe.ts";

export { PAGE_BLOCKS_MAX };

export type BlockGroup = "content" | "program" | "engagement" | "layout";

export const GROUPS: readonly { id: BlockGroup; label: MessageDescriptor }[] = [
  { id: "content", label: msg("admin.site.editor.group.content", "Content") },
  { id: "program", label: msg("admin.site.editor.group.program", "Program") },
  { id: "engagement", label: msg("admin.site.editor.group.engagement", "Engagement") },
  { id: "layout", label: msg("admin.site.editor.group.layout", "Layout") },
];

interface BlockInfo {
  group: BlockGroup;
  icon: LucideIcon;
  description: MessageDescriptor;
}

/** By block name (the type without its major). */
const INFO: Record<string, BlockInfo> = {
  hero: {
    group: "content",
    icon: Sparkles,
    description: msg(
      "admin.site.editor.block.hero",
      "The opening of a page: a big heading over an image or on its own.",
    ),
  },
  richText: {
    group: "content",
    icon: TextAlignStart,
    description: msg("admin.site.editor.block.rich_text", "Paragraphs, lists and links."),
  },
  image: {
    group: "content",
    icon: Images,
    description: msg("admin.site.editor.block.image", "One image, a grid or a carousel."),
  },
  video: {
    group: "content",
    icon: Clapperboard,
    description: msg("admin.site.editor.block.video", "A YouTube or Vimeo video."),
  },
  cards: {
    group: "content",
    icon: LayoutGrid,
    description: msg(
      "admin.site.editor.block.cards",
      "Cards with an image, a heading, a text and a link.",
    ),
  },
  button: {
    group: "content",
    icon: MousePointerClick,
    description: msg("admin.site.editor.block.button", "One button that leads somewhere."),
  },
  linkList: {
    group: "content",
    icon: Link2,
    description: msg("admin.site.editor.block.link_list", "A list of links or buttons."),
  },
  lineup: {
    group: "program",
    icon: MicVocal,
    description: msg("admin.site.editor.block.lineup", "The artists and speakers of the edition."),
  },
  activities: {
    group: "program",
    icon: Shapes,
    description: msg(
      "admin.site.editor.block.activities",
      "The edition's activities, with their type and next session, and filters for visitors.",
    ),
  },
  schedule: {
    group: "program",
    icon: CalendarClock,
    description: msg(
      "admin.site.editor.block.schedule",
      "Sessions as a list, a timetable, an agenda by month or a calendar.",
    ),
  },
  places: {
    group: "program",
    icon: MapPin,
    description: msg("admin.site.editor.block.places", "Stages, rooms and places, or a map."),
  },
  map: {
    group: "program",
    icon: MapIcon,
    description: msg(
      "admin.site.editor.block.map",
      "One of the edition's maps, with its shapes and its places.",
    ),
  },
  news: {
    group: "program",
    icon: Newspaper,
    description: msg("admin.site.editor.block.news", "The latest articles."),
  },
  faq: {
    group: "program",
    icon: CircleHelp,
    description: msg("admin.site.editor.block.faq", "Questions and answers."),
  },
  sponsors: {
    group: "program",
    icon: Handshake,
    description: msg("admin.site.editor.block.sponsors", "Partner logos, by tier or as a strip."),
  },
  collection: {
    group: "program",
    icon: LayoutList,
    description: msg(
      "admin.site.editor.block.collection",
      "The items of one of the event's collections, as cards.",
    ),
  },
  tickets: {
    group: "engagement",
    icon: Ticket,
    description: msg(
      "admin.site.editor.block.tickets",
      "Ticket types with their prices and availability.",
    ),
  },
  countdown: {
    group: "engagement",
    icon: Timer,
    description: msg(
      "admin.site.editor.block.countdown",
      "The time left until the edition starts, or until a date.",
    ),
  },
  promo: {
    group: "engagement",
    icon: GalleryThumbnails,
    description: msg(
      "admin.site.editor.block.promo",
      "A partner's banner, drawn by weight among the banners placed in blocks, or among the ones you choose.",
    ),
  },
  form: {
    group: "engagement",
    icon: ClipboardList,
    description: msg("admin.site.editor.block.form", "One of the event's forms."),
  },
  embed: {
    group: "engagement",
    icon: CodeXml,
    description: msg(
      "admin.site.editor.block.embed",
      "Another site's page in a frame: a shop, a map.",
    ),
  },
  section: {
    group: "layout",
    icon: Rows3,
    description: msg(
      "admin.site.editor.block.section",
      "Groups blocks, stacked or side by side, on a background.",
    ),
  },
};

/**
 * Blocks the preview's renderers do not draw, on the website or in the app: the outline says so
 * instead of "shows nothing". The renderers draw every block type, so it is empty.
 */
export const PREVIEW_NOT_DRAWN: ReadonlySet<string> = new Set<string>();

const UNKNOWN: BlockInfo = {
  group: "content",
  icon: Box,
  description: msg("admin.site.editor.block.unknown", "A block this version does not know."),
};

/** Variant names, shared by the blocks that have them. */
const VARIANTS: Record<string, MessageDescriptor> = {
  image: msg("admin.site.editor.variant.image", "Image"),
  poster: msg("admin.site.editor.variant.poster", "Poster"),
  minimal: msg("admin.site.editor.variant.minimal", "Text only"),
  prose: msg("admin.site.editor.variant.prose", "Text"),
  centered: msg("admin.site.editor.variant.centered", "Centered"),
  single: msg("admin.site.editor.variant.single", "Single"),
  grid: msg("admin.site.editor.variant.grid", "Grid"),
  carousel: msg("admin.site.editor.variant.carousel", "Carousel"),
  embed: msg("admin.site.editor.variant.embed", "Player"),
  primary: msg("admin.site.editor.variant.primary", "Primary"),
  secondary: msg("admin.site.editor.variant.secondary", "Secondary"),
  list: msg("admin.site.editor.variant.list", "List"),
  buttons: msg("admin.site.editor.variant.buttons", "Buttons"),
  shop: msg("admin.site.editor.variant.shop", "Ticket shop"),
  sale: msg("admin.site.editor.variant.sale", "Sell here"),
  video: msg("admin.site.editor.variant.video", "Video"),
  blocks: msg("admin.site.editor.variant.blocks", "Large"),
  inline: msg("admin.site.editor.variant.inline", "Inline"),
  full: msg("admin.site.editor.variant.full", "Full screen"),
  directory: msg("admin.site.editor.variant.directory", "Directory"),
  timetable: msg("admin.site.editor.variant.timetable", "Timetable"),
  agenda: msg("admin.site.editor.variant.agenda", "Agenda"),
  calendar: msg("admin.site.editor.variant.calendar", "Calendar"),
  map: msg("admin.site.editor.variant.map", "Map"),
  accordion: msg("admin.site.editor.variant.accordion", "Accordion"),
  tiers: msg("admin.site.editor.variant.tiers", "By tier"),
  strip: msg("admin.site.editor.variant.strip", "Strip"),
  cards: msg("admin.site.editor.variant.cards", "Cards"),
  card: msg("admin.site.editor.variant.card", "Card"),
  button: msg("admin.site.editor.variant.button", "Button"),
  frame: msg("admin.site.editor.variant.frame", "Frame"),
  stack: msg("admin.site.editor.variant.stack", "Stacked"),
  columns: msg("admin.site.editor.variant.columns", "Columns"),
  default: msg("admin.site.editor.variant.default", "Standard"),
};

/**
 * A glyph of what a variant looks like, for the style picker. By variant, or by `block.variant`
 * where a name means another look in that block (a list of links is lines of text, a list of
 * cards is rows with an image).
 */
const VARIANT_ICONS: Record<string, LucideIcon> = {
  image: ImageIcon,
  poster: PanelRight,
  minimal: Type,
  video: Play,
  prose: TextAlignStart,
  centered: TextAlignCenter,
  single: ImageIcon,
  grid: LayoutGrid,
  carousel: GalleryHorizontal,
  embed: Play,
  primary: RectangleEllipsis,
  secondary: RectangleHorizontal,
  list: LayoutList,
  "linkList.list": List,
  "faq.list": List,
  "lineup.list": List,
  "schedule.list": List,
  "activities.list": List,
  buttons: Rows2,
  shop: Store,
  sale: ShoppingCart,
  blocks: Columns4,
  inline: RectangleHorizontal,
  "countdown.inline": Minus,
  "form.inline": TextCursorInput,
  full: Maximize,
  directory: LayoutList,
  timetable: ChartGantt,
  agenda: CalendarRange,
  calendar: CalendarDays,
  map: MapIcon,
  accordion: ListCollapse,
  tiers: Rows3,
  strip: GalleryHorizontal,
  cards: LayoutGrid,
  card: Square,
  button: MousePointerClick,
  frame: AppWindow,
  stack: Rows2,
  columns: Columns2,
  default: GalleryThumbnails,
};

const nameOf = (type: string) => type.split("@")[0] ?? type;

/** Whether a variant has a glyph in the table above. */
export function hasVariantIcon(variant: string): boolean {
  return Object.hasOwn(VARIANT_ICONS, variant);
}

/** The glyph of a block's variant; a plain box for one this table does not know. */
export function variantIcon(type: string, variant: string): LucideIcon {
  return VARIANT_ICONS[`${nameOf(type)}.${variant}`] ?? VARIANT_ICONS[variant] ?? Box;
}

export function blockInfo(type: string): BlockInfo {
  return INFO[nameOf(type)] ?? UNKNOWN;
}

/** Whether the table above describes this block; the picker shows the others as unknown. */
export function hasBlockInfo(type: string): boolean {
  return Object.hasOwn(INFO, nameOf(type));
}

/** Whether a variant has a name in the table above. */
export function hasVariantLabel(variant: string): boolean {
  return Object.hasOwn(VARIANTS, variant);
}

/** A variant's name, or the variant itself for one this table does not know. */
export function variantLabel(variant: string): MessageDescriptor | string {
  return VARIANTS[variant] ?? variant;
}

/** The latest major of every block name, in the order of the groups' table above. */
export function catalogBlocks(): BlockDefinition[] {
  const names = [...new Set(blockRegistry.all().map((d) => d.name))];
  const order = Object.keys(INFO);
  const rank = (n: string) => (order.includes(n) ? order.indexOf(n) : order.length);
  return names
    .map((n) => blockRegistry.latest(n)!)
    .filter(Boolean)
    .sort((a, b) => rank(a.name) - rank(b.name));
}

/** How many blocks a page holds, children included. */
export function countBlocks(blocks: readonly StoredBlock[] | undefined): number {
  return (blocks ?? []).reduce((n, b) => n + 1 + (b.children?.length ?? 0), 0);
}

// Short text of a block, for the outline

const TEXT_PROPS = ["heading", "eyebrow", "text", "title", "intro", "body"];

/** Markdown reduced to its words: the first line, without marks. */
function plain(text: string): string {
  const line = text.split(/\n/).find((l) => l.trim()) ?? "";
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>~]/g, "")
    .replace(/^\s*[-+]\s+/, "")
    .trim();
}

function textIn(value: unknown, locales: readonly string[]): string | undefined {
  if (typeof value === "string") return value || undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const map = value as Record<string, unknown>;
  for (const l of locales) if (typeof map[l] === "string" && map[l]) return map[l] as string;
  return undefined;
}

/**
 * A line that tells a placed block from its siblings: its heading or first text in the locales
 * given (the content locale first), the label of its link, or the address it shows.
 */
export function blockSummary(block: StoredBlock, locales: readonly string[]): string {
  const p = block.props;
  for (const k of TEXT_PROPS) {
    const s = textIn(p[k], locales);
    if (s) return plain(s);
  }
  const link = p.link as { label?: unknown; url?: string; email?: string } | undefined;
  const label = textIn(link?.label, locales);
  if (label) return label;
  if (typeof p.url === "string") {
    try {
      return new URL(p.url).host;
    } catch {
      return p.url;
    }
  }
  if (Array.isArray(p.items)) {
    for (const item of p.items as Record<string, unknown>[]) {
      for (const k of ["heading", "name", "caption"]) {
        const s = textIn(item?.[k], locales);
        if (s) return plain(s);
      }
      const l = textIn((item?.link as { label?: unknown } | undefined)?.label, locales);
      if (l) return l;
    }
  }
  return "";
}

// New blocks

/** What a new block's texts and needed links start as. */
export interface Starter {
  /** The locale the placeholders are written in: the content locale being edited. */
  locale: string;
  /** A field's placeholder text, by the field's name; null leaves the field empty. */
  text(field: string): string | null;
  /** The page a link the block cannot do without leads to (a button): the page being edited. */
  pageId?: string | undefined;
  /** In the app, the screen such a link leads to: the screen being edited. */
  screenId?: string | undefined;
}

/** The link a new block that needs one starts with: to the screen or the page being edited. */
function starterLink(starter: Starter | undefined): LinkTarget | undefined {
  if (starter?.screenId) return { kind: "screen", screenId: starter.screenId };
  if (starter?.pageId) return { kind: "page", pageId: starter.pageId };
  return undefined;
}

/** The placeholder of each text field, by name. A field not named here starts empty. */
export const STARTER_TEXTS: Record<string, MessageDescriptor> = {
  heading: msg("admin.site.editor.starter.heading", "Heading"),
  eyebrow: msg("admin.site.editor.starter.eyebrow", "A short line above the heading"),
  text: msg("admin.site.editor.starter.text", "A few words about this. Replace them with yours."),
  caption: msg("admin.site.editor.starter.caption", "Caption"),
  name: msg("admin.site.editor.starter.name", "Name"),
  title: msg("admin.site.editor.starter.title", "Title"),
};
const STARTER_FIELDS: Record<string, keyof typeof STARTER_TEXTS> = {
  heading: "heading",
  eyebrow: "eyebrow",
  text: "text",
  body: "text",
  intro: "text",
  description: "text",
  caption: "caption",
  name: "name",
  title: "title",
};

/** The placeholder key of a field, or null when it starts empty. */
export function starterKey(field: string): keyof typeof STARTER_TEXTS | null {
  return STARTER_FIELDS[field] ?? null;
}

/**
 * What a new block keeps of a fixture's value: structure (queries, settings, list items), never
 * what names content that may not exist (media, pages, items, forms, anchors, tag groups), never
 * the demo's texts, links or addresses.
 */
function sanitize(value: unknown, field: FieldDesc, starter: Starter | undefined): unknown {
  if (value === undefined) return undefined;
  if (field.translatable) {
    const s = starter?.text(field.name);
    return s ? { [starter!.locale]: s } : undefined;
  }
  switch (field.kind) {
    case "slug":
    case "media":
    case "relation":
    case "tags":
    case "id":
    case "link":
      return undefined;
    case "list": {
      if (!Array.isArray(value) || field.item?.kind !== "object") return structuredClone(value);
      const fields = field.item.fields ?? [];
      return value.map((item) => {
        const out: Record<string, unknown> = { id: newBlockId() };
        for (const f of fields) {
          if (f.name === "id") continue;
          const v = sanitize((item as Record<string, unknown>)[f.name], f, starter);
          if (v !== undefined) out[f.name] = v;
          else if (f.kind === "link" && f.required && starterLink(starter))
            out[f.name] = starterLink(starter);
        }
        return out;
      });
    }
    default:
      // A web address of the demo (a video, an embedded shop) is chosen in the picker.
      if (typeof value === "string" && /^https?:/i.test(value)) return undefined;
      return structuredClone(value);
  }
}

/** Fields of a block definition's props, described once. */
const fieldCache = new Map<string, FieldDesc[]>();
export function blockFields(def: BlockDefinition): FieldDesc[] {
  let f = fieldCache.get(def.type);
  if (!f) fieldCache.set(def.type, (f = describeEntity(def.props)));
  return f;
}

/** Props of a fixture without its references, the items of a list that need one left out. */
function propsFrom(
  def: BlockDefinition,
  fixture: StoredBlock,
  starter: Starter | undefined,
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const f of blockFields(def)) {
    let v = sanitize(fixture.props[f.name], f, starter);
    if (v === undefined && f.kind === "link" && f.required) v = starterLink(starter);
    // A list item the schema refuses without what was dropped (an image without its file).
    if (Array.isArray(v) && f.kind === "list") {
      v = v.filter((item) => {
        const probe = { ...props, [f.name]: [item] };
        const r = def.props.safeParse(probe);
        return r.success || !r.error.issues.some((i) => i.path[0] === f.name);
      });
    }
    if (v !== undefined) props[f.name] = v;
  }
  return props;
}

/**
 * A new block of a type and variant, from the definition's fixtures, with new ids and the
 * starter's placeholders. `props` replaces fixture values (a form's id, a video's address chosen
 * in the picker). Throws when no fixture gives a valid block.
 */
export function newBlockOf(
  type: string,
  variant?: string,
  props: Record<string, unknown> = {},
  starter?: Starter,
): StoredBlock {
  const def = blockRegistry.get(type);
  if (!def) throw new Error(`unknown block ${type}`);
  const chosen = variant && def.variants.includes(variant) ? variant : def.defaultVariant;
  const ranked = [...def.fixtures].sort(
    (a, b) =>
      Number((b.block.variant ?? def.defaultVariant) === chosen) -
      Number((a.block.variant ?? def.defaultVariant) === chosen),
  );
  for (const { block: fixture } of ranked) {
    const merged = { ...propsFrom(def, fixture, starter), ...props };
    if (!def.props.safeParse(merged).success) continue;
    const block: StoredBlock = { id: newBlockId(), type: def.type, props: merged };
    if (chosen !== def.defaultVariant) block.variant = chosen;
    // A section starts empty: blocks are added to it, or moved into it.
    return block;
  }
  if (def.props.safeParse(props).success) {
    const block: StoredBlock = { id: newBlockId(), type: def.type, props: { ...props } };
    if (chosen !== def.defaultVariant) block.variant = chosen;
    return block;
  }
  throw new Error(`no valid default for ${type}`);
}

/** The link a block cannot do without (a button's), by its field's name. */
export function neededLink(type: string): string | null {
  const def = blockRegistry.get(type);
  return def ? (blockFields(def).find((f) => f.kind === "link" && f.required)?.name ?? null) : null;
}

/**
 * Whether a new block of this type needs something chosen first: a form for the form block, a
 * custom collection for the collection block, the address of what a video or an embed shows, the
 * address a needed link leads to where the block goes on neither a page nor a screen for it to
 * lead to (`home`: the page's id or the screen's).
 */
export function needsChoice(
  type: string,
  home?: string,
): "form" | "collection" | "url" | "link" | null {
  const name = nameOf(type);
  if (name === "form") return "form";
  if (name === "collection") return "collection";
  if (name === "video" || name === "embed") return "url";
  return !home && neededLink(type) ? "link" : null;
}

/** A copy of a block with new ids for it and its children. List items keep theirs. */
export function copyBlock(block: StoredBlock): StoredBlock {
  const copy = structuredClone(block);
  copy.id = newBlockId();
  if (copy.children) copy.children = copy.children.map((c) => ({ ...c, id: newBlockId() }));
  return copy;
}
