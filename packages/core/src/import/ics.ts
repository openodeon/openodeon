/**
 * ICS reading (RFC 5545), for the subset an event schedule needs: VEVENT components with
 * UID, SUMMARY, DESCRIPTION, DTSTART, DTEND (or DURATION), LOCATION, CATEGORIES and URL. Lines are
 * unfolded, parameters read (quoted or not), and TEXT values unescaped.
 *
 * Each VEVENT becomes a row whose cells are strings the mapping reads like CSV cells:
 *
 * - a UTC time or a time with a TZID becomes a UTC instant, `2027-07-09T19:00:00Z`;
 * - a floating time (no `Z`, no TZID) stays local, `2027-07-09T21:00:00`, and is read in the
 *   edition's time zone;
 * - a date (`VALUE=DATE`, all-day) stays a date, `2027-07-09`, and gives the session a `day`.
 *
 * TZIDs must be IANA names, or name a VTIMEZONE of the file with an `X-LIC-LOCATION` that is one.
 * Recurrence rules are not expanded (one session per time slot): an event with an RRULE
 * is imported once, with a warning.
 *
 * Read here rather than with ical.js or node-ical: those libraries bring recurrence expansion and
 * time zone rule evaluation, which this import does not use.
 */
import { ServiceError } from "../errors.ts";
import { decodeUtf8, type Cell, type CellProblem, type Table, type TableRow } from "./table.ts";
import { formatInstant, isTimeZone, zonedToUtc, type LocalDate, type LocalTime } from "./time.ts";

export const ICS_COLUMNS = [
  "UID",
  "SUMMARY",
  "DESCRIPTION",
  "DTSTART",
  "DTEND",
  "LOCATION",
  "CATEGORIES",
  "URL",
] as const;

interface Property {
  name: string;
  params: Record<string, string>;
  value: string;
  line: number;
}

/** Unfolds lines (a line break followed by a space or tab continues the line). */
function unfold(text: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  const lines = text.split(/\r\n|\n|\r/);
  lines.forEach((l, i) => {
    if ((l.startsWith(" ") || l.startsWith("\t")) && out.length) {
      out[out.length - 1]!.text += l.slice(1);
    } else if (l !== "") {
      out.push({ text: l, line: i + 1 });
    }
  });
  return out;
}

/** `NAME;PARAM=a;PARAM2="b:c":value`, or null when the line has no colon. */
function contentLine(text: string, line: number): Property | null {
  let i = 0;
  let inQuote = false;
  const parts: string[] = [];
  let start = 0;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === '"') inQuote = !inQuote;
    else if (!inQuote && c === ";") {
      parts.push(text.slice(start, i));
      start = i + 1;
    } else if (!inQuote && c === ":") break;
  }
  if (i >= text.length) return null;
  parts.push(text.slice(start, i));
  const [name, ...rawParams] = parts;
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    if (eq < 0) continue;
    params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"(.*)"$/, "$1");
  }
  return { name: name!.toUpperCase(), params, value: text.slice(i + 1), line };
}

/** TEXT value: `\\`, `\;`, `\,` and `\n` (or `\N`) escapes. */
export function unescapeText(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

/** Splits a TEXT list on commas that are not escaped, then unescapes each value. */
function textList(v: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < v.length; i++) {
    if (v[i] === "\\" && i + 1 < v.length) {
      cur += v[i]! + v[i + 1]!;
      i++;
    } else if (v[i] === ",") {
      out.push(cur);
      cur = "";
    } else cur += v[i];
  }
  out.push(cur);
  return out
    .map(unescapeText)
    .map((s) => s.trim())
    .filter(Boolean);
}

type IcsTime =
  | { kind: "date"; date: LocalDate }
  | { kind: "utc"; ms: number }
  | { kind: "floating"; date: LocalDate; time: LocalTime }
  | { kind: "zoned"; tzid: string; date: LocalDate; time: LocalTime };

