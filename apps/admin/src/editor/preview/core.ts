/**
 * What the preview needs of the Rust core: `compileSite`'s five functions, `moment`,
 * `drawPromos`, and one collection per feed. The wasm binding gives it in the browser (`wasm.ts`), the Node entry of the
 * same binding in tests.
 */
import type { SiteCore } from "@openodeon/document";

/** A feed's items held in the core: merges feed pages, resolves queries over them. */
export interface CoreCollection {
  /** Merges a feed response (its JSON text); answers the cursor after it. */
  applyFeed(response: string): string;
  /** A `DataQuery` (JSON) at a context `{ now, timeZone, dayStartsAt }`: the items, as JSON. */
  resolve(query: string, context: string): string;
  /** The state in the feed format: `{ collections: { <name>: { cursor, items, tombstones } } }`. */
  stateJson(): string;
  readonly cursor: string | undefined;
  free(): void;
}

export interface PreviewCore extends SiteCore {
  /**
   * `event` JSON `{ kind, timeZone, dayStartsAt?, startsOn?, endsOn? }` and an instant:
   * `{ moment, ... }`.
   */
  moment(event: string, now: string): string;
  /** Which promo each slot shows (`crates/core/src/promo.rs`): JSON in and out. */
  drawPromos(items: string, slots: string, now: string, seed: number): string;
  collection(): CoreCollection;
}

/** The functions a binding module exports (the wasm glue, or `@openodeon/core-node`). */
export interface CoreModule {
  localeChain(requested: string, defaultLocale: string): string[];
  pick(map: string, chain: string[]): string | null | undefined;
  flattenPaths(value: string, paths: string[], chain: string[]): string;
  flattenBlocks(layout: string, paths: string, chain: string[]): string;
  compileLayout(layout: string, capabilities: string[], fallbacks: string): string;
  moment(event: string, now: string): string;
  drawPromos(items: string, slots: string, now: string, seed: number): string;
  Collection: new () => {
    applyFeed(response: string): string;
    resolve(query: string, context: string): string;
    stateJson(): string;
    readonly cursor: string | null | undefined;
    free(): void;
  };
}

export function previewCore(m: CoreModule): PreviewCore {
  return {
    localeChain: (requested, defaultLocale) => m.localeChain(requested, defaultLocale),
    // wasm answers undefined for "no value", napi null.
    pick: (map, chain) => m.pick(map, chain) ?? null,
    flattenPaths: (value, paths, chain) => m.flattenPaths(value, paths, chain),
    flattenBlocks: (layout, paths, chain) => m.flattenBlocks(layout, paths, chain),
    compileLayout: (layout, caps, fallbacks) => m.compileLayout(layout, caps, fallbacks),
    moment: (event, now) => m.moment(event, now),
    drawPromos: (items, slots, now, seed) => m.drawPromos(items, slots, now, seed),
    collection: () => {
      const c = new m.Collection();
      return {
        applyFeed: (r) => c.applyFeed(r),
        resolve: (q, ctx) => c.resolve(q, ctx),
        stateJson: () => c.stateJson(),
        get cursor() {
          return c.cursor ?? undefined;
        },
        free: () => c.free(),
      };
    },
  };
}
