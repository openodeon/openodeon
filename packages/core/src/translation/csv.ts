/**
 * CSV as RFC 4180 says: records end with CRLF, a field holding a comma, a double quote,
 * CR or LF is quoted, and a double quote inside a quoted field is doubled. UTF-8, with an optional
 * byte order mark so spreadsheets read it as UTF-8. The reader also accepts LF line ends and a
 * leading BOM, and refuses an unterminated quote.
 */

export class CsvError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "CsvError";
    this.code = code;
  }
}

function field(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** A cell a spreadsheet would run as a formula gets a leading apostrophe. */
export const csvCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

/** Writes records as CSV text. `bom` prefixes U+FEFF. */
export function writeCsv(rows: readonly (readonly string[])[], opts: { bom?: boolean } = {}) {
  const body = rows.map((r) => r.map(field).join(",") + "\r\n").join("");
  return (opts.bom ? "\uFEFF" : "") + body;
}

/** Reads CSV text into records. An empty final line is not a record. */
export function parseCsv(input: string): string[][] {
  const s = input.startsWith("\uFEFF") ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let i = 0;
  let quoted = false;
  let fieldStart = true;
  while (i < s.length) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cur += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        const next = s[i];
        if (next !== undefined && next !== "," && next !== "\r" && next !== "\n") {
          throw new CsvError("invalid_csv");
        }
        continue;
      }
      cur += c;
      i++;
      continue;
    }
    if (c === '"' && fieldStart) {
      quoted = true;
      fieldStart = false;
      i++;
      continue;
    }
    if (c === ",") {
      row.push(cur);
      cur = "";
      fieldStart = true;
      i++;
      continue;
    }
    if (c === "\r" || c === "\n") {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
      fieldStart = true;
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    if (c === '"') throw new CsvError("invalid_csv");
    cur += c;
    fieldStart = false;
    i++;
  }
  if (quoted) throw new CsvError("invalid_csv");
  if (!fieldStart || cur !== "" || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}
