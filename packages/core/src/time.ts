import { sql, type SQL } from "drizzle-orm";

/**
 * SQL that formats a timestamptz column as a UTC instant with microseconds,
 * `2027-07-09T21:00:00.123456Z`. JavaScript dates only keep milliseconds, and feed merges order
 * upserts by `updatedAt`, so instants are formatted in Postgres.
 */
export function isoSql(column: string): SQL {
  return sql.raw(isoSqlText(column));
}

/** `isoSql` as text, for a column list built with `sql.raw`. */
export function isoSqlText(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

/** Drops trailing zeros of the fraction: `…:00.500000Z` → `…:00.5Z`, `…:00.000000Z` → `…:00Z`. */
export function trimInstant(s: string): string {
  return s.replace(/(\.\d*?)0+Z$/, "$1Z").replace(/\.Z$/, "Z");
}
