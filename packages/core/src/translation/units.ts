/**
 * Translation units. A unit is one translatable string of one entity in one target
 * locale: (entity type, entity id, field, target locale), and for the list-valued fields `links`
 * and `details` one string inside the list, addressed by its index and key.
 *
 * Unit ids leave the target locale out (an XLIFF file names it once, in `trgLang`):
 *
 *   <entity_type>:<entity id>:<field>                 activity:3f0c…:title
 *   <entity_type>:<entity id>:<field>:<index>:<key>   participant:9b1d…:links:0:label
 *   <entity_type>:<entity id>:<path>                  page:5d0c…:blocks:hero:heading
 *                                                     app:7a2e…:screens:home:blocks:news:heading
 *   <entity_type>:<entity id>:data:<property>         activity:3f0c…:data:country
 *   <entity_type>:<entity id>:roles:<key>:label       activity_type:8e4b…:roles:director:label
 *
 * The third form is for pages, the site document, forms, the app document and the app controls
 *, whose translatable values sit below the top level: the field is the
 * leaf's path, made of object keys and list item ids, never indexes
 * (`blocks:<block id>:items:<item id>:caption`, `navigation:<item id>:label`,
 * `fields:<field key>:options:<option>:label`, `screens:<screen id>:title`,
 * `maintenance:message`). A page's own fields are paths of one part (`page:5d0c…:title`).
 *
 * The fourth and fifth forms name text an activity or an activity type holds below the top
 * level, beside its top-level fields: an `x-odeon-translatable` property of an activity's `data`
 * (by its type's schema) and the label of an activity type's role (by the role's key). Their field
 * is `data:<property>` and `roles:<key>:label`.
 *
 * Every part is an XML NMTOKEN, so an id is a valid XLIFF `unit` id as it is. `entity_type` is the
 * snake case name translation_state uses, the field a top-level translatable field, a custom
 * item's `x-odeon-translatable` property or one of the paths above, the key `label` (links and
 * details) or `value` (details).
 *
 * Everything here is pure: the database reads are in view.ts.
 */
import { textProblem, uuid } from "@openodeon/schema";
import { valueHash } from "../write/hash.ts";

export const UNIT_STATES = ["missing", "outdated", "current"] as const;
export type UnitState = (typeof UNIT_STATES)[number];

/** How a field holds its text: one string, or a list of links or details. */
export type UnitKind = "text" | "markdown" | "slug" | "links" | "details";

export interface UnitAddress {
  entityType: string;
  entityId: string;
  field: string;
  /** Item of a `links` or `details` list. */
  index?: number;
  /** `label` or `value`. */
  key?: "label" | "value";
}

const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** Entity types whose units are named by a path. */
export const PATH_ENTITY_TYPES: readonly string[] = ["page", "site", "form", "app", "app_controls"];
const PATH_PART = /^[A-Za-z0-9_.-]{1,64}$/;
const UNIT_ID_MAX = 400;
const ENTITY_TYPE = /^[a-z][a-z_]{0,63}$/;
const INDEX_MAX = 10_000;
const ROLE_KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function formatUnitId(a: UnitAddress): string {
  const base = `${a.entityType}:${a.entityId}:${a.field}`;
  return a.index === undefined ? base : `${base}:${a.index}:${a.key}`;
}

/** The address of a unit id, or null when it is not one (wrong shape, upper case uuid, ...). */
export function parseUnitId(id: string): UnitAddress | null {
  if (typeof id !== "string" || id.length > UNIT_ID_MAX) return null;
  const parts = id.split(":");
  if (parts.length >= 3 && PATH_ENTITY_TYPES.includes(parts[0]!)) {
    const [entityType, entityId, ...path] = parts as [string, string, ...string[]];
    if (!uuid.safeParse(entityId).success || entityId !== entityId.toLowerCase()) return null;
    if (!path.every((p) => PATH_PART.test(p))) return null;
    return { entityType, entityId, field: path.join(":") };
  }
  if (parts.length !== 3 && parts.length !== 4 && parts.length !== 5) return null;
  const [entityType, entityId, field, index, key] = parts as [
    string,
    string,
    string,
    string?,
    string?,
  ];
  if (!ENTITY_TYPE.test(entityType) || !FIELD.test(field)) return null;
  if (!uuid.safeParse(entityId).success || entityId !== entityId.toLowerCase()) return null;
  if (parts.length === 4) {
    // A property of an activity's `data`.
    if (field !== "data" || !FIELD.test(index!)) return null;
    return { entityType, entityId, field: `data:${index}` };
  }
  if (parts.length === 5 && field === "roles") {
    // The label of an activity type's role, by its key.
    if (!ROLE_KEY.test(index!) || key !== "label") return null;
    return { entityType, entityId, field: `roles:${index}:label` };
  }
  if (index === undefined) return { entityType, entityId, field };
  if (!/^(0|[1-9][0-9]{0,4})$/.test(index) || Number(index) > INDEX_MAX) return null;
  if (key !== "label" && key !== "value") return null;
  return { entityType, entityId, field, index: Number(index), key };
}