function icsTime(p: Property): IcsTime | null {
  const v = p.value.trim();
  const d = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (d) return { kind: "date", date: { y: +d[1]!, m: +d[2]!, d: +d[3]! } };
  if (p.params.VALUE?.toUpperCase() === "DATE") return null;
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i.exec(v);
  if (!m) return null;
  const date = { y: +m[1]!, m: +m[2]!, d: +m[3]! };
  const time = { h: +m[4]!, mi: +m[5]!, s: +m[6]! };
  if (date.m < 1 || date.m > 12 || date.d < 1 || date.d > 31 || time.h > 23 || time.mi > 59) {
    return null;
  }
  if (m[7]) {
    return {
      kind: "utc",
      ms: Date.UTC(date.y, date.m - 1, date.d, time.h, time.mi, Math.min(time.s, 59)),
    };
  }
  const tzid = p.params.TZID;
  return tzid ? { kind: "zoned", tzid, date, time } : { kind: "floating", date, time };
}

/** `P1DT2H30M`, `PT90M`, `P1W`, `-PT15M` in milliseconds. */
function durationMs(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
    v.trim(),
  );
  if (!m || v.trim().endsWith("T") || /^[+-]?P$/.test(v.trim())) return null;
  const [w, d, h, mi, s] = [m[2], m[3], m[4], m[5], m[6]].map((x) => Number(x ?? 0));
  const ms = ((((w! * 7 + d!) * 24 + h!) * 60 + mi!) * 60 + s!) * 1000;
  return m[1] === "-" ? -ms : ms;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const dateText = (d: LocalDate) => `${pad(d.y, 4)}-${pad(d.m)}-${pad(d.d)}`;
const localText = (d: LocalDate, t: LocalTime) =>
  `${dateText(d)}T${pad(t.h)}:${pad(t.mi)}:${pad(t.s)}`;

/** A wall-clock time moved by `ms` (floating times have no zone to move them in). */
function shiftLocal(d: LocalDate, t: LocalTime, ms: number): { date: LocalDate; time: LocalTime } {
  const x = new Date(Date.UTC(d.y, d.m - 1, d.d, t.h, t.mi, t.s) + ms);
  return {
    date: { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() },
    time: { h: x.getUTCHours(), mi: x.getUTCMinutes(), s: x.getUTCSeconds() },
  };
}

interface VEvent {
  line: number;
  props: Property[];
}

/**
 * Reads an ICS file into a table with the columns of `ICS_COLUMNS`. Throws 422 with a code:
 * `invalid_encoding`, `encoding_utf16`, `empty_file`, `invalid_ics` (no VCALENDAR),
 * `too_many_rows` (with `max`).
 */
