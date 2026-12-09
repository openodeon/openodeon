/** The keys and queries of the app's push notifications. */
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "../../api/client.ts";

type ListParams = Omit<
  NonNullable<Parameters<typeof api.pushNotifications.list>[0]>,
  "limit" | "cursor"
>;
type DeliveryStatus = NonNullable<
  NonNullable<Parameters<typeof api.pushNotifications.listDeliveries>[1]>["status"]
>;
type Audience = Parameters<typeof api.push.getAudience>[0]["audience"];

export const notificationKeys = {
  /** Every list of notifications: a save, a send, a copy or a delete makes them stale. */
  lists: (orgId: string) => [orgId, "push-notifications"] as const,
  one: (orgId: string, id: string) => [orgId, "push-notification", id] as const,
};

/** The notifications of an event under a search and a state, a page at a time. */
export const notificationsQuery = (orgId: string, params: ListParams) =>
  infiniteQueryOptions({
    queryKey: [...notificationKeys.lists(orgId), params] as const,
    queryFn: ({ pageParam, signal }) =>
      api.pushNotifications.list(
        { ...params, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const notificationQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: notificationKeys.one(orgId, id),
    queryFn: () => api.pushNotifications.get(id),
  });

/** The audit entry of a notification's creation, which says who or what wrote the draft. */
export const notificationOriginQuery = (orgId: string, id: string | undefined) =>
  queryOptions({
    queryKey: [orgId, "push-notification-origin", id] as const,
    queryFn: async () => {
      const page = await api.audit.list({
        entityType: "push_notification",
        entityId: id!,
        action: "push_notification.create",
        limit: 1,
      });
      return page.items[0] ?? null;
    },
    staleTime: Infinity,
  });

/** The deliveries of a notification, all of them or those of one status, a page at a time. */
export const deliveriesQuery = (orgId: string, id: string, status: DeliveryStatus | "") =>
  infiniteQueryOptions({
    queryKey: [orgId, "push-deliveries", id, status] as const,
    queryFn: ({ pageParam }) =>
      api.pushNotifications.listDeliveries(id, {
        limit: 100,
        ...(status ? { status } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

/** How many phones an audience reaches now; `audience` is its JSON, which is also its key. */
export const audienceSizeQuery = (orgId: string, eventId: string, audience: string) =>
  queryOptions({
    queryKey: [orgId, "push-audience", eventId, audience] as const,
    queryFn: ({ signal }) =>
      api.push.getAudience(
        { audience: JSON.parse(audience) as Audience },
        { event: eventId },
        { signal },
      ),
    staleTime: 15_000,
  });
