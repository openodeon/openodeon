/**
 * The diff between two version bodies: `site.diff`, the confirmation previews, and
 * `diff_summary` of a published version. Pure.
 *
 * It lists pages added, removed and changed, per page the blocks added, removed, changed and moved
 * by id, the parts of the site document that changed, changed slugs, changed string overrides, and
 * warnings: links (and markdown destinations) to pages outside the version, `form` blocks whose
 * form is not public, contrast, scheduled pages left out, and missing and outdated translation
 * counts per locale. `blockers` says why a publish would fail (no home page in the version).
 */
import {
  blockRegistry,
  canonicalJson,
  consentCategories,
  Site,
  themeContrastIssues,
  type BlockRegistry,
  type OverridesByLocale,
  type SiteVersionBody,
  type StoredBlock,
  type ThemeContrastIssue,
} from "@openodeon/schema";
import { allBlocks, blockPropRefs, pageLeaves, refsOf, siteLeaves } from "./paths.ts";

type BodyPage = SiteVersionBody["pages"][number];

export interface DiffPage {
  id: string;
  /** The page's title in the default locale, else in the first locale it has. */
  title: string | null;
}

export interface BlockChanges {
  added: string[];
  removed: string[];
  /** Type, variant, props or placement differ. */
  changed: string[];
  /** Another parent, or another place among the blocks both sides hold. */
  moved: string[];
}

export interface PageChange extends DiffPage {
  /** The page's own fields that changed: `title`, `slug`, `position`, ... */
  fields: string[];
  blocks: BlockChanges;
}

export interface SlugChange {
  pageId: string;
  locale: string;
  from: string | null;
  to: string | null;
}

export interface StringChange {
  catalog: "site" | "app";
  locale: string;
  messageId: string;
}

export interface LinkWarning {
  /** The page the link names, which is not in the version. */
  target: string;
  /** Where the link is: a page of the version, or null for the site document. */
  pageId: string | null;
  blockId: string | null;
  /** JSON Pointer of the id inside the block's props, or inside the site document. */
  path: string;
}

export interface FormWarning {
  /** The form a `form` block names, which is not public: the block renders nothing. */
  formId: string;
  pageId: string;
  blockId: string;
}

/** Why a publish of what is compared to would fail. */
export type DiffBlocker = "home_page_missing";

export interface SiteDiff {
  pages: { added: DiffPage[]; removed: DiffPage[]; changed: PageChange[] };
  /** The parts of the site document that changed: `theme`, `navigation`, `footer`, ... */
  site: string[];
  slugs: SlugChange[];
  strings: StringChange[];
  /** What makes a publish fail: `home_page_missing` when the site names no page of the version. */
  blockers: DiffBlocker[];
  warnings: {
    links: LinkWarning[];
    /** `form` blocks whose form is missing or not public. Known for the draft only. */
    forms: FormWarning[];
    contrast: ThemeContrastIssue[];
    /** Published pages whose time has not come: they stay out until a publish after it. */
    scheduled: (DiffPage & { publishedAt: string })[];
    /** Per enabled locale besides the default. `outdated` is known for the draft only. */
    translations: { locale: string; missing: number; outdated?: number }[];
    /**
     * The site has a tracker that asks for consent and names no privacy policy: the
     * banner asks visitors to agree to something they cannot read. A warning and not a blocker:
     * the banner still works, and what a privacy policy must say cannot be checked here.
     */
    privacy: boolean;
  };
}

