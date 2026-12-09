/** The mapping as the editor holds it, and its conversion from and to the stored one. */
import type { ImportFieldSource, ImportMapping } from "@openodeon/sdk";
import { sourcesOf } from "./fields.ts";

/** The working copy of a mapping: every field's sources as a list. */
export type Draft = Omit<ImportMapping, "fields"> & { fields: Record<string, ImportFieldSource[]> };

export function toDraft(m: ImportMapping): Draft {
  return {
    ...m,
    fields: Object.fromEntries(Object.entries(m.fields ?? {}).map(([k, v]) => [k, sourcesOf(v)])),
  };
}

export function toMapping(d: Draft): ImportMapping {
  const fields: ImportMapping["fields"] = {};
  for (const [k, list] of Object.entries(d.fields)) {
    if (!list.length) continue;
    fields[k] = list.length === 1 ? list[0]! : list;
  }
  return { ...d, fields };
}
