/**
 * The keys and queries of the event's website. The shell reads the published state in the first
 * bundle, so this file imports no screen.
 */
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";

export const siteKeys = {
  /** The published state of every event's site; a `layout` event and a save refresh it. */
  status: (orgId: string) => [orgId, "site", "status"] as const,
  /** The address of the live site's activity detail page, for "view on site" links. */
  activityPage: (orgId: string, eventId: string) =>
    [orgId, "site", "activity-page", eventId] as const,
  /** The versions list of an event's site; a publish, a rollback and an unpublish refresh it. */
  versions: (orgId: string, eventId: string) => [orgId, "site", "versions", eventId] as const,
  /** Where an event's live website answers. A share-preview link writes it. */
  origin: (orgId: string, eventId: string) => [orgId, "site", "origin", eventId] as const,
  /** The outdated translations of every document a site or app screen edits; a save refreshes them. */
  outdated: (orgId: string) => [orgId, "site", "outdated"] as const,
};

/**
 * The site's published state (`site.diff` of the draft). The site's header, its publish actions,
 * the rail and the edition's dashboard read it under one key, so one request serves them all. An
 * event without a site answers `404 site_not_found`.
 */
export const siteStatusQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [...siteKeys.status(orgId), eventId] as const,
    queryFn: () => api.site.diff({ event: eventId }),
    staleTime: 10_000,
    retry: false,
  });

/** The versions of an event's site, newest first, page by page. */
export const siteVersionsQuery = (orgId: string, eventId: string) =>
  infiniteQueryOptions({
    queryKey: siteKeys.versions(orgId, eventId),
    queryFn: ({ pageParam }) =>
      api.siteVersions.list({
        event: eventId,
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

/** The diff between two versions (`from` null: everything of `to`). */
export const siteVersionDiffQuery = (
  orgId: string,
  eventId: string,
  from: number | null,
  to: number,
) =>
  queryOptions({
    queryKey: [orgId, "site", "diff", eventId, from, to] as const,
    queryFn: () => api.site.diff({ event: eventId, ...(from !== null ? { from } : {}), to }),
    staleTime: 60_000,
  });

/**
 * What a publish would write, read anew each time the publish dialog opens and never kept: the
 * dialog sends the pending edits first, and the diff must be of what the server then holds.
 */
export const sitePublishDiffQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [orgId, "site", "publish-diff", eventId] as const,
    queryFn: () => api.site.diff({ event: eventId }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

/**
 * Where the live website answers: the primary verified hostname, else the platform's. Reading the
 * hostnames needs `settings:manage` (`mayReadDomains`); other roles get null until a share-preview
 * link names the origin.
 */
export const siteOriginQuery = (orgId: string, eventId: string, mayReadDomains: boolean) =>
  queryOptions({
    queryKey: siteKeys.origin(orgId, eventId),
    queryFn: async (): Promise<string | null> => {
      if (!mayReadDomains) return null;
      const { items } = await api.siteDomains.list({ event: eventId });
      const primary = items.find((d) => d.isPrimary && d.status === "verified" && d.host);
      const platform = items.find((d) => d.kind === "platform" && d.host);
      const host = (primary ?? platform)?.host;
      return host ? `https://${host}` : null;
    },
    staleTime: Infinity,
    retry: false,
  });

/** The names of the event's forms, for the publish warnings that name one. */
export const formNamesQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [orgId, "list", "forms", eventId, "names"] as const,
    queryFn: () => api.forms.list({ event: eventId, limit: 100 }),
    staleTime: 30_000,
  });

/**
 * The paths of a document whose translation into `locale` is outdated, and the document's id.
 * `version` changes with every write of a document saved without a draft store.
 */
export const outdatedUnitsQuery = (
  orgId: string,
  eventId: string,
  doc: { entityType: "page" | "site" | "app" | "app_controls"; id?: string } | null,
  locale: string,
  version: string | null | undefined,
) =>
  queryOptions({
    queryKey: [
      ...siteKeys.outdated(orgId),
      eventId,
      doc?.entityType,
      doc?.id,
      locale,
      version,
    ] as const,
    queryFn: async () => {
      const paths = new Set<string>();
      let entityId: string | null = null;
      let cursor: string | undefined;
      // A document holds a few hundred texts at most: one page of 500 units, rarely two.
      do {
        const page = await api.translations.listUnits({
          event: eventId,
          locale,
          state: "outdated",
          entityType: doc!.entityType,
          ...(doc!.id ? { entity: doc!.id } : {}),
          limit: 500,
          ...(cursor ? { cursor } : {}),
        });
        for (const u of page.items) {
          paths.add(u.field);
          entityId = u.entityId;
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return { paths: paths as ReadonlySet<string>, entityId };
    },
    staleTime: 60_000,
    retry: false,
  });

export const domainKeys = {
  list: (orgId: string, eventId: string) => [orgId, "site-domains", eventId] as const,
};

/** An event's hostnames, shared by the domains tab and the site's search preview. */
export const domainsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: domainKeys.list(orgId, eventId),
    queryFn: () => api.siteDomains.list({ event: eventId }),
  });