export interface DiffContext {
  defaultLocale: string;
  enabledLocales: readonly string[];
  /** Scheduled pages of the draft that the new body leaves out. */
  scheduled?: SiteDiff["warnings"]["scheduled"];
  /** Outdated translations per locale, from translation tracking. */
  outdated?: Record<string, number>;
  /** The event's forms that are public now: a `form` block naming another one is a warning. */
  publicForms?: ReadonlySet<string>;
  /** The design's own colours, standing in for the theme's absent ones in the contrast check. */
  designColors?: Parameters<typeof themeContrastIssues>[1];
  registry?: BlockRegistry;
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** A label for a translatable title: the default locale's text, else the first one. */
export function titleOf(title: Record<string, string> | undefined, locale: string): string | null {
  if (!title) return null;
  return title[locale] ?? Object.values(title)[0] ?? null;
}

/** The ids of `from` that keep their order in `to`: a longest common subsequence. */
function inOrder(from: string[], to: string[]): Set<string> {
  const n = from.length;
  const m = to.length;
  const len: number[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: m + 1 }, () => 0),
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      len[i]![j] =
        from[i] === to[j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
    }
  }
  const kept = new Set<string>();
  for (let i = 0, j = 0; i < n && j < m;) {
    if (from[i] === to[j]) {
      kept.add(from[i]!);
      i++;
      j++;
    } else if (len[i + 1]![j]! >= len[i]![j + 1]!) i++;
    else j++;
  }
  return kept;
}

interface Placed {
  block: StoredBlock;
  parent: string;
}

function placed(blocks: readonly StoredBlock[] | undefined): Map<string, Placed> {
  const out = new Map<string, Placed>();
  for (const b of blocks ?? []) {
    out.set(b.id, { block: b, parent: "" });
    for (const c of b.children ?? []) out.set(c.id, { block: c, parent: b.id });
  }
  return out;
}

const own = ({ children: _children, ...b }: StoredBlock) => b;

export function diffBlocks(
  from: readonly StoredBlock[] | undefined,
  to: readonly StoredBlock[] | undefined,
): BlockChanges {
  const a = placed(from);
  const b = placed(to);
  const out: BlockChanges = { added: [], removed: [], changed: [], moved: [] };
  for (const id of a.keys()) if (!b.has(id)) out.removed.push(id);
  const moved = new Set<string>();
  const siblings = new Map<string, { from: string[]; to: string[] }>();
  const group = (parent: string) => {
    let g = siblings.get(parent);
    if (!g) siblings.set(parent, (g = { from: [], to: [] }));
    return g;
  };
  for (const [id, x] of a) {
    const y = b.get(id);
    if (y && y.parent === x.parent) group(x.parent).from.push(id);
  }
  for (const [id, y] of b) {
    const x = a.get(id);
    if (!x) {
      out.added.push(id);
      continue;
    }
    if (!same(own(x.block), own(y.block))) out.changed.push(id);
    if (x.parent !== y.parent) moved.add(id);
    else group(y.parent).to.push(id);
  }
  for (const g of siblings.values()) {
    const kept = inOrder(g.from, g.to);
    for (const id of g.to) if (!kept.has(id)) moved.add(id);
  }
  out.moved = [...b.keys()].filter((id) => moved.has(id));
  return out;
}

const PAGE_FIELDS = [
  "slug",
  "title",
  "seoTitle",
  "seoDescription",
  "seoImageId",
  "noindex",
  "position",
  "publishedAt",
] as const;

