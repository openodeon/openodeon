/**
 * What the outline says about each block beside its name: whether it shows at
 * the moment previewed, whether it renders nothing or threw in the last render, and how many of its texts miss a translation in the content locale.
 */
import { blockLeaves } from "@openodeon/document";
import { msg } from "@openodeon/i18n";
import type { Moment, StoredBlock } from "@openodeon/schema";
import { isEmpty } from "../forms/patch.ts";
import type { RenderOutcome } from "./preview/engine.ts";

/**
 * What a page whose status is not `published` is called wherever it is listed or linked: the status
 * means "part of the next publish", and "draft" also names the whole unpublished site.
 */
export const PAGE_NOT_IN_NEXT = msg("admin.site.page.not_in_next", "Not in the next publish");

/** What the last render of the page said, by block id. */
export interface RenderState {
  moment: Moment;
  /** Blocks whose root is in the page's HTML; null before the first render. */
  shown: ReadonlySet<string> | null;
  /** Blocks that threw. */
  errors: ReadonlySet<string>;
}

export const NO_RENDER: RenderState = { moment: "during", shown: null, errors: new Set() };

const BLOCK_ID_ATTR = /data-block-id="([A-Za-z0-9_-]+)"/g;

/** `kind` is a site render's: only a page's HTML says which blocks show. An app screen has none. */
export function renderStateOf(
  outcome: Pick<RenderOutcome, "html" | "errors" | "moment"> & { kind?: RenderOutcome["kind"] },
): RenderState {
  const shown = new Set<string>();
  for (const m of outcome.html.matchAll(BLOCK_ID_ATTR)) shown.add(m[1]!);
  const errors = new Set(outcome.errors.flatMap((e) => (e.blockId ? [e.blockId] : [])));
  return {
    moment: outcome.moment,
    shown: outcome.kind === undefined || outcome.kind === "page" ? shown : null,
    errors,
  };
}

/**
 * The moments an organizer places a block for: those of a dated edition. A venue is always `open`,
 * so its blocks are never placed by moment.
 */
export const DATED_MOMENTS = ["before", "during", "after"] as const satisfies readonly Moment[];
export type DatedMoment = (typeof DATED_MOMENTS)[number];

/** Whether a block's moments leave it out at the moment shown. */
export function hiddenAt(block: StoredBlock, moment: Moment): boolean {
  return !!block.moments?.length && !block.moments.includes(moment);
}

/** The texts of a block (its own, not its children's) filled in the default locale and not in `locale`. */
export function missingTranslations(
  block: StoredBlock,
  locale: string,
  defaultLocale: string,
): number {
  if (locale === defaultLocale) return 0;
  const { children: _children, ...own } = block;
  let n = 0;
  for (const value of Object.values(blockLeaves([own as StoredBlock]))) {
    if (value && !isEmpty(value[defaultLocale]) && isEmpty(value[locale])) n++;
  }
  return n;
}
