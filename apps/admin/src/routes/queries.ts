/** The queries of the organization's own pages: usage, mail, jobs, the instance's screens. */
import { queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";

export const orgKeys = {
  usage: (orgId: string) => [orgId, "usage"] as const,
  mailIdentity: (orgId: string) => [orgId, "mail-identity"] as const,
  jobRuns: (orgId: string) => [orgId, "job-runs"] as const,
};

/** What the instance's operator reads and runs: the MCP endpoint and rollouts. */
export const instanceKeys = {
  mcp: (orgId: string) => [orgId, "instance", "mcp"] as const,
  buildRollouts: (orgId: string) => [orgId, "instance", "build-rollouts"] as const,
  apps: (orgId: string) => [orgId, "instance", "apps"] as const,
};

/** The organization's usage against its limits; the events page reads it under the same key. */
export const usageQuery = (orgId: string) =>
  queryOptions({
    queryKey: orgKeys.usage(orgId),
    queryFn: () => api.usage.get(),
  });

/** The sender name and reply address of the organization's mail. */
export const mailIdentityQuery = (orgId: string) =>
  queryOptions({
    queryKey: orgKeys.mailIdentity(orgId),
    queryFn: () => api.mailIdentity.get(),
  });

/** The latest job runs. */
export const jobRunsQuery = (orgId: string) =>
  queryOptions({
    queryKey: orgKeys.jobRuns(orgId),
    queryFn: () => api.jobRuns.list({ limit: 100 }),
  });

export const instanceMcpQuery = (orgId: string) =>
  queryOptions({
    queryKey: instanceKeys.mcp(orgId),
    queryFn: () => api.instance.mcp(),
  });

/** The install's apps with their rollout ring. */
export const instanceAppsQuery = (orgId: string) =>
  queryOptions({
    queryKey: instanceKeys.apps(orgId),
    queryFn: () => api.instance.listApps(),
  });

/** The build rollouts, read again every half minute for their progress. */
export const buildRolloutsQuery = (orgId: string) =>
  queryOptions({
    queryKey: instanceKeys.buildRollouts(orgId),
    queryFn: () => api.instance.listBuildRollouts(),
    refetchInterval: 30_000,
  });