/** The overrides of one catalog that differ between two versions, by locale and message. */
export function stringChanges(
  catalog: StringChange["catalog"],
  from: OverridesByLocale | undefined,
  to: OverridesByLocale,
): StringChange[] {
  const out: StringChange[] = [];
  const a = from ?? {};
  const b = to;
  for (const locale of [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted()) {
    const ids = new Set([...Object.keys(a[locale] ?? {}), ...Object.keys(b[locale] ?? {})]);
    for (const messageId of [...ids].toSorted()) {
      if (a[locale]?.[messageId] !== b[locale]?.[messageId]) {
        out.push({ catalog, locale, messageId });
      }
    }
  }
  return out;
}

function linkWarnings(to: SiteVersionBody, registry: BlockRegistry): LinkWarning[] {
  const inVersion = new Set(to.pages.map((p) => p.id));
  const out: LinkWarning[] = [];
  for (const r of refsOf(Site.schema, to.site)) {
    if (r.target === "page" && !inVersion.has(r.id)) {
      out.push({ target: r.id, pageId: null, blockId: null, path: r.path });
    }
  }
  for (const page of to.pages) {
    for (const block of allBlocks(page.blocks as StoredBlock[] | undefined)) {
      for (const r of blockPropRefs(block, registry)) {
        if (r.target === "page" && !inVersion.has(r.id)) {
          out.push({ target: r.id, pageId: page.id, blockId: block.id, path: r.path });
        }
      }
    }
  }
  return out;
}

function formWarnings(
  to: SiteVersionBody,
  publicForms: ReadonlySet<string>,
  registry: BlockRegistry,
): FormWarning[] {
  const out: FormWarning[] = [];
  for (const page of to.pages) {
    for (const block of allBlocks(page.blocks as StoredBlock[] | undefined)) {
      for (const r of blockPropRefs(block, registry)) {
        if (r.target === "form" && !publicForms.has(r.id)) {
          out.push({ formId: r.id, pageId: page.id, blockId: block.id });
        }
      }
    }
  }
  return out;
}

/** Leaves the default locale holds and `locale` does not, over the site and the pages. */
function missingIn(to: SiteVersionBody, locale: string, source: string, registry: BlockRegistry) {
  let n = 0;
  const count = (leaves: ReturnType<typeof siteLeaves>) => {
    for (const leaf of Object.values(leaves)) {
      if (leaf?.[source] !== undefined && leaf[locale] === undefined) n++;
    }
  };
  count(siteLeaves(to.site));
  for (const p of to.pages) count(pageLeaves(p, registry));
  return n;
}

/** The diff from `from` (null: nothing was live) to `to`. */
export function siteDiff(
  from: SiteVersionBody | null,
  to: SiteVersionBody,
  ctx: DiffContext,
): SiteDiff {
  const registry = ctx.registry ?? blockRegistry;
  const ref = (p: BodyPage): DiffPage => ({ id: p.id, title: titleOf(p.title, ctx.defaultLocale) });
  const before = new Map((from?.pages ?? []).map((p) => [p.id, p]));
  const after = new Map(to.pages.map((p) => [p.id, p]));
  const pages: SiteDiff["pages"] = { added: [], removed: [], changed: [] };
  const slugs: SlugChange[] = [];
  for (const p of from?.pages ?? []) if (!after.has(p.id)) pages.removed.push(ref(p));
  for (const p of to.pages) {
    const old = before.get(p.id);
    if (!old) {
      pages.added.push(ref(p));
      continue;
    }
    const fields = PAGE_FIELDS.filter((f) => !same(old[f], p[f]));
    const blocks = diffBlocks(
      old.blocks as StoredBlock[] | undefined,
      p.blocks as StoredBlock[] | undefined,
    );
    if (fields.length || Object.values(blocks).some((l) => l.length)) {
      pages.changed.push({ ...ref(p), fields: [...fields], blocks });
    }
    for (const locale of new Set([...Object.keys(old.slug), ...Object.keys(p.slug)])) {
      if (old.slug[locale] !== p.slug[locale]) {
        slugs.push({
          pageId: p.id,
          locale,
          from: old.slug[locale] ?? null,
          to: p.slug[locale] ?? null,
        });
      }
    }
  }
  const siteKeys = new Set([...Object.keys(from?.site ?? {}), ...Object.keys(to.site)]);
  siteKeys.delete("schemaVersion");
  const site = [...siteKeys]
    .filter(
      (k) => !same((from?.site as Record<string, unknown> | undefined)?.[k], to.site[k as "title"]),
    )
    .toSorted();
  return {
    pages,
    site,
    slugs,
    strings: stringChanges("site", from?.strings.site, to.strings.site),
    blockers: to.site.homePageId && after.has(to.site.homePageId) ? [] : ["home_page_missing"],
    warnings: {
      links: linkWarnings(to, registry),
      forms: ctx.publicForms ? formWarnings(to, ctx.publicForms, registry) : [],
      contrast: themeContrastIssues(to.site.theme.colors, ctx.designColors),
      scheduled: ctx.scheduled ?? [],
      privacy: consentCategories(to.site.trackers ?? []).length > 0 && !to.site.privacyLink,
      translations: ctx.enabledLocales
        .filter((l) => l !== ctx.defaultLocale)
        .map((locale) => ({
          locale,
          missing: missingIn(to, locale, ctx.defaultLocale, registry),
          ...(ctx.outdated ? { outdated: ctx.outdated[locale] ?? 0 } : {}),
        })),
    },
  };
}