/** What a translator needs to know about a field. */
export interface FieldSpec {
  field: string;
  kind: UnitKind;
  /** Message id of the field's label (`field.common.title.label`), null for custom items. */
  labelId: string | null;
  /** A custom item property's `title`, as the organizer wrote it. */
  title: string | null;
  /** Characters (code points), when the field sets a tighter bound than the byte limit. */
  maxLength: number | null;
  minLength: number | null;
  /** For the label of a link (`LinkTarget`): its kind and what it points at. */
  link?: { kind: string; url: string };
}

/** Translation state metadata of one (field, locale), from translation_state. */
export interface StateRow {
  valueHash: string;
  sourceLocale: string | null;
  sourceHash: string | null;
  /** Time of the last write, `YYYY-MM-DDTHH:MM:SS.ffffffZ` (fixed width, so it compares as text). */
  updatedAt: string;
}

/**
 * The state of a target locale's value of one field, against the source locale `source` (the
 * event's default locale). Rules, in order:
 *
 * - no value in the target locale: `missing`;
 * - no state row (written past the write path, as the fixture seed does): `current`;
 * - a translation of the source locale: `outdated` when its `source_hash` differs from the source
 *   value's hash, else `current`;
 * - a translation of another locale (the event's default locale changed since): `outdated`;
 * - an original (no source recorded: written while the source was empty, or media, whose values
 *   the write path records as originals): `outdated` when the source locale's value was written
 *   after it, else `current`.
 */
export function fieldState(i: {
  sourceLocale: string;
  sourceValue: unknown;
  targetValue: unknown;
  sourceRow?: StateRow;
  targetRow?: StateRow;
}): UnitState {
  if (i.targetValue === undefined) return "missing";
  const t = i.targetRow;
  if (!t) return "current";
  if (t.sourceLocale !== null) {
    if (t.sourceLocale !== i.sourceLocale) return "outdated";
    return t.sourceHash === valueHash(i.sourceValue) ? "current" : "outdated";
  }
  const s = i.sourceRow;
  if (s && s.updatedAt > t.updatedAt) return "outdated";
  return "current";
}

/** One unit of a field, before its context is added. */
export interface FieldUnit {
  address: UnitAddress;
  source: string;
  target: string | null;
  state: UnitState;
  /** The target list's length differs from the source's (lists only). */
  listMismatch?: true;
  /** Link kind and address, for a link label. */
  link?: { kind: string; url: string };
}

export type Item = Record<string, unknown>;
export const isItem = (v: unknown): v is Item =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : null);

/** The keys of a list item that hold translatable text. */
export function listKeys(kind: UnitKind, item: Item): ("label" | "value")[] {
  if (kind === "links") return typeof item.label === "string" ? ["label"] : [];
  if (kind === "details") return ["label", "value"];
  return [];
}

/**
 * The units of one field in one target locale, in a stable order (list items by index, then key).
 * A field whose source value is absent or empty has none.
 */
export function fieldUnits(
  spec: FieldSpec,
  base: { entityType: string; entityId: string },
  sourceValue: unknown,
  targetValue: unknown,
  state: UnitState,
): FieldUnit[] {
  const at = { ...base, field: spec.field };
  if (spec.kind !== "links" && spec.kind !== "details") {
    const source = str(sourceValue);
    if (source === null || source === "") return [];
    return [{ address: at, source, target: str(targetValue), state }];
  }
  if (!Array.isArray(sourceValue)) return [];
  const target = Array.isArray(targetValue) ? targetValue : null;
  const mismatch = target !== null && target.length !== sourceValue.length;
  const out: FieldUnit[] = [];
  sourceValue.forEach((item, index) => {
    if (!isItem(item)) return;
    for (const key of listKeys(spec.kind, item)) {
      const source = str(item[key]);
      if (source === null) continue;
      const t = target && !mismatch && isItem(target[index]) ? str(target[index][key]) : null;
      const unit: FieldUnit = {
        address: { ...at, index, key },
        source,
        target: mismatch ? null : t,
        state: target === null ? "missing" : mismatch ? "outdated" : t === null ? "missing" : state,
      };
      if (mismatch) unit.listMismatch = true;
      if (spec.kind === "links") unit.link = { kind: String(item.kind), url: String(item.url) };
      out.push(unit);
    }
  });
  return out;
}

/** Why a translated text is refused, or null. Lengths count code points. */
export function textIssue(spec: FieldSpec, text: string): string | null {
  const p = textProblem(text);
  if (p) return p;
  const n = [...text].length;
  if (spec.maxLength !== null && n > spec.maxLength) return "too_long";
  if (n < Math.max(spec.minLength ?? 0, 1)) return "empty";
  if (spec.kind === "slug" && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(text)) return "invalid_slug";
  return null;
}
