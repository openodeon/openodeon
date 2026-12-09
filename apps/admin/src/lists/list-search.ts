/**
 * A list's search, filters and sort as query parameters, so a filtered list has an address that
 * can be reloaded, bookmarked and sent: `?q=coffee&status=draft&sort=createdAt&dir=desc&deleted=true`,
 * plus one parameter per filter of the screen (`timing=day`, `from=2026-09-01`). A default is left out, so a list
 * nobody touched has a clean address; a value the list does not know is read as the default.
 */

/** What a list accepts: its sorts, whether its items have a status, and the screen's filters. */
export interface ListShape {
  sorts: readonly string[];
  /** The direction the list opens with: descending for dated things. */
  newestFirst?: boolean;
  hasStatus: boolean;
  filters: readonly {
    id: string;
    kind?: "select" | "segmented" | "date" | "toggle";
    options: readonly { value: string }[];
  }[];
}

export interface ListView {
  query: string;
  status: string;
  tag: string;
  sortKey: string;
  desc: boolean;
  deleted: boolean;
  /** The screen's own filters, by id. */
  extra: Record<string, string>;
}

/** A value of a list's parameters; `undefined` takes the parameter out of the address. */
export type ListSearch = Record<string, string | true | undefined>;

const STATUSES = ["draft", "published", "scheduled"];
/** The API refuses a longer `q`. */
const MAX_QUERY = 200;

/** A day `YYYY-MM-DD` that exists. */
function isDate(v: string): boolean {
  const d = new Date(`${v}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v)
  );
}

// The router parses `?q=2027` as a number and `?q=true` as a boolean.
const text = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";

/** Reads a list's view from the address's parameters, ignoring what it does not know. */
export function readListSearch(search: Record<string, unknown>, shape: ListShape): ListView {
  const status = text(search.status);
  const sort = text(search.sort);
  const dir = text(search.dir);
  const tag = text(search.tag);
  const extra: Record<string, string> = {};
  for (const flt of shape.filters) {
    const v = text(search[flt.id]);
    const known = flt.kind === "date" ? isDate(v) : flt.options.some((o) => o.value === v);
    if (v && known) extra[flt.id] = v;
  }
  return {
    query: text(search.q).slice(0, MAX_QUERY),
    status: shape.hasStatus && STATUSES.includes(status) ? status : "",
    // An id, whose tag the list checks once the event's tags are loaded.
    tag: /^[0-9a-f-]{36}$/i.test(tag) ? tag : "",
    sortKey: shape.sorts.includes(sort) ? sort : shape.sorts[0]!,
    desc: dir === "desc" ? true : dir === "asc" ? false : !!shape.newestFirst,
    deleted: search.deleted === true || search.deleted === "true" || search.deleted === 1,
    extra,
  };
}

/**
 * The parameters of a view: every parameter the list owns, `undefined` where the view has the
 * default, so that merging them into the address removes what is no longer set.
 */
export function writeListSearch(view: ListView, shape: ListShape): ListSearch {
  const out: ListSearch = {
    q: view.query.trim() || undefined,
    status: view.status || undefined,
    tag: view.tag || undefined,
    sort: view.sortKey !== shape.sorts[0] ? view.sortKey : undefined,
    dir: view.desc !== !!shape.newestFirst ? (view.desc ? "desc" : "asc") : undefined,
    deleted: view.deleted ? true : undefined,
  };
  for (const flt of shape.filters) out[flt.id] = view.extra[flt.id] || undefined;
  return out;
}

/** One string per distinct view, to compare the address with what the list shows. */
export const listSearchKey = (search: ListSearch): string => JSON.stringify(search);
