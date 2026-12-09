/** An event's hostnames, shared by the domains screen and the site's search preview. */
import { queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";

export const domainKeys = {
  list: (orgId: string, eventId: string) => [orgId, "site-domains", eventId] as const,
};

export const domainsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: domainKeys.list(orgId, eventId),
    queryFn: () => api.siteDomains.list({ event: eventId }),
  });
