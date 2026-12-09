/**
 * The keys and queries of the translations screens: the units and their progress, the documents
 * site units point into, the interface strings' overrides and the glossary.
 */
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";
import { listAll } from "../content/context.tsx";

type Json = Record<string, unknown>;
type Term = Awaited<ReturnType<typeof api.glossary.get>>;

export const translationKeys = {
  /** The progress of every event. */
  progress: (orgId: string) => [orgId, "translations", "progress"] as const,
  /** An event's strings of both catalogs, in every language. */
  strings: (orgId: string, eventId: string) => [orgId, "strings", eventId] as const,
  glossary: (orgId: string) => [orgId, "glossary"] as const,
};

/** How much of an event is translated in each language. */
export const translationProgressQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [...translationKeys.progress(orgId), eventId] as const,
    queryFn: () => api.translations.getProgress({ event: eventId }),
  });

export interface UnitsView {
  eventId: string;
  locale: string;
  /** The screen's filter, part of the key; `state` is what it asks the server. */
  filter: string;
  state: string | undefined;
  entityType: string;
  entity: string;
}

/**
 * The units of a language that a view shows, fifty at a time. Saved units stay where they are
 * until the list is reloaded.
 */
export const translationUnitsQuery = (orgId: string, v: UnitsView) =>
  infiniteQueryOptions({
    queryKey: [
      orgId,
      "translations",
      "units",
      v.eventId,
      v.locale,
      v.filter,
      v.entityType,
      v.entity,
    ] as const,
    queryFn: ({ pageParam }) =>
      api.translations.listUnits({
        event: v.eventId,
        locale: v.locale,
        ...(v.state ? { state: v.state } : {}),
        ...(v.entityType ? { entityType: v.entityType } : {}),
        ...(v.entity ? { entity: v.entity } : {}),
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      } as Parameters<typeof api.translations.listUnits>[0]),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: Infinity,
  });

/** An import job of translations, asked every second until it ends. */
export const translationImportQuery = (orgId: string, jobId: string | null) =>
  queryOptions({
    queryKey: [orgId, "translations", "import", jobId] as const,
    queryFn: () => api.translations.getImport(jobId!),
    enabled: Boolean(jobId),
    refetchInterval: (q) =>
      q.state.data && (q.state.data.status === "succeeded" || q.state.data.status === "failed")
        ? false
        : 1000,
  });

const siteDocsKey = (orgId: string, kind: string, eventId: string) =>
  [orgId, "translations", "site-docs", kind, eventId] as const;

/** Every page of the event's site, up to a thousand. */
export const sitePagesDocsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: siteDocsKey(orgId, "pages", eventId),
    staleTime: 30_000,
    queryFn: async () => {
      const out: Json[] = [];
      let cursor: string | undefined;
      do {
        const p = await api.pages.list({
          event: eventId,
          limit: 100,
          ...(cursor ? { cursor } : {}),
        });
        out.push(...(p.items as unknown as Json[]));
        cursor = p.nextCursor ?? undefined;
      } while (cursor && out.length < 1000);
      return out;
    },
  });

export const formsDocsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: siteDocsKey(orgId, "forms", eventId),
    staleTime: 30_000,
    queryFn: async () =>
      (await api.forms.list({ event: eventId, limit: 100 })).items as unknown as Json[],
  });

export const siteDocQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: siteDocsKey(orgId, "site", eventId),
    staleTime: 30_000,
    queryFn: async () => (await api.site.get({ event: eventId })) as unknown as Json,
    retry: false,
  });

export const appDocQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: siteDocsKey(orgId, "app", eventId),
    staleTime: 30_000,
    queryFn: async () => (await api.app.get({ event: eventId })) as unknown as Json,
    retry: false,
  });

/** The messages of a catalog in a language, each with the event's override of it. */
export const stringMessagesQuery = (
  orgId: string,
  eventId: string,
  catalog: "site" | "app",
  locale: string,
) =>
  queryOptions({
    queryKey: [...translationKeys.strings(orgId, eventId), catalog, locale] as const,
    queryFn: () => api.stringOverrides.listMessages({ catalog, locale, event: eventId }),
  });

/** Every term of the organization's glossary. */
export const glossaryQuery = (orgId: string) =>
  queryOptions({
    queryKey: translationKeys.glossary(orgId),
    queryFn: () => listAll(api.glossary.list as never, {}) as unknown as Promise<Term[]>,
  });
