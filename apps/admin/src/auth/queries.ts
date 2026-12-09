/**
 * What is read of the session and its organizations. These keys start with `auth` and not with an
 * organization's id: they outlive a change of organization, which drops every other query
 * (`routes/router.tsx`).
 */
import { queryOptions } from "@tanstack/react-query";
import { auth } from "../api/auth.ts";
import { api } from "../api/client.ts";

export const authKeys = {
  /** Everything of the session: signing in or answering an invitation makes all of it stale. */
  all: ["auth"] as const,
  session: ["auth", "session"] as const,
  organizations: ["auth", "organizations"] as const,
  invitations: ["auth", "invitations"] as const,
  member: (orgId: string) => ["auth", "member", orgId] as const,
  me: (orgId: string) => ["auth", "me", orgId] as const,
  fullOrganization: (orgId: string) => ["auth", "full-organization", orgId] as const,
};

export const sessionQuery = queryOptions({
  queryKey: authKeys.session,
  queryFn: () => auth.session(),
  staleTime: 60_000,
});

export const organizationsQuery = queryOptions({
  queryKey: authKeys.organizations,
  queryFn: () => auth.organizations(),
  staleTime: 60_000,
});

/** The invitations waiting for the signed-in user. */
export const invitationsQuery = queryOptions({
  queryKey: authKeys.invitations,
  queryFn: () => auth.myInvitations(),
});

/** The signed-in user's membership of the active organization. */
export const memberQuery = (orgId: string) =>
  queryOptions({
    queryKey: authKeys.member(orgId),
    queryFn: () => auth.activeMember(),
    staleTime: 60_000,
  });

/** The caller's permissions in the active organization (`GET /v1/me`). */
export const meQuery = (orgId: string) =>
  queryOptions({
    queryKey: authKeys.me(orgId),
    queryFn: () => api.me.get(),
    staleTime: 60_000,
  });

/**
 * The active organization with its members and invitations. The members screen reads all of it;
 * the screens that only name members (`select`) read the same cache, so a member change shows
 * there too.
 */
export const fullOrganizationQuery = (orgId: string) =>
  queryOptions({
    queryKey: authKeys.fullOrganization(orgId),
    queryFn: () => auth.fullOrganization(),
  });
