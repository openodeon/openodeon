/**
 * The Rust core in Node, through one of its two bindings. Open question 5 is decided: napi on the
 * server, wasm in the browser.
 *
 * - `napi` (default): `@openodeon/core-node`, the native addon. The server image builds it for
 *   its own platform.
 * - `wasm`: `@openodeon/core-wasm`, chosen with `ODEON_CORE_BINDING=wasm`. A fallback for running
 *   from source where no `.node` can be built. The image does not ship it.
 *
 * Both take and return JSON strings for structured data.
 *
 * Why napi on the server: measured in Node 24 over 1,000 sessions, it resolved queries 2.2 to 2.9
 * times faster than the wasm build (1.0 to 1.3 ms against 2.3 to 3.8 ms) and grew memory by 75 MB
 * against 132 MB. Load time was the same, about 1.8 ms. wasm's gain, one artifact for every
 * platform, matters less in an image that builds its own addon.
 */
import { createRequire } from "node:module";

export const CORE_BINDINGS = ["napi", "wasm"] as const;
export type CoreBindingKind = (typeof CORE_BINDINGS)[number];

export interface CoreBinding {
  readonly kind: CoreBindingKind;
  localeChain(requested: string, defaultLocale: string): string[];
  pick(map: string, chain: string[]): string | null;
  flatten(items: string, fields: string[], chain: string[]): string;
  /** `value` is any JSON value; `paths` are dot-separated, `*` for every element of a list. */
  flattenPaths(value: string, paths: string[], chain: string[]): string;
  /** `layout` holds `pages` and/or `screens`; `paths` is JSON `{ "<type>": ["path", ...] }`. */
  flattenBlocks(layout: string, paths: string, chain: string[]): string;
  resolveQuery(query: string, items: string, context: string): string;
  /** `fallbacks` is JSON `{ "<type>": "<type>" | "unwrap" | null }`. Returns `{ layout, report }`. */
  compileLayout(layout: string, capabilities: string[], fallbacks: string): string;
  /**
   * `event` is JSON `{ kind, timeZone, dayStartsAt?, startsOn?, endsOn? }`, `now` an RFC 3339
   * instant.
   * Returns JSON `{ moment, windowStart?, windowEnd?, nextTransition? }`.
   */
  moment(event: string, now: string): string;
  applyFeed(state: string, response: string): string;
  /** Two JSON arrays of favorites merged last-writer-wins (openodeon-sync), sorted by `itemId`. */
  mergeFavorites(a: string, b: string): string;
  /**
   * Signs a ticket and returns its secret (Base45): `privateKey` is the edition key's base64url
   * seed, `ticket` JSON `{ kid, test?, seed, typeShortId, scope }`. napi only: the wasm binding,
   * built for browsers, has no signing, and throws.
   */
  encodeTicketSecret(privateKey: string, editionId: string, ticket: string): string;
  /**
   * A secret's signed fields as JSON, in `encodeTicketSecret`'s `ticket` shape, unverified. Throws
   * for a secret that does not parse. napi only.
   */
  parseTicketSecret(secret: string): string;
  /**
   * One check-in decision (`crates/core/src/checkin.rs`): JSON in, `{ secret, now, edition, keys,
   * list, ticket?, scans?, revoked?, types }`, and out, `{ outcome, seed?, typeShortId?,
   * firstScan?, scanCount? }`. napi only.
   */
  decideCheckIn(input: string): string;
}

type NapiOnly = "encodeTicketSecret" | "parseTicketSecret" | "decideCheckIn";

type RawBinding = Omit<CoreBinding, "kind" | "pick" | NapiOnly> & {
  pick(map: string, chain: string[]): string | null | undefined;
} & Partial<Pick<CoreBinding, NapiOnly>>;

function napiOnly<K extends NapiOnly>(raw: RawBinding, name: K): CoreBinding[K] {
  const f = raw[name];
  if (!f) {
    return (() => {
      throw new Error(`${name} is in the napi binding only`);
    }) as unknown as CoreBinding[K];
  }
  return f.bind(raw) as CoreBinding[K];
}

/** The binding named by `ODEON_CORE_BINDING` (`napi` when unset or empty). */
export function coreBindingKind(env: Record<string, string | undefined> = process.env) {
  const v = env.ODEON_CORE_BINDING || "napi";
  if (!(CORE_BINDINGS as readonly string[]).includes(v)) {
    throw new Error(`ODEON_CORE_BINDING must be one of ${CORE_BINDINGS.join(", ")}`);
  }
  return v as CoreBindingKind;
}

const loaded = new Map<CoreBindingKind, CoreBinding>();
const require = createRequire(import.meta.url);

/**
 * Loads a binding synchronously (both packages are ES modules without top-level await, which Node
 * can `require`). Cached per kind.
 */
export function loadCore(kind: CoreBindingKind = coreBindingKind()): CoreBinding {
  const hit = loaded.get(kind);
  if (hit) return hit;
  // Literal specifiers, so tools see both packages as used.
  const raw = (
    kind === "napi" ? require("@openodeon/core-node") : require("@openodeon/core-wasm")
  ) as RawBinding;
  const core: CoreBinding = {
    kind,
    localeChain: (requested, defaultLocale) => raw.localeChain(requested, defaultLocale),
    // wasm returns undefined for "no value", napi returns null.
    pick: (map, chain) => raw.pick(map, chain) ?? null,
    flatten: (items, fields, chain) => raw.flatten(items, fields, chain),
    flattenPaths: (value, paths, chain) => raw.flattenPaths(value, paths, chain),
    flattenBlocks: (layout, paths, chain) => raw.flattenBlocks(layout, paths, chain),
    resolveQuery: (query, items, context) => raw.resolveQuery(query, items, context),
    compileLayout: (layout, caps, fallbacks) => raw.compileLayout(layout, caps, fallbacks),
    moment: (event, now) => raw.moment(event, now),
    applyFeed: (state, response) => raw.applyFeed(state, response),
    mergeFavorites: (a, b) => raw.mergeFavorites(a, b),
    encodeTicketSecret: napiOnly(raw, "encodeTicketSecret"),
    parseTicketSecret: napiOnly(raw, "parseTicketSecret"),
    decideCheckIn: napiOnly(raw, "decideCheckIn"),
  };
  loaded.set(kind, core);
  return core;
}