export function readIcs(bytes: Uint8Array, opts: { maxRows: number }): Table {
  const { text } = decodeUtf8(bytes);
  if (!text.trim()) throw new ServiceError("empty_file", 422);
  const lines = unfold(text);
  if (!/^BEGIN:VCALENDAR$/i.test(lines[0]?.text.trim() ?? "")) {
    throw new ServiceError("invalid_ics", 422);
  }
  const events: VEvent[] = [];
  /** VTIMEZONE TZID -> X-LIC-LOCATION. */
  const zones = new Map<string, string>();
  const stack: string[] = [];
  let current: VEvent | null = null;
  let zoneId: string | null = null;
  for (const l of lines) {
    const p = contentLine(l.text, l.line);
    if (!p) continue;
    if (p.name === "BEGIN") {
      const comp = p.value.trim().toUpperCase();
      stack.push(comp);
      if (comp === "VEVENT" && stack.length === 2) {
        current = { line: l.line, props: [] };
        if (events.length >= opts.maxRows) {
          throw new ServiceError("too_many_rows", 422, { max: opts.maxRows });
        }
      }
      continue;
    }
    if (p.name === "END") {
      const comp = stack.pop();
      if (comp === "VEVENT" && current && stack.length === 1) {
        events.push(current);
        current = null;
      }
      if (comp === "VTIMEZONE") zoneId = null;
      continue;
    }
    const top = stack.at(-1);
    if (top === "VEVENT" && current) current.props.push(p);
    else if (top === "VTIMEZONE") {
      if (p.name === "TZID") zoneId = p.value.trim();
      else if (p.name === "X-LIC-LOCATION" && zoneId) zones.set(zoneId, p.value.trim());
    }
  }
  // `Europe/Paris`, or a prefixed one like `/mozilla.org/20050126_1/Europe/Paris`.
  const zoneOf = (tzid: string): string | null => {
    const segs = tzid.split("/").filter(Boolean);
    for (const name of [tzid, ...[3, 2].map((n) => segs.slice(-n).join("/")), "UTC"]) {
      if (name === "UTC" && tzid.replace(/^\/+/, "") !== "UTC") continue;
      if (name.length && (name.includes("/") || name === "UTC") && isTimeZone(name)) return name;
    }
    const loc = zones.get(tzid);
    return loc && isTimeZone(loc) ? loc : null;
  };
  const rows = events.map((ev, i): TableRow => {
    const cells: Record<string, Cell> = {};
    const problems: CellProblem[] = [];
    const warnings: CellProblem[] = [];
    const first = (name: string) => ev.props.find((p) => p.name === name);
    for (const name of ["UID", "SUMMARY", "DESCRIPTION", "LOCATION"] as const) {
      const p = first(name);
      if (p) cells[name] = name === "UID" ? p.value.trim() : unescapeText(p.value);
    }
    const url = first("URL");
    if (url) cells.URL = url.value.trim();
    const categories = ev.props
      .filter((p) => p.name === "CATEGORIES")
      .flatMap((p) => textList(p.value));
    if (categories.length) cells.CATEGORIES = categories;
    if (first("RRULE") || first("RDATE"))
      warnings.push({ column: "DTSTART", code: "recurrence_ignored" });

    // Times: instants for UTC and zoned times, local text for floating ones, dates for all-day.
    const asCell = (t: IcsTime, column: string): string | null => {
      switch (t.kind) {
        case "date":
          return dateText(t.date);
        case "utc":
          return formatInstant(t.ms);
        case "floating":
          return localText(t.date, t.time);
        case "zoned": {
          const zone = zoneOf(t.tzid);
          if (!zone) {
            problems.push({ column, code: "unknown_time_zone" });
            return null;
          }
          return formatInstant(zonedToUtc(t.date, t.time, zone));
        }
      }
    };
    const startProp = first("DTSTART");
    const start = startProp ? icsTime(startProp) : null;
    if (startProp && !start) problems.push({ column: "DTSTART", code: "invalid_datetime" });
    if (start) {
      const c = asCell(start, "DTSTART");
      if (c !== null) cells.DTSTART = c;
    }
    const endProp = first("DTEND");
    const durProp = first("DURATION");
    if (endProp) {
      const end = icsTime(endProp);
      if (!end) problems.push({ column: "DTEND", code: "invalid_datetime" });
      else if (end.kind !== "date") {
        const c = asCell(end, "DTEND");
        if (c !== null) cells.DTEND = c;
      }
    } else if (durProp && start && start.kind !== "date") {
      const ms = durationMs(durProp.value);
      if (ms === null) problems.push({ column: "DTEND", code: "invalid_duration" });
      else if (start.kind === "floating") {
        const e = shiftLocal(start.date, start.time, ms);
        cells.DTEND = localText(e.date, e.time);
      } else if (typeof cells.DTSTART === "string") {
        cells.DTEND = formatInstant(Date.parse(cells.DTSTART) + ms);
      }
    }
    return {
      row: i + 1,
      line: ev.line,
      cells,
      ...(problems.length ? { problems } : {}),
      ...(warnings.length ? { warnings } : {}),
    };
  });
  return { kind: "ics", columns: [...ICS_COLUMNS], rows };
}
