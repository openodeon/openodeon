/**
 * Text search on lists: `q` on `list`, over the fields that name an item (field metadata
 * `searchable`).
 *
 * Each searched table keeps its rows' lexemes in `search_terms` through a trigger
 * whose arguments name its searched columns: `tr:<column>` for a translatable field (every
 * locale, unaccented and unstemmed, plus stemmed in the locale's language), `text:<column>` for a
 * plain text column, `data:<column>` for a custom collection item's `data`. `searchTriggerSql`
 * prints the trigger a definition needs: a new searchable field needs a migration recreating it
 * (a test fails until it exists).
 *
 * The query: words are split on whitespace and all must match. A word matches its unaccented,
 * unstemmed lexemes (so an exact name always matches) or its stem in one of the launch languages;
 * the last word matches as a prefix, for type-ahead. Postgres computes the lexemes (`to_tsvector`
 * with the same configurations as the trigger), and they are compared to `search_terms.term` as
 * bound values (`=`, `^@` for a prefix): no user text is parsed as query syntax, and both operators
 * are leakproof, so the btree is used under row-level security.
 *
 * A GIN index on a `tsvector` expression, the usual design, is never used by the server's role:
 * `@@` is not leakproof, so the planner filters row by row. Measured on 210,000 searched rows,
 * that took 180 to 330 ms per list against 1 to 8 ms with `search_terms`. A trigram index fails
 * the same way (`%` and `LIKE` are not leakproof), so `pg_trgm` is not installed.
 *
 * Results keep the list's order and are not ranked. Ranking with keyset cursors needs a stable
 * rank per row inside the cursor, and every list already has an order a person chose.
 */
import type { Tx } from "@openodeon/db";
import { sql, type SQL } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import type { ResourceDef } from "./define.ts";
import { pgArray } from "./store.ts";

/** Longest `q` accepted, in characters. */
export const SEARCH_MAX = 200;

/** Configurations a query word is tried with: unstemmed first, then each language's stemmer. */
const CONFIGS = [
  "odeon_simple",
  "odeon_english",
  "odeon_french",
  "odeon_spanish",
  "odeon_german",
  "odeon_italian",
  "odeon_dutch",
  "odeon_portuguese",
];

export function isSearchable(def: ResourceDef): boolean {
  return def.search.columns.length > 0 || def.search.relations.length > 0;
}

/** The arguments of a table's search trigger: its searched columns, `<kind>:<column>`. */
export function searchTriggerArgs(def: ResourceDef): string[] {
  return def.search.columns.map((c) => {
    const kind = c.kind === "translatable" ? "tr" : c.kind === "json" ? "data" : "text";
    return `${kind}:${c.column}`;
  });
}

/** The `CREATE TRIGGER` statement a definition's search needs (the schema has one per table). */
export function searchTriggerSql(def: ResourceDef): string | null {
  const args = searchTriggerArgs(def);
  if (!args.length) return null;
  const cols = def.search.columns.map((c) => c.column).join(", ");
  return (
    `CREATE TRIGGER ${def.tableName}_search AFTER INSERT OR DELETE OR UPDATE OF ${cols} ` +
    `ON ${def.tableName} FOR EACH ROW EXECUTE FUNCTION odeon_search_sync(` +
    `${args.map((a) => `'${a}'`).join(", ")});`
  );
}

/** The words of `q`, or null when it has none (absent, empty or blank `q` searches nothing). */
export function searchWords(q: string | undefined): string[] | null {
  if (q === undefined) return null;
  if ([...q].length > SEARCH_MAX) throw new ServiceError("invalid_query", 400, { field: "q" });
  const words = q.split(/\s+/u).filter(Boolean);
  return words.length ? words : null;
}

/** A lexeme a term must equal, or start with. */
export interface Lexeme {
  lexeme: string;
  prefix: boolean;
}

/**
 * What `words` match: per word, alternatives (any one matches), each a list of lexemes a row must
 * all have. `lexemes[i]` holds word i's lexemes in each configuration, unstemmed first. The
 * unstemmed alternative takes the last word as a prefix; a stem equal to it adds nothing. A word
 * without lexemes (only punctuation) is left out; null when none is left: such a `q` searches
 * nothing, like an empty one.
 */
