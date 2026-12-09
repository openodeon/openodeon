import type { RequestOptions } from "./types.ts";

/** A feed response (CONTRACT.md): upserts and tombstones after a cursor. */
export interface FeedPage {
  proto: number;
  collection: string;
  cursor: string;
  /** The feed holds records after this page. */
  more: boolean;
  upserts: unknown[];
  tombstones: { id: string; deletedAt: string }[];
}

/**
 * Where a client is in a feed. Keep it between syncs. `etag` is set only when it belongs to a read
 * at `cursor`, so the next sync can be answered with 304.
 */
export interface FeedState {
  cursor?: string;
  etag?: string;
}

/** A generated feed method, e.g. `client.feeds.sessions`, or a function binding a path parameter. */
type FeedMethod = (
  params: never,
  options?: RequestOptions,
) => Promise<FeedPage | undefined> | Promise<FeedPage>;
type FeedParams<F extends FeedMethod> = Omit<NonNullable<Parameters<F>[0]>, "since">;
type PageOf<F extends FeedMethod> = Exclude<Awaited<ReturnType<F>>, undefined>;

export interface FeedSync<P> extends AsyncIterable<P> {
  /** The state to keep for the next sync. Final once iteration has ended. */
  readonly state: FeedState;
  /** True when the server answered 304: nothing changed since `state`. */
  readonly notModified: boolean;
}

/**
 * Reads a feed from `state` (or from the start) until a page does not say `more`,
 * yielding each page to merge by `updatedAt`. When `state` carries an `etag`, the first read sends
 * `If-None-Match` and a 304 yields nothing.
 *
 *   const sync = syncFeed(client.feeds.sessions, { edition, locale: "fr" }, saved);
 *   for await (const page of sync) apply(page);
 *   saved = sync.state;
 *
 * For a feed with a path parameter, bind it:
 * `syncFeed((p, o) => client.feeds.collection("exhibitors", p, o), { edition }, saved)`.
 */
export function syncFeed<F extends FeedMethod>(
  read: F,
  params: FeedParams<F>,
  state?: FeedState,
  options?: RequestOptions,
): FeedSync<PageOf<F>>;
export function syncFeed<P extends object, R extends FeedPage>(
  read: (
    params: P & { since?: string; limit?: number },
    options?: RequestOptions,
  ) => Promise<R | undefined>,
  params: P,
  state?: FeedState,
  options?: RequestOptions,
): FeedSync<R>;
export function syncFeed<F extends FeedMethod>(
  read: F,
  params: FeedParams<F>,
  state: FeedState = {},
  options: RequestOptions = {},
): FeedSync<PageOf<F>> {
  const call = read as unknown as (p: object, o?: RequestOptions) => Promise<FeedPage | undefined>;
  let current: FeedState = { ...state };
  let notModified = false;

  async function* run(): AsyncGenerator<PageOf<F>, void, undefined> {
    let since = current.cursor;
    let ifNoneMatch = current.etag;
    for (;;) {
      let etag: string | undefined;
      const page = await call(
        { ...params, ...(since ? { since } : {}) },
        {
          ...options,
          ...(ifNoneMatch ? { ifNoneMatch } : {}),
          onResponse: (r) => {
            etag = r.headers.get("etag") ?? undefined;
            options.onResponse?.(r);
          },
        },
      );
      if (page === undefined) {
        notModified = true;
        return;
      }
      yield page as PageOf<F>;
      const unchanged = page.cursor === since;
      current = unchanged && etag ? { cursor: page.cursor, etag } : { cursor: page.cursor };
      if (!page.more || unchanged) return;
      since = page.cursor;
      ifNoneMatch = undefined;
    }
  }

  return {
    get state() {
      return current;
    },
    get notModified() {
      return notModified;
    },
    [Symbol.asyncIterator]: run,
  };
}
