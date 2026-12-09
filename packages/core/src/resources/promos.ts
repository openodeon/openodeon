/**
 * What differs per entity of promos: the image a promo shows, and where an entry places it.
 *
 * - A promo's image is per locale and needs one in the event's default locale (`422
 *   promo_image_missing`). Every image is a media item measured with a width to height ratio from
 *   `PROMO_RATIO_MIN` to `PROMO_RATIO_MAX`, so an image without a size (a PDF) is refused too
 *   (`422 promo_image_ratio`). A media item's size is set from its file and never changes, so the
 *   rule holds once the promo is written.
 * - A promo is not text: a translator writes none of it. Its image and link per locale belong to
 *   whoever writes content.
 * - An entry's placement weighs 1 unless it says otherwise, and its `targetIds` name live items of
 *   the slot's kind: participants and places of the event, sessions of the entry's edition (`422
 *   reference_not_found` on `placements`).
 * - Publishing an entry, or scheduling it, needs the alt text of the promo's image in the event's
 *   default locale, in that locale (`422 promo_image_alt_missing` on `status`). So does changing
 *   that image while an entry of the promo is published, and so does taking that alt text away from
 *   the media item (`422 promo_image_alt_missing` on `alt`, `checkPromoImageAlt`).
 * - Deleting a media item takes it out of the locales of the promos showing it
 *   (`odeon_media_deleted`), except where that would leave a live promo without an image in the
 *   event's default locale, or without any: such a media item is not deleted (`409
 *   promo_image_in_use`, `checkPromoImageDelete`). A deleted promo keeps its images, and restoring
 *   it needs them to be live.
 */
