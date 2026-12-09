/**
 * What differs for pages: their blocks, the slug rules of the website, translatable
 * values inside block props, and the locale rule an event keeps towards its pages' slugs.
 *
 * - `blocks` is the draft of the page: stored blocks, translations inline. An empty list is not
 *   stored in the document.
 * - A slug cannot be one of `RESERVED_PAGE_SLUGS` nor one of the event's enabled locale tags in
 *   lowercase (`409 slug_reserved`): the website serves `/{locale}/` and its own routes there.
 * - Page, entity, media and form ids that block props name, in a media field, a link, a markdown
 *   destination (`page:<id>`, `media:<id>`, ...) or a `form` block, must be live rows of the event
 *   (`422 reference_not_found` with the pointer inside `blocks`). Only ids a write adds are checked.
 *   A link to a draft page and a block naming a draft form are allowed: the publish diff warns.
 * - A deleted page the live site still shows cannot be removed for good (`409 page_live`): the
 *   site is published first, which takes it down. A version of the site made before keeps the
 *   page in its body.
 * - Translation tracking gets one row per translatable leaf and locale, with the leaf's path as
 *   its field (`blocks:<block id>:heading`); a caller with `translations:write` alone may change
 *   those leaves outside the default locale and nothing else.
 */
import type { Tx } from "@openodeon/db";
import { RESERVED_PAGE_SLUGS, type StoredBlock } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import {
  blockRefs,
  pageLeafInfos,
  pageLeaves,
  pageOnlyTranslations,
  setPageLeaf,
  type Ref,
} from "@openodeon/document";
import type { Doc, Owner, ResourceHooks } from "./define.ts";
import { changed } from "./festival.ts";
import { checkIds } from "./owner.ts";
import { pgArray } from "./store.ts";

const reserved: readonly string[] = RESERVED_PAGE_SLUGS;

/**
 * Throws `reference_not_found` (422) for the first of `refs` that names no live row `owner` may
 * reference. `field` is the document field the pointers are inside.
 */
export async function checkSiteRefs(
  tx: Tx,
  owner: Owner,
  refs: readonly Ref[],
  field: (r: Ref) => { field: string; path?: string },
): Promise<void> {
  const byTarget = new Map<string, Ref[]>();
  for (const r of refs) byTarget.set(r.target, [...(byTarget.get(r.target) ?? []), r]);
  for (const [target, list] of byTarget) {
    const ids = [...new Set(list.map((r) => r.id))];
    let missing: Set<string>;
    if (target === "page" || target === "article" || target === "form") {
      const table = sql.raw(
        target === "page" ? "pages" : target === "article" ? "articles" : "forms",
      );
      const found = new Set(
        (
          (
            await tx.execute(sql`SELECT id FROM ${table} WHERE id = ANY(${pgArray(ids)}::uuid[])
              AND event_id = ${owner.eventId} AND deleted_at IS NULL`)
          ).rows as { id: string }[]
        ).map((r) => r.id),
      );
      missing = new Set(ids.filter((id) => !found.has(id)));
    } else {
      missing = new Set();
      try {
        await checkIds(tx, owner, target, ids, "");
      } catch (err) {
        if (!(err instanceof ServiceError)) throw err;
        for (const id of ids) {
          await checkIds(tx, owner, target, [id], "").catch(() => missing.add(id));
        }
      }
    }
    const first = list.find((r) => missing.has(r.id));
    if (first) throw new ServiceError("reference_not_found", 422, field(first));
  }
}

/** The refs of `next` that `prev` does not hold. */
export function addedRefs(prev: readonly Ref[], next: readonly Ref[]): Ref[] {
  const before = new Set(prev.map((r) => `${r.target} ${r.id}`));
  return next.filter((r) => !before.has(`${r.target} ${r.id}`));
}

const blocksOf = (doc: Doc | null) => (doc?.blocks as StoredBlock[] | undefined) ?? [];

export const pageHooks: ResourceHooks = {
  // The live site keeps a deleted page until the next publish: it is removed for good after it.
  async purge({ w, doc }) {
    const live = await w.tx.execute(
      sql`SELECT 1 FROM pages WHERE id = ${doc.id as string} AND live_item IS NOT NULL`,
    );
    if (live.rows.length) throw new ServiceError("page_live", 409);
  },
  select: sql`t.blocks AS _blocks`,
  read(row, doc) {
    const blocks = row._blocks as unknown[] | null | undefined;
    if (blocks?.length) doc.blocks = blocks;
  },
  columns(doc) {
    return { blocks: sql`${JSON.stringify(doc.blocks ?? [])}::jsonb` };
  },
  translations: (doc) => pageLeaves(doc),
  leaves: { list: (doc) => pageLeafInfos(doc), set: setPageLeaf },
  onlyTranslations: (prev, doc, owner: Owner) =>
    owner.sourceLocale !== null && pageOnlyTranslations(prev, doc, owner.sourceLocale),
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") return;
    if (op !== "update" || changed(prev?.slug, doc.slug)) {
      const locales = new Set(owner.enabledLocales.map((l) => l.toLowerCase()));
      for (const slug of Object.values((doc.slug ?? {}) as Record<string, string>)) {
        if (reserved.includes(slug) || locales.has(slug)) {
          throw new ServiceError("slug_reserved", 409, { field: "slug" });
        }
      }
    }
    if (op !== "update" || changed(prev?.blocks, doc.blocks)) {
      const added = addedRefs(
        op === "update" ? blockRefs(blocksOf(prev)) : [],
        blockRefs(blocksOf(doc)),
      );
      // A page may link to itself before it is stored.
      const others = added.filter((r) => !(r.target === "page" && r.id === doc.id));
      await checkSiteRefs(w.tx, owner, others, (r) => ({ field: "blocks", path: r.path }));
    }
  },
};

/**
 * An event cannot enable a locale whose tag, in lowercase, is the slug of one of its pages
 * (`409 locale_conflicts_with_slug`): the website would serve the locale's root there.
 */
export async function checkLocalesAgainstSlugs(
  tx: Tx,
  eventId: string,
  prev: readonly string[],
  next: readonly string[],
): Promise<void> {
  const before = new Set(prev.map((l) => l.toLowerCase()));
  const added = next.map((l) => l.toLowerCase()).filter((l) => !before.has(l));
  if (!added.length) return;
  const taken = await tx.execute(sql`SELECT 1 FROM slugs WHERE event_id = ${eventId}
    AND entity_type = 'page' AND slug = ANY(${pgArray(added)}::text[]) LIMIT 1`);
  if (taken.rows.length) {
    throw new ServiceError("locale_conflicts_with_slug", 409, { field: "locales" });
  }
}
