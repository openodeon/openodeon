/**
 * Storing a site document: what `site.update` and a translation unit's write share once
 * the new document is validated and the caller's right to make the change is checked. The ids it
 * adds must name live rows, the row is written, its translatable leaves are tracked and the
 * change is audited as `site.update`. Refused while the event's `site` product is off.
 */
import { Site } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { pgErrorCode, ServiceError } from "../errors.ts";
import type { Doc, Owner } from "../resources/define.ts";
import { addedRefs, checkSiteRefs } from "../resources/pages.ts";
import { assertProduct } from "../products/index.ts";
import type { WriteScope } from "../write/path.ts";
import { diffSummary } from "../write/summary.ts";
import { siteLeaves, siteRefs } from "@openodeon/document";

export interface StoreSiteInput {
  eventId: string;
  owner: Owner;
  /** The row's id, null for the first write of the event's site. */
  siteId: string | null;
  prev: (Site & Doc) | null;
  doc: Site & Doc;
}

/** Writes `doc` as the event's site document and returns the row's id. */
export async function storeSite(w: WriteScope, a: StoreSiteInput): Promise<string> {
  const { owner, prev, doc } = a;
  await assertProduct(w.tx, a.eventId, "site");
  await checkSiteRefs(w.tx, owner, addedRefs(prev ? siteRefs(prev) : [], siteRefs(doc)), (r) => {
    const [, field, ...rest] = r.path.split("/");
    return { field: field!, ...(rest.length ? { path: `/${rest.join("/")}` } : {}) };
  });
  const json = JSON.stringify(doc);
  let id = a.siteId;
  if (id) {
    await w.tx.execute(sql`UPDATE sites SET doc = ${json}::jsonb,
        schema_version = ${Site.schemaVersion},
        updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
      WHERE id = ${id}`);
  } else {
    const rows = (
      await w.tx
        .execute(
          sql`INSERT INTO sites (org_id, event_id, doc, schema_version)
            VALUES (${w.ctx.orgId}, ${a.eventId}, ${json}::jsonb, ${Site.schemaVersion})
            RETURNING id`,
        )
        .catch((err: unknown) => {
          // Two first writes at once: the other one made the row.
          if (pgErrorCode(err) === "23505") throw new ServiceError("conflict", 409);
          throw err;
        })
    ).rows as { id: string }[];
    id = rows[0]!.id;
  }
  await w.translations({
    entityType: "site",
    entityId: id,
    eventId: a.eventId,
    sourceLocale: owner.sourceLocale,
    before: prev ? siteLeaves(prev) : null,
    after: siteLeaves(doc),
  });
  w.audit({
    action: "site.update",
    entityType: "site",
    entityId: id,
    summary: { eventId: a.eventId, changes: diffSummary(prev, doc) },
  });
  return id;
}
