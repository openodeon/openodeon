/**
 * The work of the `organizations.delete` job, after `requestDeletion` marked the
 * organization `deleting`, removed its memberships and invitations and wrote the record in
 * `organization_deletions`. Each step is recorded there, and each is safe to run again, so the job
 * resumes after a crash wherever it stopped:
 *
 * 1. `rows`: every tenant table, children first, in batches through `odeon_purge_org_rows` (as
 *    the owner, confined to the organization by row-level security). Excluded tables too: the
 *    deletion is driven by the same catalog as the export, not by what the archive carries.
 * 2. `files`: every object under the organization's prefixes in the file driver. Its export
 *    archives stay until their own expiry (`organizations.exports_cleanup`): the client may still
 *    need to download the export the deletion was made with.
 * 3. `identity`: what is left of memberships and invitations, the organization row, and the users
 *    who were members when it began and are now in no organization, instance admins aside.
 */
import type { Db } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { mediaVariantsPrefix } from "../media/urls.ts";
import { organizationFilePrefixes, type TransferFiles } from "./export.ts";
import { parentsFirst, readCatalog, selfReferences, type Queryable } from "./transfer-catalog.ts";

/** Rows removed per call of odeon_purge_org_rows. */
const PURGE_BATCH = 1000;

const textArray = (xs: string[]) =>
  `{${xs.map((x) => `"${x.replace(/(["\\])/g, "\\$1")}"`).join(",")}}`;

export interface DeletionDeps {
  db: Db;
  files: TransferFiles;
  signal?: AbortSignal;
}

/** Runs the deletion of `orgId` to its end. Returns false when there is no deletion to run. */
export async function runDeletion(deps: DeletionDeps, orgId: string): Promise<boolean> {
  const { db } = deps;
  const read = async () =>
    (
      (
        await db.execute(sql`SELECT step, member_user_ids FROM organization_deletions
          WHERE organization_id = ${orgId}`)
      ).rows as { step: "rows" | "files" | "identity" | "done"; member_user_ids: string[] }[]
    )[0];
  let rec = await read();
  if (!rec || rec.step === "done") return false;

  if (rec.step === "rows") {
    const tenant = await readCatalog((db as unknown as { $client: Queryable }).$client);
    const order = parentsFirst(tenant, new Set(tenant.keys())).reverse();
    for (const table of order) {
      const self = selfReferences(tenant.get(table)!);
      const boundFirst = textArray(self.bound);
      let first = true;
      for (;;) {
        deps.signal?.throwIfAborted();
        const nulls = first ? textArray(self.cleared) : "{}";
        first = false;
        const [r] = (
          await db.execute(
            sql`SELECT odeon_purge_org_rows(${orgId}, ${table}, ${PURGE_BATCH}, ${nulls}::text[],
              ${boundFirst}::text[]) AS n`,
          )
        ).rows as { n: number }[];
        const n = r?.n ?? 0;
        if (n > 0) {
          await db.execute(sql`UPDATE organization_deletions SET rows_deleted = rows_deleted + ${n}
            WHERE organization_id = ${orgId}`);
        }
        if (n < PURGE_BATCH) break;
      }
    }
    await db.execute(sql`UPDATE organization_deletions SET step = 'files'
      WHERE organization_id = ${orgId}`);
    rec = await read();
  }

  if (rec!.step === "files") {
    // The organization's files, and the variants rendered of its media, which no export carries.
    for (const prefix of [...organizationFilePrefixes(orgId), mediaVariantsPrefix(orgId)]) {
      for (;;) {
        const objects = await deps.files.list(prefix);
        if (objects.length === 0) break;
        for (const o of objects) {
          deps.signal?.throwIfAborted();
          await deps.files.delete(o.key);
          await db.execute(sql`UPDATE organization_deletions SET files_deleted = files_deleted + 1
            WHERE organization_id = ${orgId}`);
        }
      }
    }
    await db.execute(sql`UPDATE organization_deletions SET step = 'identity'
      WHERE organization_id = ${orgId}`);
    rec = await read();
  }

  if (rec!.step === "identity") {
    await db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM invitations WHERE organization_id = ${orgId}`);
      await tx.execute(sql`DELETE FROM members WHERE organization_id = ${orgId}`);
      await tx.execute(sql`UPDATE auth_sessions SET active_organization_id = NULL
        WHERE active_organization_id = ${orgId}`);
      await tx.execute(sql`DELETE FROM organizations WHERE id = ${orgId}`);
      const gone = await tx.execute(sql`DELETE FROM users u
        WHERE u.id = ANY(${textArray(rec!.member_user_ids)}::text[])
          AND NOT EXISTS (SELECT 1 FROM members m WHERE m.user_id = u.id)
          AND NOT EXISTS (SELECT 1 FROM instance_admins a WHERE a.user_id = u.id)`);
      await tx.execute(sql`UPDATE organization_deletions SET step = 'done', status = 'done',
          users_deleted = ${gone.rowCount ?? 0}, finished_at = now()
        WHERE organization_id = ${orgId}`);
    });
  }
  return true;
}
