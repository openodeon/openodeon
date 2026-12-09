/**
 * The redirect rules of the site document, checked with the renderer's own helpers so
 * the form refuses what the site would not follow: what an organizer types made a rule, a pasted
 * list read line by line, and what answers a path.
 */
import {
  matchRedirect,
  normalizeRedirectFrom,
  normalizeRedirectTo,
  redirectProblems,
  type Redirect,
  type RedirectProblem,
} from "@openodeon/renderer-web";
import { REDIRECTS_MAX, Site } from "@openodeon/schema";

export type { Redirect, RedirectProblem };

const listSchema = Site.schema.shape.redirects;

/** A rule as typed: the old path made a site path, the destination a path or an https address. */
export const normalizeRule = (from: string, to: string): Redirect => ({
  // Twice: a full address keeps its path first (`https://old.example/blog*` is `/blog*`), then
  // `/blog*` becomes `/blog/*`.
  from: normalizeRedirectFrom(normalizeRedirectFrom(from)),
  to: normalizeRedirectTo(to),
});

/** The problems of the rules at `indexes` once they are in `list`. */
export function problemsOf(list: readonly Redirect[], indexes: readonly number[]) {
  const wanted = new Set(indexes);
  return redirectProblems(list).filter((p) => wanted.has(p.index));
}

/** Whether a list may go to the draft: the schema accepts it. */
export const acceptedList = (list: readonly Redirect[]) => listSchema.safeParse(list).success;

export interface PastedLine {
  /** 1-based line number in the pasted text. */
  line: number;
  rule: Redirect | null;
  text: string;
}

/**
 * Lines of `from to`: separated by spaces, a tab, a comma, `->` or `→`, as a spreadsheet column
 * pair or an old server's redirect list gives them. Empty lines and `#` comments are skipped; a
 * line without two parts has no rule.
 */
export function parsePasted(text: string): PastedLine[] {
  const out: PastedLine[] = [];
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line
      .replace(/\s*(->|→|=>)\s*/g, " ")
      .split(/[\s,;]+/)
      .filter(Boolean);
    // `Redirect 301 /old /new` (Apache) and `rewrite /old /new permanent` keep their two paths.
    const paths = parts.filter((p) => !/^(redirect|rewrite|301|302|permanent)$/i.test(p));
    out.push({
      line: i + 1,
      text: line,
      rule: paths.length === 2 ? normalizeRule(paths[0]!, paths[1]!) : null,
    });
  }
  return out;
}

/**
 * The rules of `pasted` that can join `list`: each with a rule, no problem of its own once added,
 * within the limit. The others come back with why.
 */
export function mergePasted(
  list: readonly Redirect[],
  pasted: readonly PastedLine[],
): {
  next: Redirect[];
  added: number;
  skipped: {
    line: number;
    text: string;
    problem: RedirectProblem["code"] | "unreadable" | "limit";
  }[];
} {
  const skipped: ReturnType<typeof mergePasted>["skipped"] = [];
  let candidates = pasted.filter((p) => {
    if (!p.rule) skipped.push({ line: p.line, text: p.text, problem: "unreadable" });
    return !!p.rule;
  });
  // Two passes: dropping a rule with a problem (a duplicate, a loop) can clear another's.
  for (let pass = 0; pass < 2; pass++) {
    const all = [...list, ...candidates.map((c) => c.rule!)];
    const bad = new Map<number, RedirectProblem["code"]>();
    for (const p of redirectProblems(all))
      if (p.index >= list.length && !bad.has(p.index)) bad.set(p.index, p.code);
    if (!bad.size) break;
    candidates = candidates.filter((c, i) => {
      const code = bad.get(list.length + i);
      if (code) skipped.push({ line: c.line, text: c.text, problem: code });
      return !code;
    });
  }
  const room = Math.max(0, REDIRECTS_MAX - list.length);
  for (const c of candidates.slice(room))
    skipped.push({ line: c.line, text: c.text, problem: "limit" });
  const added = candidates.slice(0, room).map((c) => c.rule!);
  const next = [...list, ...added];
  // A rule the renderer accepts but the schema does not (a path over 2,048 characters) waits.
  if (!acceptedList(next)) return { next: [...list], added: 0, skipped };
  return { next, added: added.length, skipped: skipped.sort((a, b) => a.line - b.line) };
}

/** What answers a request path: a page of the draft, a rule, or nothing (the 404 page). */
export type PathAnswer =
  | { kind: "page"; pageId: string; path: string }
  | { kind: "redirect"; rule: Redirect; to: string; path: string }
  | { kind: "none"; path: string }
  | { kind: "home"; path: string };

/**
 * A site path tested as the site would: an enabled locale's prefix is set aside, a page whose slug
 * matches in any locale wins, then the rules.
 */
export function answerFor(
  input: string,
  rules: readonly Redirect[],
  pages: readonly { id: string; slug?: unknown }[],
  locales: readonly string[],
): PathAnswer {
  let path = normalizeRedirectFrom(input).split(/[?#]/)[0] ?? "/";
  if (!path.startsWith("/")) path = `/${path}`;
  const segments = path.split("/").filter(Boolean);
  const first = segments[0]?.toLowerCase();
  const rest =
    first && locales.some((l) => l.toLowerCase() === first) ? segments.slice(1) : segments;
  if (rest.length === 0) return { kind: "home", path };
  const slug = rest.length === 1 ? decodeURIComponentSafe(rest[0]!).toLowerCase() : null;
  if (slug) {
    const page = pages.find((p) =>
      Object.values((p.slug ?? {}) as Record<string, unknown>).some(
        (s) => typeof s === "string" && s.toLowerCase() === slug,
      ),
    );
    if (page) return { kind: "page", pageId: page.id, path };
  }
  const hit = matchRedirect(rules, `/${rest.join("/")}`);
  return hit
    ? { kind: "redirect", rule: findRule(rules, hit), to: hit.to, path }
    : { kind: "none", path };
}

/** The stored rule a match came from (a prefix match fills in its `*`). */
function findRule(rules: readonly Redirect[], hit: Redirect): Redirect {
  return rules.find((r) => r.from === hit.from) ?? hit;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
