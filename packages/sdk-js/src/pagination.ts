import type { RequestOptions } from "./types.ts";

/** A page of a list: `{ items, nextCursor }`, `nextCursor` null on the last page. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** A generated list method, e.g. `client.sessions.list`. */
type ListMethod = (params: never, options?: RequestOptions) => Promise<Page<unknown>>;
type ListParams<F extends ListMethod> = Omit<NonNullable<Parameters<F>[0]>, "cursor">;
type ListArgs<F extends ListMethod> = undefined extends Parameters<F>[0]
  ? [params?: ListParams<F>, options?: RequestOptions]
  : [params: ListParams<F>, options?: RequestOptions];
type PageOf<F extends ListMethod> = Awaited<ReturnType<F>>;

/**
 * Every page of a list, following `nextCursor` from the first page (or from `params.cursor`).
 *
 *   for await (const page of pages(client.sessions.list, { edition })) ...
 */
export async function* pages<F extends ListMethod>(
  list: F,
  ...[params, options]: ListArgs<F>
): AsyncGenerator<PageOf<F>, void, undefined> {
  const call = list as unknown as (p: object, o?: RequestOptions) => Promise<PageOf<F>>;
  let cursor = (params as { cursor?: string } | undefined)?.cursor;
  for (;;) {
    const page: PageOf<F> = await call({ ...params, ...(cursor ? { cursor } : {}) }, options);
    yield page;
    if (!page.nextCursor || page.nextCursor === cursor) return;
    cursor = page.nextCursor;
  }
}

/**
 * Every item of a list, page after page.
 *
 *   for await (const session of paginate(client.sessions.list, { edition })) ...
 */
export async function* paginate<F extends ListMethod>(
  list: F,
  ...args: ListArgs<F>
): AsyncGenerator<PageOf<F>["items"][number], void, undefined> {
  for await (const page of pages(list, ...args)) yield* page.items;
}