export function searchPlan(lexemes: string[][][]): Lexeme[][][] | null {
  const words: Lexeme[][][] = [];
  lexemes.forEach((configs, i) => {
    const [simple = [], ...stemmed] = configs;
    if (!simple.length) return;
    const prefix = i === lexemes.length - 1;
    const seen = new Set([[...simple].sort().join(" ")]);
    const alternatives = [simple.map((lexeme) => ({ lexeme, prefix }))];
    for (const s of stemmed) {
      const key = [...s].sort().join(" ");
      if (!s.length || seen.has(key)) continue;
      seen.add(key);
      alternatives.push(s.map((lexeme) => ({ lexeme, prefix: false })));
    }
    words.push(alternatives);
  });
  return words.length ? words : null;
}

/** Asks Postgres for each word's lexemes in each configuration, then plans the search. */
export async function searchLexemes(tx: Tx, words: string[]): Promise<Lexeme[][][] | null> {
  const rows = (
    await tx.execute(sql`
      SELECT w.i::int AS i, c.n::int AS n,
        tsvector_to_array(to_tsvector(('public.' || c.cfg)::regconfig, w.word)) AS lexemes
      FROM unnest(${pgArray(words)}::text[]) WITH ORDINALITY AS w(word, i),
        unnest(${sql.raw(`ARRAY[${CONFIGS.map((c) => `'${c}'`).join(", ")}]`)})
          WITH ORDINALITY AS c(cfg, n)`)
  ).rows as { i: number; n: number; lexemes: string[] }[];
  const out = words.map(() => CONFIGS.map(() => [] as string[]));
  for (const r of rows) out[r.i - 1]![r.n - 1] = r.lexemes;
  return searchPlan(out);
}

const termIs = (l: Lexeme) => (l.prefix ? sql`st.term ^@ ${l.lexeme}` : sql`st.term = ${l.lexeme}`);

/** The ids of `table`'s rows that match every word of the plan. */
function matchingIds(table: string, plan: Lexeme[][][]): SQL {
  const select = (cond: SQL) =>
    sql`SELECT st.id FROM search_terms st WHERE st.entity = ${table} AND ${cond}`;
  const word = (alternatives: Lexeme[][]) => {
    const single = alternatives.filter((a) => a.length === 1).map((a) => termIs(a[0]!));
    const parts: SQL[] = [];
    if (single.length) parts.push(select(sql`(${sql.join(single, sql` OR `)})`));
    for (const a of alternatives.filter((x) => x.length > 1)) {
      parts.push(
        sql`(${sql.join(
          a.map((l) => select(termIs(l))),
          sql` INTERSECT `,
        )})`,
      );
    }
    return sql`(${sql.join(parts, sql` UNION `)})`;
  };
  return sql.join(plan.map(word), sql` INTERSECT `);
}

/**
 * The condition "row `t` matches the plan": through its own searchable columns, or a searchable
 * relation whose live target matches (a lineup entry by its participant's name, a session by its
 * participants'). `targetOf` resolves a relation's target definition.
 */
export function searchCondition(
  def: ResourceDef,
  plan: Lexeme[][][],
  targetOf: (entityType: string) => ResourceDef | undefined,
): SQL {
  const alternatives: SQL[] = [];
  if (def.search.columns.length) {
    alternatives.push(sql`t.id IN (${matchingIds(def.tableName, plan)})`);
  }
  for (const r of def.search.relations) {
    const target = targetOf(r.target);
    if (!target?.search.columns.length) continue;
    const table = sql.raw(target.tableName);
    const ids = sql`SELECT x.id FROM ${table} x
      WHERE x.deleted_at IS NULL AND x.id IN (${matchingIds(target.tableName, plan)})`;
    const column = r.column ? sql.raw(`t.${r.column}`) : null;
    if (!column) alternatives.push(def.hooks!.searchRelation!(r.field, ids));
    else if (r.many) alternatives.push(sql`${column} && ARRAY(${ids})`);
    else alternatives.push(sql`${column} IN (${ids})`);
  }
  if (alternatives.length === 1) return alternatives[0]!;
  // Each alternative as its own list of ids, so each can use its own index.
  return sql`t.id IN (${sql.join(
    alternatives.map((a) => sql`SELECT t.id FROM ${sql.raw(def.tableName)} t WHERE ${a}`),
    sql` UNION `,
  )})`;
}
