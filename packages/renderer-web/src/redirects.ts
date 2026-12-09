/**
 * Organizer redirects: old addresses of a migrated website that cannot keep their path. Content
 * always wins: the renderer consults the list only for a path that would otherwise be a 404, and
 * answers `301`.
 *
 * A rule is exact (`/infos`) or a prefix (`/blog/*`: `/blog` and everything under it). A prefix
 * rule's destination may hold one `*`, replaced by the rest of the path. Exact rules win, then
 * the longest prefix. Rules are written without a locale prefix and apply in every locale.
 */
export interface Redirect {
  from: string;
  to: string;
}

const PREFIX_SUFFIX = "/*";

const isHostPath = (path: string) => path === "/_" || path.startsWith("/_/");
const stripTrailingSlashes = (path: string) => path.replace(/\/+$/, "");
// oxlint-disable-next-line no-control-regex
const hasWhitespaceOrControl = (value: string) => /[\s\u0000-\u001f\u007f]/.test(value);

/** The path a prefix rule covers (`/blog` for `/blog/*`), or null for an exact rule. */
export function redirectPrefix(from: string): string | null {
  return from.endsWith(PREFIX_SUFFIX) ? from.slice(0, -PREFIX_SUFFIX.length) : null;
}

/**
 * What two paths are compared by: trailing slashes stripped, percent-escapes decoded (a request
 * says `/f%C3%A9der` where the organizer typed `/féder`), lowercased. A malformed escape is
 * compared as typed.
 */
function redirectKey(pathname: string): string {
  let decoded = pathname;
  try {
    decoded = decodeURI(pathname);
  } catch {
    // Compared as typed.
  }
  return stripTrailingSlashes(decoded).toLowerCase();
}

/**
 * What an organizer types or pastes as the old path, made a site path: a full URL of the old
 * website keeps only its path, a missing leading `/` is added, and `/blog*` is `/blog/*`.
 */
export function normalizeRedirectFrom(input: string): string {
  const value = input.trim();
  if (value === "") return value;
  if (/^(https?:)?\/\//i.test(value) || /^www\./i.test(value)) {
    const absolute = /^www\./i.test(value) ? `https://${value}` : value;
    try {
      const url = new URL(absolute, "https://site.invalid");
      return url.pathname + url.search + url.hash;
    } catch {
      return value;
    }
  }
  const path = value.startsWith("/") ? value : `/${value}`;
  return /[^/]\*$/.test(path) ? `${path.slice(0, -1)}/*` : path;
}

/** A first segment that names a host (`tickets.example.com`), not a page file (`index.html`). */
const HOST_LIKE = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(?!(html?|php|aspx?|jsp)$)[a-z]{2,}$/i;

/**
 * The destination made a site path or an `https://` URL: `http://` is upgraded, a bare domain
 * gets `https://`, anything else is a path on this site and gets its leading `/`.
 */
