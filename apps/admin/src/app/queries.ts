/**
 * The keys and queries of the event's app: its published state, identity and credentials. The
 * shell reads some of them in the first bundle, so this file imports no screen.
 */
import type { AppControlsResource } from "@openodeon/sdk";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";
import { identityApi } from "./settings/identity-api.ts";

export const appKeys = {
  /** The published state of every event's app; a `layout` event and a save refresh it. */
  status: (orgId: string) => [orgId, "app", "status"] as const,
  /** Whether the app's document is stored, for every event. */
  started: (orgId: string) => [orgId, "app", "started"] as const,
  identity: (orgId: string, eventId: string) => [orgId, "app-identity", eventId] as const,
  storeCredentials: (orgId: string, eventId: string) =>
    [orgId, "app-store-credentials", eventId] as const,
  pushCredentials: (orgId: string, eventId: string) =>
    [orgId, "push-credentials", eventId] as const,
  versions: (orgId: string, eventId: string) => [orgId, "app", "versions", eventId] as const,
  controls: (orgId: string, eventId: string) => [orgId, "app", "controls", eventId] as const,
};

/**
 * The app's published state (`app.diff` of the draft). The app's header, the rail and the
 * edition's dashboard read it under one key, so one request serves them all.
 */
export const appStatusQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [...appKeys.status(orgId), eventId] as const,
    queryFn: () => api.app.diff({ event: eventId }),
    staleTime: 10_000,
    retry: false,
  });

/** Whether the app's document is stored. Only turning the app on changes the answer. */
export const appStartedQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [...appKeys.started(orgId), eventId] as const,
    queryFn: async () => (await api.app.get({ event: eventId })).id !== null,
    staleTime: Infinity,
    retry: false,
  });

export const appIdentityQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: appKeys.identity(orgId, eventId),
    queryFn: () => identityApi.get(eventId),
  });

export const storeCredentialsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: appKeys.storeCredentials(orgId, eventId),
    queryFn: () => identityApi.credentials(eventId),
  });

export const pushCredentialsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: appKeys.pushCredentials(orgId, eventId),
    queryFn: () => api.pushCredentials.get({ event: eventId }),
  });

/** The app's published versions, newest first, a page at a time. */
export const appVersionsQuery = (orgId: string, eventId: string) =>
  infiniteQueryOptions({
    queryKey: appKeys.versions(orgId, eventId),
    queryFn: ({ pageParam }) =>
      api.appVersions.list({
        event: eventId,
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

/** What changed between two published versions. */
export const appVersionDiffQuery = (orgId: string, eventId: string, from: number, to: number) =>
  queryOptions({
    queryKey: [orgId, "app", "diff", eventId, from, to] as const,
    queryFn: () => api.app.diff({ event: eventId, from, to }),
    staleTime: 60_000,
  });

/**
 * What a publish would write, read each time the publish dialog opens: never served from the
 * cache, and under a key of its own so the header's state does not answer for it.
 */
export const appPublishDiffQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [orgId, "app", "publish-diff", eventId] as const,
    queryFn: () => api.app.diff({ event: eventId }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

/** The app's operations controls (the supported builds, the notice). */
export const appControlsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: appKeys.controls(orgId, eventId),
    queryFn: (): Promise<AppControlsResource> => api.appControls.get({ event: eventId }),
    staleTime: 10_000,
  });

/** The screens of the app's live version, with their titles; null when nothing is live. */
export const appLiveScreensQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [orgId, "app-live-screens", eventId] as const,
    queryFn: async () => {
      const app = await api.app.get({ event: eventId });
      if (!app.liveVersion) return null;
      const v = await api.appVersions.get(String(app.liveVersion), { event: eventId });
      const doc = (
        v.body as { app?: { screens?: { id: string; title: Record<string, string> }[] } }
      ).app;
      return doc?.screens ?? [];
    },
    staleTime: 60_000,
  });
