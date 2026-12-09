/**
 * One row of a file through a mapping: the values of its fields, the relations still to resolve
 * (names to look up), and its problems as codes with the column they come from. Pure: relations
 * are resolved and items written by run.ts.
 *
 * An empty cell is no value: a new item does not get the field, and an existing one keeps what it
 * has. Translatable values are per locale, so a file that holds only English titles leaves the
 * French ones alone.
 */
import { LINK_KINDS, uuid as uuidSchema, type Link, type RelationTarget } from "@openodeon/schema";
import { cellList, cellText, type TableRow } from "./table.ts";
import {
  sourcesOf,
  targetFields,
  type FieldSource,
  type ImportMapping,
  type TargetField,
} from "./mapping.ts";
import {
  addDays,
  formatDate,
  formatInstant,
  parseDate,
  parseDateTime,
  parseTime,
  zonedToUtc,
  type LocalDate,
  type LocalTime,
} from "./time.ts";

export interface RowError {
  code: string;
  column?: string;
  field?: string;
}

export interface RelationNeed {
  field: string;
  target: RelationTarget | "tag" | "media";
  many: boolean;
  match: "name" | "id" | "key";
  /** A list of objects naming the target, with the source's billing or role (`FieldType`). */
  item?: { field: string; option: "billing" | "role"; value?: string };
  /** With `match: key`, the import source the keys are looked up in. */
  source?: string;
  /** Names (or ids) in the order the file lists them, without repeats. */
  values: string[];
  create: boolean;
  /** Tag group, or kind of a created place or participant. */
  kind?: string;
  /** Locale a created item's name is written in. */
  locale: string;
  column?: string;
}

export interface ConvertedRow {
  ref: string | null;
  /** Field values. Translatable fields, links and details hold only the locales the row fills. */
  values: Record<string, unknown>;
  relations: RelationNeed[];
  /** `rank` of a participant's lineup entry. */
  rank?: number;
  errors: RowError[];
}

export interface ConvertContext {
  timeZone: string;
  defaultLocale: string;
  /** The edition's day start, `HH:MM`, for `festivalDay`. */
  dayStartsAt: string | null;
}

export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const TRUE = new Set(["true", "yes", "y", "1", "x", "oui", "ja", "si", "sí", "vrai"]);
const FALSE = new Set(["false", "no", "n", "0", "non", "nein", "faux"]);

/** A source's raw value in a row: its constant, or its column's cell with `values` replaced. */
function rawOf(s: FieldSource, row: TableRow): string | string[] {
  if (s.constant !== undefined) return String(s.constant);
  const cell = row.cells[s.column!];
  if (cell === undefined) return "";
  const replace = (v: string) => {
    if (!s.values) return v;
    const t = v.trim();
    if (s.values[t] !== undefined) return s.values[t]!;
    const hit = Object.keys(s.values).find((k) => k.toLowerCase() === t.toLowerCase());
    return hit === undefined ? v : s.values[hit]!;
  };
  return Array.isArray(cell) ? cell.map(replace) : replace(cell);
}

