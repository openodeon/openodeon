/**
 * CSV reading: UTF-8 only, the dialect sniffed from the start of the file (delimiter,
 * quote character, byte order mark, line breaks), then parsed by `csv-parse` (RFC 4180 quoting,
 * quotes doubled inside quoted fields, line breaks inside quotes). The first record names the
 * columns.
 *
 * The sniffing is ours because `csv-parse` does not do it. The parsing is not: quoted fields are
 * where hand-written CSV readers go wrong.
 */
import { CsvError, parse } from "csv-parse/sync";
import { ServiceError } from "../errors.ts";
import { decodeUtf8, type CsvDialect, type Table, type TableRow } from "./table.ts";

const DELIMITERS = [",", ";", "\t", "|"] as const;
const SNIFF_RECORDS = 50;

/** Splits the first records of `text` on `delim` outside `quote`d fields and counts fields. */
function fieldCounts(text: string, delim: string, quote: string): number[] {
  const counts: number[] = [];
  let n = 0;
  let inQuote = false;
  let blank = true;
  for (let i = 0; i < text.length && counts.length < SNIFF_RECORDS; i++) {
    const c = text[i]!;
    if (c === quote) {
      inQuote = !inQuote;
      blank = false;
    } else if (!inQuote && (c === "\n" || c === "\r")) {
      if (!blank) counts.push(n);
      if (c === "\r" && text[i + 1] === "\n") i++;
      n = 0;
      blank = true;
    } else if (!inQuote && c === delim) {
      n++;
      blank = false;
    } else if (c !== " " && c !== "\t") {
      blank = false;
    }
  }
  if (!blank && counts.length < SNIFF_RECORDS) counts.push(n);
  return counts;
}

function mode(xs: number[]): { value: number; share: number } {
  const freq = new Map<number, number>();
  for (const x of xs) freq.set(x, (freq.get(x) ?? 0) + 1);
  let best = { value: 0, share: 0 };
  for (const [value, f] of freq) {
    const share = f / xs.length;
    if (share > best.share || (share === best.share && value > best.value)) best = { value, share };
  }
  return best;
}

/**
 * The delimiter that splits the first records into the same number of fields most consistently;
 * comma when nothing splits them (a one-column file).
 */
export function sniffDelimiter(text: string, quote = '"'): string {
  let best: { delim: string; share: number; fields: number } = {
    delim: ",",
    share: 0,
    fields: 0,
  };
  for (const delim of DELIMITERS) {
    const counts = fieldCounts(text, delim, quote);
    if (!counts.length) continue;
    const m = mode(counts);
    if (m.value === 0) continue;
    if (m.share > best.share || (m.share === best.share && m.value > best.fields)) {
      best = { delim, share: m.share, fields: m.value };
    }
  }
  return best.delim;
}

/** `'` when the file quotes fields with it and never with `"`; `"` otherwise. */
export function sniffQuote(text: string): string {
  const sample = text.slice(0, 64 * 1024);
  if (sample.includes('"')) return '"';
  const single = sample.match(/(^|[,;\t|])'[^'\n]*'(?=[,;\t|]|\r?\n|$)/gm)?.length ?? 0;
  return single >= 2 ? "'" : '"';
}

function lineBreakOf(text: string): CsvDialect["lineBreak"] {
  const i = text.search(/[\r\n]/);
  if (i < 0 || text[i] === "\n") return "lf";
  return text[i + 1] === "\n" ? "crlf" : "cr";
}

/** Unique, non-empty column names: blanks become `column <n>`, repeats get ` (2)`, ` (3)`. */
function columnNames(header: string[]): string[] {
  const seen = new Map<string, number>();
  return header.map((raw, i) => {
    const base = raw.trim() || `column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

/**
 * Reads a CSV file into a table. Throws 422 with a code: `invalid_encoding`, `encoding_utf16`,
 * `empty_file`, `invalid_csv` (with the `line`), `too_many_rows` (with `max`).
 */
export function readCsv(bytes: Uint8Array, opts: { maxRows: number }): Table {
  const { text, bom } = decodeUtf8(bytes);
  if (!text.trim()) throw new ServiceError("empty_file", 422);
  const quote = sniffQuote(text);
  const delimiter = sniffDelimiter(text, quote);
  let records: { record: string[]; info: { lines: number } }[];
  try {
    records = parse(text, {
      delimiter,
      quote,
      escape: quote,
      info: true,
      relax_column_count: true,
      skip_empty_lines: true,
      max_record_size: 1024 * 1024,
    }) as unknown as { record: string[]; info: { lines: number } }[];
  } catch (err) {
    if (err instanceof CsvError) {
      const line = (err as unknown as { lines?: number }).lines;
      throw new ServiceError("invalid_csv", 422, line ? { line } : {});
    }
    throw err;
  }
  const [head, ...body] = records;
  if (!head) throw new ServiceError("empty_file", 422);
  const columns = columnNames(head.record);
  const rows: TableRow[] = [];
  let prevEnd = head.info.lines;
  for (const { record, info } of body) {
    const line = prevEnd + 1;
    prevEnd = info.lines;
    if (record.every((v) => v.trim() === "")) continue;
    const cells: Record<string, string> = {};
    columns.forEach((c, i) => {
      if (record[i] !== undefined) cells[c] = record[i]!;
    });
    rows.push({ row: rows.length + 1, line, cells });
    if (rows.length > opts.maxRows) {
      throw new ServiceError("too_many_rows", 422, { max: opts.maxRows });
    }
  }
  return {
    kind: "csv",
    columns,
    rows,
    dialect: { delimiter, quote, bom, encoding: "utf-8", lineBreak: lineBreakOf(text) },
  };
}
