/**
 * Reads every stored document of an organization, deleted ones included, through the current code
 * (decode, then check against its entity). Used by the release upgrade job on dumps, and fit for a
 * future `odeon doctor` check: a row that no longer decodes is reported, never fixed.
 */
import { withOrg, type Db } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { resourceDefs } from "./resources/defs.ts";
import { rawDocFromRow, selectList, parseDoc } from "./resources/store.ts";
import type { Row } from "./resources/define.ts";

export interface StoredCheck {
  /** Rows read per resource name. */
  checked: Record<string, number>;
  /** `<resource> <id>: <error>` for each row that does not decode. */
  errors: string[];
}

export async function checkStoredDocuments(db: Db, orgId: string): Promise<StoredCheck> {
  const out: StoredCheck = { checked: {}, errors: [] };
  await withOrg(db, orgId, async (tx) => {
    for (const def of resourceDefs) {
      const rows = (
        await tx.execute(
          sql`SELECT ${selectList(def)} FROM ${sql.raw(def.tableName)} t ORDER BY t.id`,
        )
      ).rows as Row[];
      const raw = rows.map((r) => rawDocFromRow(def, r));
      if (raw.length) await def.hooks?.readMany?.(tx, raw);
      let n = 0;
      for (const d of raw) {
        try {
          parseDoc(def, d);
          n++;
        } catch (e) {
          out.errors.push(`${def.name} ${String(d.id)}: ${(e as Error).message.slice(0, 300)}`);
        }
      }
      out.checked[def.name] = n;
    }
  });
  return out;
}
