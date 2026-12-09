/**
 * Where a form is shown or linked from, in its event, drafts included: what editors edit.
 *
 * - A `form@<major>` block naming the form (`props.formId`), at any depth of children, in a page's
 *   blocks or an app screen's blocks (`kind: block`).
 * - A link that opens the form (`LinkTarget` `{ kind: "form", formId }`), at every place a schema
 *   marks `kind: "link"` (`kind: link`): a block's props (buttons, link lists, cards, a hero's
 *   button), the site document (menu, footer, header button, privacy link), the app document
 *   outside its screens, and a promo's `link`, which is per locale. Read from the schemas, so a new
 *   link field is covered without a change here. A `links` field (an entity's external links)
 *   holds addresses only, and a push notification refuses a form link.
 *
 * An event has few pages, one site document, one app document and few promos, so they are read
 * whole and walked here rather than searched with SQL/JSON paths: a block's children nest to any
 * depth, and a promo's link is a map of locales, both awkward in a path and cheap in code.
 */
import type { Tx } from "@openodeon/db";
import {
  App,
  blockRegistry,
  defOf,
  fieldMeta,
  Promo,
  Site,
  typeName,
  unwrapSchema,
  type StoredBlock,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";

export const FORM_USAGE_KINDS = ["block", "link"] as const;
export const FORM_USAGE_PLACES = ["page", "site", "screen", "app", "promo"] as const;

export const formUsageSchema = z
  .object({
    kind: z
      .enum(FORM_USAGE_KINDS)
      .describe("`block` a form block naming the form, `link` a link that opens it."),
    in: z
      .enum(FORM_USAGE_PLACES)
      .describe(
        "What holds it: a page, the site document, an app screen, the app document, or a promo.",
      ),
    id: z
      .string()
      .nullable()
      .describe("The page's, screen's or promo's id; null for the site or the app document."),
    blockId: z
      .string()
      .nullable()
      .describe("The block holding it, the innermost one for a link; null outside blocks."),
    part: z
      .string()
      .nullable()
      .describe(
        "The top-level field of the site or app document holding the link (`navigation`, `footer`, `headerButton`, `privacyLink`); null otherwise.",
      ),
    label: z
      .string()
      .nullable()
      .describe(
        "The page's or screen's title in `locale`, else the event's default locale, or the promo's name; null for a document.",
      ),
    locales: z
      .array(z.string())
      .describe(
        "For a link that is per locale (a promo's), the locales whose link opens the form; else empty.",
      ),
    draft: z
      .boolean()
      .describe(
        "A page that is not published, or a promo that no edition's entry runs publicly. False for the documents and screens, which are read as drafted.",
      ),
  })
  .meta({ id: "FormUsage" });
export type FormUsage = z.infer<typeof formUsageSchema>;

export const formUsageListSchema = z
  .object({ items: z.array(formUsageSchema) })
  .meta({ id: "FormUsageList" });

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const opens = (v: unknown, formId: string) =>
  isObject(v) && v.kind === "form" && v.formId === formId;

/**
 * The form links in `value`, through its schema's `link` fields: `""` for a link, a locale for
 * a link that is a map of locales.
 */
function linksIn(schema: z.ZodType, value: unknown, formId: string, out: string[]): void {
  if (value === undefined || value === null) return;
  const { inner } = unwrapSchema(schema);
  if (fieldMeta(schema)?.kind === "link" || typeName(inner) === "LinkTarget") {
    if (opens(value, formId)) out.push("");
    else if (isObject(value) && !("kind" in value)) {
      for (const [locale, v] of Object.entries(value)) if (opens(v, formId)) out.push(locale);
    }
    return;
  }
  const d = defOf(inner);
  if (d.type === "array" && Array.isArray(value)) {
    for (const v of value) linksIn(d.element as z.ZodType, v, formId, out);
  } else if (d.type === "object" && isObject(value)) {
    for (const [k, s] of Object.entries(d.shape as Record<string, z.ZodType>)) {
      linksIn(s, value[k], formId, out);
    }
  } else if (d.type === "record" && isObject(value)) {
    for (const v of Object.values(value)) linksIn(d.valueType as z.ZodType, v, formId, out);
  }
}

/** A hit before it is placed: what it is, the block holding it, and its locales. */
interface Hit {
  kind: FormUsage["kind"];
  blockId: string | null;
  part: string | null;
  locales: string[];
}

/** The hits in a list of stored blocks, depth first, in order. */
function blockHits(blocks: unknown, formId: string, out: Hit[] = []): Hit[] {
  if (!Array.isArray(blocks)) return out;
  for (const b of blocks as StoredBlock[]) {
    if (!isObject(b) || typeof b.type !== "string") continue;
    const props = isObject(b.props) ? b.props : {};
    if (b.type.split("@")[0] === "form" && props.formId === formId) {
      out.push({ kind: "block", blockId: b.id, part: null, locales: [] });
    }
    const def = blockRegistry.get(b.type);
    if (def) {
      const found: string[] = [];
      linksIn(def.props, props, formId, found);
      if (found.length) out.push(linkHit(found, b.id, null));
    }
    blockHits(b.children, formId, out);
  }
  return out;
}

const linkHit = (found: string[], blockId: string | null, part: string | null): Hit => ({
  kind: "link",
  blockId,
  part,
  locales: [...new Set(found.filter(Boolean))].sort(),
});

/** The hits in a document's top-level fields, `skip` left out, in the schema's order. */
function documentHits(
  shape: Record<string, z.ZodType>,
  doc: unknown,
  formId: string,
  skip: readonly string[] = [],
): Hit[] {
  if (!isObject(doc)) return [];
  return Object.entries(shape).flatMap(([part, s]) => {
    if (skip.includes(part)) return [];
    const found: string[] = [];
    linksIn(s, doc[part], formId, found);
    return found.length ? [linkHit(found, null, part)] : [];
  });
}

/** A translatable title in `locale`, else the default locale, else any. */
function pick(map: unknown, locale: string, fallback: string): string | null {
  if (!isObject(map)) return null;
  const v = map[locale] ?? map[fallback] ?? Object.values(map).find(Boolean);
  return typeof v === "string" && v ? v : null;
}

const siteShape = Site.schema.shape as unknown as Record<string, z.ZodType>;
const appShape = App.schema.shape as unknown as Record<string, z.ZodType>;
const promoLink = (Promo.schema.shape as unknown as Record<string, z.ZodType>).link!;

/**
 * Where form `formId` of event `eventId` is shown or linked from. Ordered: pages by position,
 * the site document, screens in the app's order, the app document, promos by name; inside each,
 * in document order. Runs inside `withOrg`.
 */
export async function formUsage(
  tx: Tx,
  eventId: string,
  formId: string,
  locale: string | undefined,
): Promise<FormUsage[]> {
  const [event] = (await tx.execute(sql`SELECT default_locale FROM events WHERE id = ${eventId}`))
    .rows as { default_locale: string }[];
  const fallback = event?.default_locale ?? "en";
  const lang = locale ?? fallback;
  const out: FormUsage[] = [];
  const place = (hits: Hit[], where: Pick<FormUsage, "in" | "id" | "label" | "draft">) => {
    for (const h of hits) out.push({ ...where, ...h });
  };

  const pages = (
    await tx.execute(sql`
      SELECT id, title, blocks,
        NOT (status = 'published' AND (published_at IS NULL OR published_at <= now())) AS draft
      FROM pages WHERE event_id = ${eventId} AND deleted_at IS NULL
      ORDER BY position, id`)
  ).rows as { id: string; title: unknown; blocks: unknown; draft: boolean }[];
  for (const p of pages) {
    place(blockHits(p.blocks, formId), {
      in: "page",
      id: p.id,
      label: pick(p.title, lang, fallback),
      draft: p.draft,
    });
  }

  const [site] = (await tx.execute(sql`SELECT doc FROM sites WHERE event_id = ${eventId}`))
    .rows as { doc: unknown }[];
  if (site) {
    place(documentHits(siteShape, site.doc, formId), {
      in: "site",
      id: null,
      label: null,
      draft: false,
    });
  }

  const [app] = (await tx.execute(sql`SELECT doc FROM apps WHERE event_id = ${eventId}`)).rows as {
    doc: unknown;
  }[];
  if (app && isObject(app.doc)) {
    const screens = Array.isArray(app.doc.screens) ? app.doc.screens : [];
    for (const screen of screens) {
      if (!isObject(screen)) continue;
      place(blockHits(screen.blocks, formId), {
        in: "screen",
        id: typeof screen.id === "string" ? screen.id : null,
        label: pick(screen.title, lang, fallback),
        draft: false,
      });
    }
    place(documentHits(appShape, app.doc, formId, ["screens"]), {
      in: "app",
      id: null,
      label: null,
      draft: false,
    });
  }

  // A promo runs while an entry of it is public in some edition.
  const promos = (
    await tx.execute(sql`
      SELECT p.id, p.name, p.link, NOT EXISTS (
          SELECT 1 FROM promo_entries e
          WHERE e.promo_id = p.id AND e.deleted_at IS NULL AND e.status = 'published'
            AND (e.published_at IS NULL OR e.published_at <= now())) AS draft
      FROM promos p WHERE p.event_id = ${eventId} AND p.deleted_at IS NULL
      ORDER BY lower(p.name), p.id`)
  ).rows as { id: string; name: string; link: unknown; draft: boolean }[];
  for (const p of promos) {
    const found: string[] = [];
    linksIn(promoLink, p.link, formId, found);
    if (found.length) {
      place([linkHit(found, null, null)], { in: "promo", id: p.id, label: p.name, draft: p.draft });
    }
  }
  return out;
}
