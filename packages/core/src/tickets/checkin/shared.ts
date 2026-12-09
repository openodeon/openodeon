/** What every part of check-in uses: reading a body, optional fields and instants. */
import type { z } from "zod";
import { ServiceError } from "../../errors.ts";
import { trimInstant } from "../../time.ts";

export const iso = (v: string | null | undefined) => (v ? trimInstant(v) : undefined);
export const opt = <K extends string, V>(k: K, v: V | null | undefined) =>
  (v === null || v === undefined ? {} : { [k]: v }) as Partial<Record<K, V>>;

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input ?? {});
  if (!r.success) {
    const field = r.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  return r.data;
}

export function isoSqlText(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}
