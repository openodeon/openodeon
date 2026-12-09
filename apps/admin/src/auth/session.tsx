import type { Me } from "@openodeon/sdk";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { AuthSession, Member, Organization } from "../api/auth.ts";
import type { Permission } from "./permissions.ts";

export interface OrgContextValue {
  org: Organization;
  member: Member;
  session: AuthSession;
  /** `GET /v1/me`: the caller's permissions and what each role allows. */
  me: Me;
  permissions: Set<Permission>;
  can: (p: Permission) => boolean;
}

const OrgCtx = createContext<OrgContextValue | null>(null);

/** The active organization, the member's role and what it allows. Set by the organization route. */
export function OrgProvider({
  org,
  member,
  session,
  me,
  children,
}: {
  org: Organization;
  member: Member;
  session: AuthSession;
  me: Me;
  children: ReactNode;
}) {
  const value = useMemo(() => {
    const permissions = new Set<Permission>(me.permissions);
    return { org, member, session, me, permissions, can: (p: Permission) => permissions.has(p) };
  }, [org, member, session, me]);
  return <OrgCtx.Provider value={value}>{children}</OrgCtx.Provider>;
}

export function useOrg(): OrgContextValue {
  const v = useContext(OrgCtx);
  if (!v) throw new Error("useOrg outside an organization route");
  return v;
}
