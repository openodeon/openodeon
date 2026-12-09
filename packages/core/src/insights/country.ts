/**
 * The country of a website visitor's address, from a local database held in memory. Nothing
 * is asked of a third party when a hit is counted, and the address is dropped once its country
 * is known.
 *
 * The database is the `user-country` CSV of ip-location-db (PDDL 1.0, no attribution), one
 * inclusive range per line, IPv4 and IPv6 in one file:
 *
 *   1.0.0.0,1.0.0.255,AU
 *   2001:200::,2001:200:ffff:ffff:ffff:ffff:ffff:ffff,JP
 *
 * `scripts/fetch-country-db.sh` downloads it and `ODEON_COUNTRY_DB` names it. It is read on the
 * first lookup, not at start: about 26 MB of text becomes about 13 MB of typed arrays. An address
 * in no range (private, reserved, unannounced) is `STAT_COUNTRY_UNKNOWN`.
 */
import { readFile } from "node:fs/promises";
import { STAT_COUNTRY_UNKNOWN } from "@openodeon/schema";

/** The ranges of one address family, sorted by start, with a country index each. */
interface Ranges {
  /** One word per IPv4 range, four per IPv6 range (most significant first). */
  starts: Uint32Array;
  ends: Uint32Array;
  codes: Uint16Array;
  words: 1 | 4;
}

export interface CountryTable {
  v4: Ranges;
  v6: Ranges;
  names: string[];
}

export interface CountryLookup {
  /**
   * The ISO 3166-1 alpha-2 code of an address, `STAT_COUNTRY_UNKNOWN` when no range holds it, or
   * null when the database cannot be read (the failure is reported once through `onError`).
   */
  country(address: string | null): Promise<string | null>;
}

const CODE = /^[A-Z]{2}$/;

/** An IPv4 address as a number, or null. */
function v4(s: string): number | null {
  const parts = s.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const b = Number(p);
    if (b > 255) return null;
    n = n * 256 + b;
  }
  return n;
}

/** An IPv6 address as four 32-bit words into `out` at `at`; false when it is not one. */
function v6(s: string, out: Uint32Array, at: number): boolean {
  const halves = s.split("::");
  if (halves.length > 2) return false;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  // An embedded IPv4 address takes the last two groups.
  const last = (tail.length ? tail : head).at(-1);
  const groups: number[] = [];
  const push = (g: string) => {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return false;
    groups.push(parseInt(g, 16));
    return true;
  };
  let embedded: number | null = null;
  if (last?.includes(".")) {
    embedded = v4(last);
    if (embedded === null) return false;
    (tail.length ? tail : head).pop();
  }
  const fixed = head.length + tail.length + (embedded === null ? 0 : 2);
  if (halves.length === 1 ? fixed !== 8 : fixed > 7) return false;
  for (const g of head) if (!push(g)) return false;
  for (let i = fixed; i < 8; i++) groups.push(0);
  for (const g of tail) if (!push(g)) return false;
  if (embedded !== null) groups.push(Math.floor(embedded / 65536), embedded % 65536);
  for (let w = 0; w < 4; w++) out[at + w] = groups[2 * w]! * 65536 + groups[2 * w + 1]!;
  return true;
}