/** Problems found while reading the file are reported on its row, before any mapping. */
export function convertRow(
  mapping: ImportMapping,
  row: TableRow,
  ctx: ConvertContext,
): ConvertedRow {
  const errors: RowError[] = (row.problems ?? []).map((p) => ({ ...p }));
  const values: Record<string, unknown> = {};
  const relations: RelationNeed[] = [];
  let rank: number | undefined;
  const fields = new Map(targetFields(mapping.target).map((f) => [f.name, f]));
  const fail = (code: string, f: TargetField, s?: FieldSource) =>
    errors.push({ code, field: f.name, ...(s?.column !== undefined ? { column: s.column } : {}) });

  let ref: string | null = null;
  if (mapping.key) {
    ref = cellText(row.cells[mapping.key.column]);
    if (!ref) errors.push({ code: "missing_key", column: mapping.key.column });
    else if (ref.length > 500) errors.push({ code: "key_too_long", column: mapping.key.column });
  }

  const time: Partial<Record<"date" | "startTime" | "endTime" | "doorsTime", unknown>> = {};
  // An all-day end (ICS DTEND;VALUE=DATE) goes with an all-day start: no time, so no end either.
  let dateOnlyEnd: { f: TargetField; s: FieldSource } | null = null;

  for (const [name, spec] of Object.entries(mapping.fields)) {
    const f = fields.get(name);
    if (!f) continue;
    const t = f.field;
    for (const s of sourcesOf(spec)) {
      const raw = rawOf(s, row);
      const text = cellText(raw);
      const locale = s.locale ?? ctx.defaultLocale;
      switch (t.type) {
        case "relation": {
          const list = t.many ? cellList(raw, s.separator) : text ? [text] : [];
          if (!list.length) break;
          const match =
            s.match ?? (t.target === "media" ? "id" : t.target === "activity" ? "key" : "name");
          const vals = [...new Set(list)];
          if (match === "id" && vals.some((v) => !uuidSchema.safeParse(v).success)) {
            fail("invalid_id", f, s);
            break;
          }
          if (match === "key" && t.target !== "activity") {
            fail("match_by_key_not_allowed", f, s);
            break;
          }
          if (
            match === "name" &&
            t.target !== "tag" &&
            !["participant", "place", "category", "activityType"].includes(t.target)
          ) {
            fail("match_by_id_only", f, s);
            break;
          }
          const option = t.item ? s[t.item.option] : undefined;
          relations.push({
            field: name,
            target: t.target,
            many: t.many,
            match,
            values: vals,
            create: s.create === true,
            ...(t.item ? { item: { ...t.item, ...(option ? { value: option } : {}) } } : {}),
            ...(s.source ? { source: s.source } : {}),
            ...(s.kind ? { kind: s.kind } : {}),
            locale,
            ...(s.column !== undefined ? { column: s.column } : {}),
          });
          break;
        }
        case "text": {
          if (!text) break;
          const v = s.slugify ? slugify(text) : text;
          if (!v) {
            fail("invalid_slug", f, s);
            break;
          }
          if (t.translatable) {
            values[name] = { ...(values[name] as Record<string, string> | undefined), [locale]: v };
          } else values[name] = v;
          break;
        }
        case "links": {
          const urls = cellList(raw, s.separator);
          if (!urls.length) break;
          const kind = s.linkKind ?? guessLinkKind(urls[0]!);
          const list = (
            (values[name] as Record<string, Link[]> | undefined)?.[locale] ?? []
          ).slice();
          for (const url of urls) {
            const href = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
            if (!/^https?:\/\/\S+$/i.test(href)) {
              fail("invalid_url", f, s);
              continue;
            }
            list.push({ kind, url: href, ...(s.label ? { label: s.label } : {}) });
          }
          if (list.length) values[name] = { ...(values[name] as object), [locale]: list };
          break;
        }
        case "details": {
          if (!text) break;
          const label = s.label ?? s.column ?? name;
          const list = (
            (values[name] as Record<string, unknown[]> | undefined)?.[locale] ?? []
          ).slice();
          list.push({ label, value: text });
          values[name] = { ...(values[name] as object), [locale]: list };
          break;
        }
        case "enum": {
          if (!text) break;
          const hit = t.values.find((v) => v.toLowerCase() === text.toLowerCase());
          if (hit === undefined) fail("invalid_enum", f, s);
          else values[name] = hit;
          break;
        }
        case "number": {
          if (!text) break;
          const n = Number(text.includes(".") ? text : text.replace(",", "."));
          if (!Number.isFinite(n) || (t.integer && !Number.isInteger(n))) {
            fail("invalid_number", f, s);
          } else if (f.virtual && name === "rank") rank = n;
          else values[name] = n;
          break;
        }
        case "boolean": {
          if (!text) break;
          const l = text.toLowerCase();
          if (TRUE.has(l)) values[name] = true;
          else if (FALSE.has(l)) values[name] = false;
          else fail("invalid_boolean", f, s);
          break;
        }
        case "date": {
          if (!text) break;
          const d = parseDate(text, mapping.dateFormat);
          if (!d) fail("invalid_date", f, s);
          else if (f.virtual) time.date = d;
          else values[name] = formatDate(d);
          break;
        }
        case "time": {
          if (!text) break;
          const tm = parseTime(text);
          if (!tm) fail("invalid_time", f, s);
          else time[name as "startTime" | "endTime" | "doorsTime"] = tm;
          break;
        }
        case "datetime": {
          if (!text) break;
          const v = parseDateTime(text, mapping.dateFormat);
          if (!v) {
            fail("invalid_datetime", f, s);
            break;
          }
          if (v.kind === "instant") values[name] = formatInstant(v.ms);
          else if (v.kind === "local") {
            values[name] = formatInstant(zonedToUtc(v.date, v.time, ctx.timeZone));
          } else if (name === "startsAt") values.day = formatDate(v.date);
          else if (name === "endsAt") dateOnlyEnd = { f, s };
          else fail("invalid_datetime", f, s);
          break;
        }
      }
    }
  }

  if (dateOnlyEnd && values.startsAt !== undefined)
    fail("invalid_datetime", dateOnlyEnd.f, dateOnlyEnd.s);
  if (mapping.target === "sessions") sessionTimes(mapping, ctx, time, values);
  if (values.day !== undefined && values.startsAt !== undefined) delete values.day;
  if (values.endsAt !== undefined && values.startsAt === undefined && values.day !== undefined) {
    delete values.endsAt;
  }
  return { ref, values, relations, ...(rank !== undefined ? { rank } : {}), errors };
}

