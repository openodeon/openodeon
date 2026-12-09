/**
 * What a parsed import file becomes, CSV or ICS: named columns and rows of cells. A cell is a
 * string, or a list of strings for a value the file itself holds as a list (ICS `CATEGORIES`). A
 * row can carry problems found while parsing it (an ICS time zone nobody knows), reported with the
 * row like any mapping problem.
 */
import { ServiceError } from "../errors.ts";

export type Cell = string | string[];

export interface CellProblem {
  column: string;
  code: string;
}

export interface TableRow {
  /** 1-based number of the record in the file: data rows of a CSV, VEVENTs of an ICS. */
  row: number;
  /** 1-based line of the file the record starts on. */
  line: number;
  cells: Record<string, Cell>;
  problems?: CellProblem[];
  /** Parsed but not used, e.g. an ICS `RRULE` (one session per slot). */
  warnings?: CellProblem[];
}

export interface CsvDialect {
  delimiter: string;
  quote: string;
  bom: boolean;
  encoding: "utf-8";
  lineBreak: "lf" | "crlf" | "cr";
}

export interface Table {
  kind: "csv" | "ics";
  columns: string[];
  rows: TableRow[];
  dialect?: CsvDialect;
}

/**
 * Decodes UTF-8 bytes, with or without a byte order mark. Anything else is refused with a code:
 * `encoding_utf16` for a UTF-16 byte order mark, `invalid_encoding` for bytes that are not UTF-8
 * (a spreadsheet saved as Latin-1 or Windows-1252). Legacy encodings are not guessed: a wrong
 * guess changes accented names without any error, while a code lets the admin say how to save the
 * file.
 */
export function decodeUtf8(bytes: Uint8Array): { text: string; bom: boolean } {
  if (
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  ) {
    throw new ServiceError("encoding_utf16", 422);
  }
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bom ? bytes.subarray(3) : bytes,
    );
    if (text.includes("\u0000")) throw new ServiceError("invalid_encoding", 422);
    return { text, bom };
  } catch (err) {
    if (err instanceof ServiceError) throw err;
    throw new ServiceError("invalid_encoding", 422);
  }
}

/** A cell as a list: a list cell as is, a string split on `separator` (or one value), trimmed. */
export function cellList(cell: Cell | undefined, separator?: string): string[] {
  if (cell === undefined) return [];
  const parts = Array.isArray(cell) ? cell : separator ? cell.split(separator) : [cell];
  return parts.map((p) => p.trim()).filter((p) => p !== "");
}

/** A cell as one trimmed string; a list cell joins with `, `. Empty means no value. */
export function cellText(cell: Cell | undefined): string {
  if (cell === undefined) return "";
  return (Array.isArray(cell) ? cell.join(", ") : cell).trim();
}