/** -1, 0 or 1: the words of `a` at `i` against those of `b` at `j`. */
function compare(a: Uint32Array, i: number, b: Uint32Array, j: number, words: number): number {
  for (let w = 0; w < words; w++) {
    const x = a[i + w]!;
    const y = b[j + w]!;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Parses the CSV. Lines that are not a range of one family with a two-letter code are skipped. */
export function parseCountryCsv(text: string): CountryTable {
  const names: string[] = [];
  const index = new Map<string, number>();
  const rows = { v4: [] as number[], v6: [] as number[] };
  const codes = { v4: [] as number[], v6: [] as number[] };
  const word = new Uint32Array(8);
  let at = 0;
  while (at < text.length) {
    let end = text.indexOf("\n", at);
    if (end === -1) end = text.length;
    const line = text.slice(at, end).trim();
    at = end + 1;
    const [a, b, c] = line.split(",");
    if (!a || !b || !c || !CODE.test(c)) continue;
    let family: "v4" | "v6";
    if (a.includes(":")) {
      if (!v6(a, word, 0) || !v6(b, word, 4)) continue;
      family = "v6";
      rows.v6.push(...word);
    } else {
      const x = v4(a);
      const y = v4(b);
      if (x === null || y === null) continue;
      family = "v4";
      rows.v4.push(x, y);
    }
    let code = index.get(c);
    if (code === undefined) {
      code = names.length;
      names.push(c);
      index.set(c, code);
    }
    codes[family].push(code);
  }
  const ranges = (family: "v4" | "v6", words: 1 | 4): Ranges => {
    const n = codes[family].length;
    const src = rows[family];
    const order = Array.from({ length: n }, (_, i) => i);
    const all = Uint32Array.from(src);
    order.sort((i, j) => compare(all, i * 2 * words, all, j * 2 * words, words));
    const starts = new Uint32Array(n * words);
    const ends = new Uint32Array(n * words);
    const out = new Uint16Array(n);
    order.forEach((from, to) => {
      for (let w = 0; w < words; w++) {
        starts[to * words + w] = all[from * 2 * words + w]!;
        ends[to * words + w] = all[from * 2 * words + words + w]!;
      }
      out[to] = codes[family][from]!;
    });
    return { starts, ends, codes: out, words };
  };
  return { v4: ranges("v4", 1), v6: ranges("v6", 4), names };
}

function find(r: Ranges, key: Uint32Array, names: string[]): string {
  const n = r.codes.length;
  // The last range that starts at or before the address.
  let lo = 0;
  let hi = n - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (compare(r.starts, mid * r.words, key, 0, r.words) <= 0) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found === -1 || compare(key, 0, r.ends, found * r.words, r.words) > 0) {
    return STAT_COUNTRY_UNKNOWN;
  }
  return names[r.codes[found]!]!;
}

/** The country of an address in a table: a code, or `STAT_COUNTRY_UNKNOWN`. */
export function countryIn(table: CountryTable, address: string | null): string {
  if (!address) return STAT_COUNTRY_UNKNOWN;
  const plain = address
    .trim()
    .replace(/^\[|\]$/g, "")
    .replace(/%.*$/, "");
  const key = new Uint32Array(4);
  if (!plain.includes(":")) {
    const n = v4(plain);
    if (n === null) return STAT_COUNTRY_UNKNOWN;
    key[0] = n;
    return find(table.v4, key, table.names);
  }
  if (!v6(plain, key, 0)) return STAT_COUNTRY_UNKNOWN;
  // An IPv4 address mapped into IPv6 (`::ffff:203.0.113.7`) is looked up as IPv4.
  if (key[0] === 0 && key[1] === 0 && key[2] === 0xffff) {
    key[0] = key[3]!;
    return find(table.v4, key, table.names);
  }
  return find(table.v6, key, table.names);
}

/**
 * A lookup over the CSV at `file`, read on the first call. A file that cannot be read or holds no
 * range is reported once and gives null from then on, so no visitor counts under a wrong country.
 */
export function createCountryLookup(
  file: string,
  onError: (error: unknown) => void = () => undefined,
): CountryLookup {
  let table: Promise<CountryTable | null> | null = null;
  const load = async () => {
    try {
      const t = parseCountryCsv(await readFile(file, "utf8"));
      if (t.v4.codes.length + t.v6.codes.length === 0) throw new Error(`no range in ${file}`);
      return t;
    } catch (err) {
      onError(err);
      return null;
    }
  };
  return {
    async country(address) {
      table ??= load();
      const t = await table;
      return t ? countryIn(t, address) : null;
    },
  };
}
