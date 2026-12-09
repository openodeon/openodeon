/**
 * Version bodies: what a publish freezes, and how a stored one is read again. Pure.
 *
 * A body holds the site document, the pages of the version with their blocks in position order,
 * and the event's string overrides of both catalogs. Its hash is the sha256 of its canonical JSON.
 * Translations stay inline: a version is one body for every locale, so a locale enabled after a
 * publish is served from the live version without a new publish.
 * A stored body is checked on every read: `Site`, `Page` and every block against its stored schema.
 */
import {
  blockRegistry,
  contentName,
  isPublic,
  Page,
  Site,
  SITE_VERSION_BODY_SCHEMA_VERSION,
  type BlockRegistry,
  type SiteVersionBody,
  type StoredBlock,
} from "@openodeon/schema";
import { ServiceError } from "../errors.ts";
import { allBlocks } from "./paths.ts";

type Json = Record<string, unknown>;

/** The pages of a publish at `now`: published, their time come, in position order. */
export function pagesOfVersion<T extends { id: string; position: number }>(
  pages: readonly (T & { status?: string; publishedAt?: string })[],
  now: Date | number,
): T[] {
  return pages
    .filter((p) => isPublic(p, now))
    .toSorted((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
}

/**
 * The blocks of stored pages, checked against the stored schema. Throws `invalid_blocks` (422) naming the pages and blocks that fail.
 */
export function parsePageBlocks(
  pages: readonly Json[],
  registry: BlockRegistry = blockRegistry,
): Map<string, StoredBlock[]> {
  const out = new Map<string, StoredBlock[]>();
  const badPages: string[] = [];
  const badBlocks: string[] = [];
  const schema = registry.storedBlockSchema();
  for (const page of pages) {
    const id = String(page.id);
    const blocks: StoredBlock[] = [];
    let ok = true;
    for (const raw of (page.blocks as StoredBlock[] | undefined) ?? []) {
      const parsed = schema.safeParse(raw);
      if (parsed.success) blocks.push(parsed.data);
      else {
        ok = false;
        badBlocks.push(String((raw as { id?: unknown } | null)?.id ?? ""));
      }
    }
    const whole = registry.pageBlocksSchema().safeParse(blocks);
    if (ok && !whole.success) {
      ok = false;
      const ids = allBlocks(blocks).map((b) => b.id);
      badBlocks.push(...ids.filter((x, i) => ids.indexOf(x) !== i));
    }
    if (ok) out.set(id, blocks);
    else badPages.push(id);
  }
  if (badPages.length) {
    throw new ServiceError("invalid_blocks", 422, {
      pages: badPages.slice(0, 20),
      blocks: badBlocks.filter(Boolean).slice(0, 20),
    });
  }
  return out;
}

export interface DraftDocuments {
  /** The stored site document. */
  site: Json;
  /** Every live page of the event as stored, blocks included. */
  pages: readonly Json[];
  strings: SiteVersionBody["strings"];
}

/**
 * The body a publish at `now` would store. Throws `invalid_blocks` for blocks that fail their
 * stored schema.
 */
export function buildVersionBody(
  draft: DraftDocuments,
  now: Date | number,
  registry: BlockRegistry = blockRegistry,
): SiteVersionBody {
  const live = pagesOfVersion(
    draft.pages as unknown as (Json & { id: string; position: number })[],
    now,
  );
  const blocks = parsePageBlocks(live, registry);
  return {
    schemaVersion: SITE_VERSION_BODY_SCHEMA_VERSION,
    site: Site.schema.parse(draft.site),
    pages: live.map((p) => pageOf(p, blocks.get(p.id)!)),
    strings: draft.strings,
  };
}

/** A page document with these blocks; none is stored as no `blocks` key. */
function pageOf(page: Json, blocks: StoredBlock[]): SiteVersionBody["pages"][number] {
  const { blocks: _blocks, ...rest } = page;
  const doc = Page.schema.parse(rest);
  return blocks.length ? { ...doc, blocks: blocks as typeof doc.blocks } : doc;
}

/** The sha256 of a body's canonical JSON: `site_versions.content_hash`. */
export function bodyHash(body: unknown): string {
  return contentName(body);
}

/** A page of a body as the `pages` feed serves it: the document without its blocks. */
export function liveItemOf(page: SiteVersionBody["pages"][number]): Json {
  const { blocks: _blocks, ...item } = page;
  return item;
}

/**
 * A stored body, checked: `Site`, `Page` and the blocks. Throws when it does not decode.
 */
export function parseVersionBody(
  raw: unknown,
  registry: BlockRegistry = blockRegistry,
): SiteVersionBody {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("SiteVersionBody: not an object");
  }
  const cur = raw as Json;
  if (cur.schemaVersion !== SITE_VERSION_BODY_SCHEMA_VERSION) {
    throw new Error(`SiteVersionBody: invalid schemaVersion ${String(cur.schemaVersion)}`);
  }
  const pages = (cur.pages as Json[] | undefined) ?? [];
  const blocks = parsePageBlocks(pages, registry);
  const strings = (cur.strings ?? {}) as Partial<SiteVersionBody["strings"]>;
  return {
    schemaVersion: SITE_VERSION_BODY_SCHEMA_VERSION,
    site: Site.schema.parse(cur.site),
    pages: pages.map((p) => pageOf(p, blocks.get(String(p.id))!)),
    strings: { site: strings.site ?? {} },
  };
}
