/** What the block editor's pickers read: the event's forms, pages and articles, a query's count. */
import { queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";

/** The event's forms, for a form block. */
export const editorFormsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [orgId, "site", "editor-forms", eventId] as const,
    queryFn: () => api.forms.list({ event: eventId, limit: 500 } as never),
    staleTime: 30_000,
  });

/** The event's pages in order, for a link to one. */
export const linkPagesQuery = (orgId: string, eventId: string | undefined) =>
  queryOptions({
    queryKey: [orgId, "site", "link-pages", eventId] as const,
    queryFn: () => api.pages.list({ event: eventId!, limit: 500, sort: "position" } as never),
    staleTime: 30_000,
  });

/** The event's articles matching `q`, for a link to one. A newer search aborts the previous one. */
export const linkArticlesQuery = (orgId: string, eventId: string | undefined, q: string) =>
  queryOptions({
    queryKey: [orgId, "site", "link-articles", eventId, q] as const,
    queryFn: ({ signal }) =>
      api.articles.list(
        { event: eventId!, limit: 50, ...(q ? { q } : {}) } as never,
        { signal } as never,
      ),
    staleTime: 30_000,
  });

/**
 * How many items a block's query gives now. `query` is the query as JSON and `count` asks the
 * preview's engine, which is not part of the key: one engine serves a screen.
 */
export const queryCountQuery = (
  orgId: string,
  locale: string,
  query: string,
  count: () => Promise<number>,
) =>
  queryOptions({
    queryKey: [orgId, "site", "query-count", locale, query] as const,
    queryFn: count,
    retry: false,
  });
