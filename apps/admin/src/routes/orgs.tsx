import { msg } from "@openodeon/i18n";
import { Button, Card, CardContent, CardHeader, CardTitle, EmptyState } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { Building2, LogOut } from "lucide-react";
import { auth } from "../api/auth.ts";
import { useWrite } from "../api/write.ts";
import { authKeys, invitationsQuery, organizationsQuery, sessionQuery } from "../auth/queries.ts";
import { useAdminLanguage } from "../shell/language.ts";
import { useT } from "../i18n/i18n.tsx";
import { useRoleLabel } from "../shell/layout.tsx";
import { Loading, LoadError, useDocumentTitle } from "../shell/page.tsx";

const O = {
  title: msg("admin.orgs.title", "Your organizations"),
  none: msg("admin.orgs.none", "You are not a member of any organization yet."),
  noneHelp: msg(
    "admin.orgs.none_help",
    "Ask an organization's owner or admin to invite you, then sign in again with this email address.",
  ),
  invitations: msg("admin.orgs.invitations", "Invitations"),
  invitedAs: msg("admin.orgs.invited_as", "Invited as {role}"),
  accept: msg("admin.orgs.accept", "Accept"),
  decline: msg("admin.orgs.decline", "Decline"),
  accepted: msg("admin.orgs.accepted", "You joined the organization."),
  signOut: msg("admin.shell.sign_out", "Sign out"),
};

/** The organizations of the signed-in user and the invitations waiting for them. */
export function OrgsPage() {
  const t = useT();
  useDocumentTitle(t(O.title));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const roleLabel = useRoleLabel();
  const orgs = useQuery(organizationsQuery);
  // The language kept on the account applies from the first page after signing in.
  useAdminLanguage(useQuery(sessionQuery).data);
  const invitations = useQuery(invitationsQuery);
  const respond = useWrite({
    run: ({ id, accept }: { id: string; accept: boolean }) =>
      accept ? auth.acceptInvitation(id) : auth.rejectInvitation(id),
    done: (_d, v) => (v.accept ? t(O.accepted) : null),
    invalidates: [authKeys.all],
  });
  if (orgs.isLoading || invitations.isLoading) return <Loading />;
  if (orgs.error) return <LoadError error={orgs.error} retry={() => orgs.refetch()} />;
  const pending = (invitations.data ?? []).filter((i) => i.status === "pending");
  if (orgs.data?.length === 1 && pending.length === 0) {
    return <Navigate to="/o/$org" params={{ org: orgs.data[0]!.slug }} replace />;
  }
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col gap-6 p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t(O.title)}</h1>
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            await auth.signOut().catch(() => undefined);
            qc.clear();
            await navigate({ to: "/sign-in" });
          }}
        >
          <LogOut aria-hidden="true" />
          {t(O.signOut)}
        </Button>
      </div>
      {pending.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t(O.invitations)}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-3">
              {pending.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="block font-medium">
                      {i.organizationName ?? i.organizationId}
                    </span>
                    <span className="block text-sm text-muted-foreground">
                      {t(O.invitedAs, { role: roleLabel(i.role) })}
                    </span>
                  </span>
                  <span className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={respond.isPending}
                      onClick={() => respond.mutate({ id: i.id, accept: true })}
                    >
                      {t(O.accept)}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={respond.isPending}
                      onClick={() => respond.mutate({ id: i.id, accept: false })}
                    >
                      {t(O.decline)}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      {orgs.data?.length ? (
        <ul className="flex flex-col gap-2">
          {orgs.data.map((o) => (
            <li key={o.id}>
              <Link
                to="/o/$org"
                params={{ org: o.slug }}
                className="flex items-center gap-3 rounded-lg border bg-surface p-4 hover:bg-muted"
              >
                <Building2 className="size-5 text-muted-foreground" aria-hidden="true" />
                <span className="font-medium">{o.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<Building2 />} title={t(O.none)} description={t(O.noneHelp)} />
      )}
    </div>
  );
}