/**
 * `date` with `startTime`, `endTime` and `doorsTime`: an end before the start is on the next day,
 * doors after the start on the day before.
 */
function sessionTimes(
  mapping: ImportMapping,
  ctx: ConvertContext,
  time: Partial<Record<"date" | "startTime" | "endTime" | "doorsTime", unknown>>,
  values: Record<string, unknown>,
) {
  const date = time.date as LocalDate | undefined;
  if (!date) return;
  const start = time.startTime as LocalTime | undefined;
  const end = time.endTime as LocalTime | undefined;
  if (!start) {
    if (values.startsAt === undefined && values.day === undefined) values.day = formatDate(date);
    return;
  }
  const mins = (t: LocalTime) => t.h * 60 + t.mi;
  let day = date;
  if (mapping.festivalDay && ctx.dayStartsAt) {
    const [h, m] = ctx.dayStartsAt.split(":").map(Number) as [number, number];
    if (mins(start) < h * 60 + m) day = addDays(date, 1);
  }
  if (values.startsAt === undefined) {
    values.startsAt = formatInstant(zonedToUtc(day, start, ctx.timeZone));
  }
  if (end && values.endsAt === undefined) {
    const endDay = mins(end) < mins(start) ? addDays(day, 1) : day;
    values.endsAt = formatInstant(zonedToUtc(endDay, end, ctx.timeZone));
  }
  const doors = time.doorsTime as LocalTime | undefined;
  if (doors && values.doorsAt === undefined) {
    const doorsDay = mins(doors) > mins(start) ? addDays(day, -1) : day;
    values.doorsAt = formatInstant(zonedToUtc(doorsDay, doors, ctx.timeZone));
  }
}

const LINK_HOSTS: [RegExp, (typeof LINK_KINDS)[number]][] = [
  [/(instagram|facebook|twitter|x\.com|tiktok|linkedin|threads|bsky|mastodon)/i, "social"],
  [/(spotify|soundcloud|bandcamp|deezer|music\.apple|tidal|mixcloud)/i, "music"],
  [/(youtube|youtu\.be|vimeo|dailymotion|twitch)/i, "video"],
  [/(ticket|billet|shotgun|weezevent|eventbrite|dice\.fm)/i, "tickets"],
];

/** The kind of a link by its host, `website` when nothing matches. */
export function guessLinkKind(url: string): (typeof LINK_KINDS)[number] {
  for (const [re, kind] of LINK_HOSTS) if (re.test(url)) return kind;
  return "website";
}
