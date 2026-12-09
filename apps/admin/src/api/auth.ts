/**
 * A thin wrapper for Better Auth's endpoints under /api/auth, which are not in the OpenAPI document
 * and so not in the SDK: email code sign-in, the session, organizations, members and invitations.
 * Only `code` is read from errors; Better Auth's English `message` is never shown.
 */
import { AuthError } from "./client.ts";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  /** The admin language kept on the account (a BCP 47 tag), when the user chose one. */
  adminLocale?: string | null;
}

export interface AuthSession {
  user: AuthUser;
  session: { id: string; activeOrganizationId?: string | null; expiresAt: string };
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
}

export interface Member {
  id: string;
  organizationId: string;
  userId: string;
  role: string;
  createdAt: string;
  /** When support access the operator gave ends (role `support`); absent otherwise. */
  supportExpiresAt?: string | null;
  user: { id: string; email: string; name: string };
}

export interface Invitation {
  id: string;
  organizationId: string;
  email: string;
  role: string;
  status: "pending" | "accepted" | "rejected" | "canceled";
  expiresAt: string;
  organizationName?: string;
}

export interface FullOrganization extends Organization {
  members: Member[];
  invitations: Invitation[];
}

async function call<T>(
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; query?: Record<string, string> } = {},
): Promise<T> {
  const url = new URL(`/api/auth${path}`, window.location.origin);
  for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    credentials: "include",
    headers:
      init.body === undefined
        ? { accept: "application/json" }
        : { accept: "application/json", "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const code =
      json && typeof json === "object" && typeof (json as { code?: unknown }).code === "string"
        ? (json as { code: string }).code
        : `http_${res.status}`;
    throw new AuthError(res.status, code);
  }
  return json as T;
}

export const auth = {
  sendCode: (email: string) =>
    call<{ success: boolean }>("/email-otp/send-verification-otp", {
      body: { email, type: "sign-in" },
    }),
  signIn: (email: string, otp: string) =>
    call<{ user: AuthUser }>("/sign-in/email-otp", { body: { email, otp } }),
  signOut: () => call<{ success: boolean }>("/sign-out", { body: {} }),
  /** null when signed out. */
  session: () => call<AuthSession | null>("/get-session"),
  /** Keeps the admin language on the account, so it follows the user to other browsers. */
  setAdminLocale: (adminLocale: string) =>
    call<{ status: boolean }>("/update-user", { body: { adminLocale } }),
  organizations: () => call<Organization[]>("/organization/list"),
  setActive: (organizationSlug: string) =>
    call<Organization>("/organization/set-active", { body: { organizationSlug } }),
  activeMember: () => call<Member>("/organization/get-active-member"),
  fullOrganization: () => call<FullOrganization>("/organization/get-full-organization"),
  invite: (email: string, role: string) =>
    call<Invitation>("/organization/invite-member", { body: { email, role } }),
  cancelInvitation: (invitationId: string) =>
    call<Invitation>("/organization/cancel-invitation", { body: { invitationId } }),
  updateRole: (memberId: string, role: string) =>
    call<Member>("/organization/update-member-role", { body: { memberId, role } }),
  removeMember: (memberIdOrEmail: string) =>
    call<unknown>("/organization/remove-member", { body: { memberIdOrEmail } }),
  myInvitations: () => call<Invitation[]>("/organization/list-user-invitations"),
  acceptInvitation: (invitationId: string) =>
    call<unknown>("/organization/accept-invitation", { body: { invitationId } }),
  rejectInvitation: (invitationId: string) =>
    call<unknown>("/organization/reject-invitation", { body: { invitationId } }),
};