import type { Tx } from "@openodeon/db";
import {
  PROMO_SLOT_TARGETS,
  PROMO_WEIGHT_DEFAULT,
  promoRatioFits,
  type PromoPlacement,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import type { Doc, HookArgs, ResourceHooks } from "./define.ts";
import { changed } from "./festival.ts";
import { checkIds } from "./owner.ts";
import { pgArray } from "./store.ts";

type Images = Record<string, string>;

interface MediaSize {
  id: string;
  width: number | null;
  height: number | null;
  alt: Record<string, string> | null;
}

/** The live media items among `ids`, by id in lowercase. */
async function mediaOf(tx: Tx, ids: string[]): Promise<Map<string, MediaSize>> {
  if (!ids.length) return new Map();
  const rows = (
    await tx.execute(sql`SELECT id::text AS id, width, height, alt FROM media
      WHERE id = ANY(${pgArray(ids)}::uuid[]) AND deleted_at IS NULL`)
  ).rows as unknown as MediaSize[];
  return new Map(rows.map((r) => [r.id, r]));
}

const hasAlt = (m: MediaSize | undefined, locale: string) => Boolean(m?.alt?.[locale]?.trim());

/** Whether the promo `promoId` has a live entry that is published, in any edition. */
async function publishedEntry(tx: Tx, promoId: string): Promise<boolean> {
  const r = await tx.execute(sql`SELECT 1 FROM promo_entries
    WHERE promo_id = ${promoId} AND deleted_at IS NULL AND status = 'published' LIMIT 1`);
  return r.rows.length > 0;
}

export const promoHooks: ResourceHooks = {
  onlyTranslations: () => false,
  async check({ w, op, owner, doc, prev }: HookArgs) {
    if (op === "delete" || !owner.sourceLocale) return;
    const images = (doc.imageId ?? {}) as Images;
    const source = images[owner.sourceLocale];
    if (!source) throw new ServiceError("promo_image_missing", 422, { field: "imageId" });
    const before = (prev?.imageId ?? {}) as Images;
    const added = [...new Set(Object.values(images))].filter(
      (id) => !Object.values(before).includes(id),
    );
    const media = await mediaOf(w.tx, [...new Set([...added, source])]);
    for (const id of added) {
      const m = media.get(id.toLowerCase());
      if (!m || !promoRatioFits(m.width ?? undefined, m.height ?? undefined)) {
        throw new ServiceError("promo_image_ratio", 422, { field: "imageId" });
      }
    }
    if (
      prev &&
      changed(before[owner.sourceLocale], source) &&
      !hasAlt(media.get(source.toLowerCase()), owner.sourceLocale) &&
      (await publishedEntry(w.tx, doc.id as string))
    ) {
      throw new ServiceError("promo_image_alt_missing", 422, { field: "imageId" });
    }
  },
};

/** Gives every placement its weight. */
function fillWeights(doc: Doc): void {
  const placements = doc.placements as Partial<PromoPlacement>[] | undefined;
  if (!Array.isArray(placements)) return;
  for (const p of placements) {
    if (p && typeof p === "object" && p.weight === undefined) p.weight = PROMO_WEIGHT_DEFAULT;
  }
}

export const promoEntryHooks: ResourceHooks = {
  async prepare({ doc }) {
    fillWeights(doc);
  },
  async check({ w, op, owner, doc, prev }: HookArgs) {
    if (op === "delete") return;
    const before = new Map(
      ((prev?.placements ?? []) as PromoPlacement[]).map((p) => [p.slot, p.targetIds ?? []]),
    );
    for (const p of (doc.placements ?? []) as PromoPlacement[]) {
      const target = PROMO_SLOT_TARGETS[p.slot];
      const had = new Set(before.get(p.slot) ?? []);
      const added = (p.targetIds ?? []).filter((id) => !had.has(id));
      if (target && added.length) await checkIds(w.tx, owner, target, added, "placements");
    }
    const publishing =
      doc.status === "published" &&
      (prev?.status !== "published" || changed(prev?.publishedAt, doc.publishedAt));
    if (!publishing || !owner.sourceLocale) return;
    const promo = (
      await w.tx.execute(sql`SELECT image_id FROM promos
        WHERE id = ${doc.promoId as string} AND deleted_at IS NULL`)
    ).rows[0] as { image_id: Images } | undefined;
    const source = promo?.image_id[owner.sourceLocale];
    const media = await mediaOf(w.tx, source ? [source] : []);
    if (!source || !hasAlt(media.get(source.toLowerCase()), owner.sourceLocale)) {
      throw new ServiceError("promo_image_alt_missing", 422, { field: "status" });
    }
  },
};

/**
 * Refuses (`409 promo_image_in_use`) to delete the media item `mediaId` while it is the image of a
 * live promo in its event's default locale, or the promo's only image.
 */
export async function checkPromoImageDelete(tx: Tx, mediaId: string): Promise<void> {
  const id = mediaId.toLowerCase();
  const r = await tx.execute(sql`SELECT 1 FROM promos p JOIN events e ON e.id = p.event_id
    WHERE p.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM jsonb_each_text(p.image_id) x WHERE lower(x.value) = ${id})
      AND (lower(p.image_id ->> e.default_locale) = ${id}
        OR NOT EXISTS (SELECT 1 FROM jsonb_each_text(p.image_id) x WHERE lower(x.value) <> ${id}))
    LIMIT 1`);
  if (r.rows.length) throw new ServiceError("promo_image_in_use", 409);
}

/**
 * Refuses (`422 promo_image_alt_missing` on `alt`) alt text `alt` for the media item `mediaId`
 * when it lacks the text of the default locale of an event where the item is the default locale's
 * image of a live promo with a published entry.
 */
export async function checkPromoImageAlt(tx: Tx, mediaId: string, alt: unknown): Promise<void> {
  const r = await tx.execute(sql`SELECT e.default_locale AS locale
    FROM promos p JOIN events e ON e.id = p.event_id
    WHERE p.deleted_at IS NULL AND lower(p.image_id ->> e.default_locale) = ${mediaId.toLowerCase()}
      AND EXISTS (SELECT 1 FROM promo_entries pe WHERE pe.promo_id = p.id
        AND pe.deleted_at IS NULL AND pe.status = 'published')`);
  const texts = (alt ?? {}) as Record<string, string>;
  for (const { locale } of r.rows as { locale: string }[]) {
    if (!texts[locale]?.trim()) {
      throw new ServiceError("promo_image_alt_missing", 422, { field: "alt" });
    }
  }
}
