/** What every part of check-in and the staff orders use: optional fields and instants. */
import { trimInstant } from "../../time.ts";

export const iso = (v: string | null | undefined) => (v ? trimInstant(v) : undefined);
export const opt = <K extends string, V>(k: K, v: V | null | undefined) =>
  (v === null || v === undefined ? {} : { [k]: v }) as Partial<Record<K, V>>;
