/** The list search index. */
import { pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";

// List search. Tenant table, derived: kept by triggers on the searched tables.

/** One lexeme of a searched row (`entity` is its table). `term` has the "C" collation. */
export const searchTerms = pgTable(
  "search_terms",
  {
    orgId: text("org_id").notNull(),
    entity: text().notNull(),
    id: uuid().notNull(),
    term: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.entity, t.term, t.id] })],
);