export function normalizeRedirectTo(input: string): string {
  const value = input.trim();
  if (value === "" || value.startsWith("/") || /^https:\/\//i.test(value)) return value;
  if (/^http:\/\//i.test(value)) return `https://${value.slice(7)}`;
  if (HOST_LIKE.test(value.split(/[/?#]/)[0] ?? "")) return `https://${value}`;
  return `/${value}`;
}

export type RedirectProblemCode =
  | "from_invalid"
  | "from_home"
  | "from_reserved"
  | "from_star"
  | "from_duplicate"
  | "to_invalid"
  | "to_star"
  | "to_self"
  | "to_chain"
  | "to_loop";

export interface RedirectProblem {
  index: number;
  field: "from" | "to";
  code: RedirectProblemCode;
}

function fromProblem(from: string): RedirectProblemCode | null {
  if (!/^\/(?![\\/])/.test(from) || hasWhitespaceOrControl(from) || /[?#]/.test(from)) {
    return stripTrailingSlashes(from) === "" && from.startsWith("/") ? "from_home" : "from_invalid";
  }
  if (from.slice(0, from.endsWith(PREFIX_SUFFIX) ? -1 : undefined).includes("*"))
    return "from_star";
  const prefix = redirectPrefix(from);
  const path = stripTrailingSlashes(prefix ?? from);
  if (path === "") return "from_home";
  return isHostPath(path) ? "from_reserved" : null;
}

function toProblem(rule: Redirect): RedirectProblemCode | null {
  const { to } = rule;
  if (!/^(https:\/\/|\/(?![\\/]))/i.test(to) || hasWhitespaceOrControl(to)) return "to_invalid";
  const stars = to.split("*").length - 1;
  if (stars > 1 || (stars === 1 && redirectPrefix(rule.from) === null)) return "to_star";
  return null;
}

/** The site path a destination lands on, compared like an old path; null for another website. */
const targetKey = (to: string) =>
  to.startsWith("/") ? redirectKey(to.split(/[?#]/)[0] ?? "") : null;

/** True when `key` is `prefix` or a path under it ("" covers every path). */
const under = (key: string, prefix: string) =>
  prefix === "" || key === prefix || key.startsWith(`${prefix}/`);

/**
 * The rules each rule can hand a visitor on to, by index. A destination with `*` lands anywhere
 * under the part before it; it counts as landing in a prefix rule only when all of that part lies
 * under the prefix, so a rule that shortens paths (`/es/*` to `/*`) is not taken for a loop.
 */
function followers(list: readonly Redirect[]): number[][] {
  const exact = new Map<string, number>();
  const prefixes: { key: string; i: number }[] = [];
  for (const [i, r] of list.entries()) {
    const prefix = redirectPrefix(r.from);
    if (prefix === null) exact.set(redirectKey(r.from), i);
    else prefixes.push({ key: redirectKey(prefix), i });
  }
  return list.map((r) => {
    const star = r.to.indexOf("*");
    const key = targetKey(star === -1 ? r.to : r.to.slice(0, star));
    if (key === null) return [];
    if (star === -1) {
      return [
        ...(exact.has(key) ? [exact.get(key) as number] : []),
        ...prefixes.filter((p) => under(key, p.key)).map((p) => p.i),
      ];
    }
    return [
      ...[...exact].filter(([k]) => under(k, key)).map(([, i]) => i),
      ...prefixes.filter((p) => under(key, p.key)).map((p) => p.i),
    ];
  });
}

/** Indexes of the rules on a cycle of `next` (one rule leading back to itself included). */
function onCycles(next: number[][]): Set<number> {
  const state = Array.from<0 | 1 | 2>({ length: next.length }).fill(0);
  const looped = new Set<number>();
  const stack: number[] = [];
  const visit = (i: number) => {
    state[i] = 1;
    stack.push(i);
    for (const j of next[i] ?? []) {
      if (state[j] === 1) for (const k of stack.slice(stack.indexOf(j))) looped.add(k);
      else if (state[j] === 0) visit(j);
    }
    stack.pop();
    state[i] = 2;
  };
  for (let i = 0; i < next.length; i++) if (state[i] === 0) visit(i);
  return looped;
}

/**
 * What is wrong with a list of rules, for a write or the editor to report. Beyond each rule's
 * shape: no two rules share an old path, an exact rule never points at another exact rule, and no
 * rules send a visitor round in a loop. Empty when the list is fine.
 */
export function redirectProblems(list: readonly Redirect[]): RedirectProblem[] {
  const problems: RedirectProblem[] = [];
  const valid = new Set<number>();
  for (const [index, rule] of list.entries()) {
    const from = fromProblem(rule.from);
    const to = toProblem(rule);
    if (from) problems.push({ index, field: "from", code: from });
    if (to) problems.push({ index, field: "to", code: to });
    if (!from && !to) valid.add(index);
  }
  const seen = new Set<string>();
  for (const [index, rule] of list.entries()) {
    const key = redirectKey(rule.from);
    if (seen.has(key) && valid.has(index)) {
      problems.push({ index, field: "from", code: "from_duplicate" });
    }
    seen.add(key);
  }
  const flagged = new Set<number>();
  for (const [index, rule] of list.entries()) {
    if (!valid.has(index) || redirectPrefix(rule.from) !== null || rule.to.includes("*")) continue;
    const target = targetKey(rule.to);
    if (target === null) continue;
    if (target === redirectKey(rule.from)) {
      problems.push({ index, field: "to", code: "to_self" });
      flagged.add(index);
    } else if (seen.has(target)) {
      problems.push({ index, field: "to", code: "to_chain" });
      flagged.add(index);
    }
  }
  for (const index of onCycles(followers(list))) {
    if (valid.has(index) && !flagged.has(index))
      problems.push({ index, field: "to", code: "to_loop" });
  }
  return problems.sort((a, b) => a.index - b.index);
}

interface RedirectIndex {
  exact: Map<string, Redirect>;
  /** Longest first. */
  prefixes: { key: string; redirect: Redirect }[];
}

const indexes = new WeakMap<readonly Redirect[], RedirectIndex>();

/** The lookup of a list, built once per list (a snapshot's lives as long as the snapshot). */
function redirectIndex(redirects: readonly Redirect[]): RedirectIndex {
  let index = indexes.get(redirects);
  if (!index) {
    index = { exact: new Map(), prefixes: [] };
    for (const r of redirects) {
      const prefix = redirectPrefix(r.from);
      if (prefix === null) {
        const key = redirectKey(r.from);
        if (!index.exact.has(key)) index.exact.set(key, r);
      } else index.prefixes.push({ key: redirectKey(prefix), redirect: r });
    }
    index.prefixes.sort((a, b) => b.key.length - a.key.length);
    indexes.set(redirects, index);
  }
  return index;
}

/**
 * The redirect for a request path, or null, with a prefix rule's `*` filled in. `pathname` is the
 * site path without query, locale prefix or preview base. It is compared the way `from` is, so
 * `/Old-Page/` finds `/old-page`. The home page and paths under `/_/` never match.
 */
export function matchRedirect(redirects: readonly Redirect[], pathname: string): Redirect | null {
  const key = redirectKey(pathname);
  if (key === "" || isHostPath(key)) return null;
  const index = redirectIndex(redirects);
  const exact = index.exact.get(key);
  if (exact) return exact;
  const hit = index.prefixes.find((p) => under(key, p.key));
  if (!hit) return null;
  if (!hit.redirect.to.includes("*")) return hit.redirect;
  // The rest as requested (decoded, case kept): `/Feder` stays `/Feder`.
  let decoded = pathname;
  try {
    decoded = decodeURI(pathname);
  } catch {
    // Kept as typed.
  }
  const rest = stripTrailingSlashes(decoded).slice(hit.key.length).replace(/^\//, "");
  return { ...hit.redirect, to: hit.redirect.to.replace("*", rest) };
}
