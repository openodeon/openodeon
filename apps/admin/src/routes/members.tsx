/**
 * Members and invitations of the organization, through Better Auth's organization endpoints. What
 * the member's role does not allow is hidden or disabled; Better Auth and the API still check.
 */
import { msg } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Field,
  Input,
  Select,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { auth, type Member } from "../api/auth.ts";
import { useWrite } from "../api/write.ts";
import type { Permission } from "../auth/permissions.ts";
import { authKeys, fullOrganizationQuery } from "../auth/queries.ts";
import { useOrg } from "../auth/session.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { useRoleLabel } from "../shell/layout.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";

const MB = {
  title: msg("admin.members.title", "Members"),
  members: msg("admin.members.list", "Members"),
  email: msg("admin.members.email", "Email address"),
  required: msg("admin.form.required", "required"),
  role: msg("admin.members.role", "Role"),
  since: msg("admin.members.since", "Member since"),
  roleOf: msg("admin.members.role_of", "Role of {email}"),
  you: msg("admin.members.you", "you"),
  remove: msg("admin.members.remove", "Remove"),
  removeTitle: msg("admin.members.remove_title", "Remove {email}?"),
  removeBody: msg(
    "admin.members.remove_body",
    "They can no longer sign in to this organization. Their past changes stay in the history.",
  ),
  removed: msg("admin.members.removed", "Member removed."),
  roleSaved: msg("admin.members.role_saved", "Role changed."),
  invite: msg("admin.members.invite", "Invite someone"),
  inviteHelp: msg(
    "admin.members.invite_help",
    "They sign in with this email address, then accept the invitation from their list of organizations.",
  ),
  send: msg("admin.members.send", "Invite"),
  invited: msg("admin.members.invited", "Invitation created for {email}."),
  invitations: msg("admin.members.invitations", "Pending invitations"),
  noInvitations: msg("admin.members.no_invitations", "No pending invitation."),
  expires: msg("admin.members.expires", "Expires {when}"),
  cancel: msg("admin.members.cancel", "Cancel the invitation"),
  canceled: msg("admin.members.canceled", "Invitation cancelled."),
  keep: msg("admin.status.cancel", "Cancel"),
  matrix: msg("admin.members.matrix", "What each role can do"),
  readOnly: msg("admin.members.read_only", "Only owners and admins manage members."),
  permission: msg("admin.members.permission", "Permission"),
  allowed: msg("admin.members.allowed", "Allowed"),
  denied: msg("admin.members.denied", "Not allowed"),
  supportUntil: msg("admin.members.support_until", "Support access until {when}"),
  supportHelp: msg(
    "admin.members.support_help",
    "Staff of your provider, given time-boxed access to help you. It ends by itself; you can end it now.",
  ),
  endSupport: msg("admin.members.end_support", "End access"),
  endSupportTitle: msg("admin.members.end_support_title", "End the support access of {email}?"),
  endSupportBody: msg(
    "admin.members.end_support_body",
    "They can no longer sign in to this organization. What they changed stays in the history.",
  ),
  supportEnded: msg("admin.members.support_ended", "Support access ended."),
};

export const PERMISSION_LABELS: Record<Permission, ReturnType<typeof msg>> = {
  "content:read": msg("admin.permission.content_read", "See content"),
  "content:write": msg("admin.permission.content_write", "Create and change content"),
  "content:publish": msg(
    "admin.permission.content_publish",
    "Publish, schedule and delete published content",
  ),
  "media:write": msg("admin.permission.media_write", "Manage media"),
  "translations:write": msg("admin.permission.translations_write", "Translate content"),
  "import:run": msg("admin.permission.import_run", "Run imports"),
  "audit:read": msg("admin.permission.audit_read", "See the audit log"),
  "site:write": msg("admin.permission.site_write", "Edit the website's pages and design"),
  "site:publish": msg("admin.permission.site_publish", "Publish the website and roll it back"),
  "app:write": msg("admin.permission.app_write", "Edit the app's screens and design"),
  "app:publish": msg(
    "admin.permission.app_publish",
    "Publish the app, roll it back and use its emergency controls",
  ),
  "members:manage": msg("admin.permission.members_manage", "Manage members"),
  "settings:manage": msg("admin.permission.settings_manage", "Change events and settings"),
  "credentials:manage": msg(
    "admin.permission.credentials_manage",
    "Replace and remove push, app store and payment credentials",
  ),
  "forms:read": msg("admin.permission.forms_read", "See what visitors send through forms"),
  "forms:write": msg(
    "admin.permission.forms_write",
    "Change form settings, mark submissions handled and delete them",
  ),
  "push:write": msg("admin.permission.push_write", "Draft push notifications"),
  "push:send": msg("admin.permission.push_send", "Send and schedule push notifications"),
  "builds:write": msg("admin.permission.builds_write", "Prepare app builds"),
  "builds:start": msg("admin.permission.builds_start", "Start and cancel app builds"),
  "insights:read": msg("admin.permission.insights_read", "See usage statistics"),
  "trash:purge": msg("admin.permission.trash_purge", "Delete deleted items forever"),
  "tickets:write": msg(
    "admin.permission.tickets_write",
    "Change ticket types, prices, capacities and payment accounts",
  ),
  "codes:write": msg("admin.permission.codes_write", "Create and change discount codes"),
  "orders:read": msg("admin.permission.orders_read", "See orders and their buyers"),
  "orders:write": msg("admin.permission.orders_write", "Change and cancel orders"),
  "orders:issue": msg("admin.permission.orders_issue", "Issue free tickets and mark orders paid"),
  "orders:refund": msg("admin.permission.orders_refund", "Refund orders"),
  "checkin:scan": msg("admin.permission.checkin_scan", "Check tickets in"),
};

export function MembersPage() {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const qc = useQueryClient();
  const roleLabel = useRoleLabel();
  const { org, member: me, me: caller, can } = useOrg();
  // Roles and what they allow, from GET /v1/me; permissions in the order of their labels.
  const ROLES = caller.roles.map((r) => r.role);
  const PERMISSIONS = Object.keys(PERMISSION_LABELS) as Permission[];
  const allows = (role: string, p: Permission) =>
    caller.roles.some((r) => r.role === role && r.permissions.includes(p));
  useDocumentTitle(t(MB.title));
  const manage = can("members:manage");
  const full = useQuery(fullOrganizationQuery(org.id));
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>("editor");
  const [removing, setRemoving] = useState<Member | null>(null);
  // The members and invitations, which the audit log and the versions' lists name people from.
  const members = [authKeys.fullOrganization(org.id)];
  const invite = useWrite({
    run: () => auth.invite(email.trim().toLowerCase(), role),
    done: () => t(MB.invited, { email }),
    invalidates: members,
    after: () => setEmail(""),
    // The error shows in the form, next to what caused it.
    failure: "inline",
  });
  const changeRole = useWrite({
    run: ({ id, r }: { id: string; r: string }) => auth.updateRole(id, r),
    done: t(MB.roleSaved),
    invalidates: members,
    // The select goes back to the role the member still has.
    failure: async (e) => {
      toast({ title: errorMessage(t, e), tone: "danger" });
      await qc.invalidateQueries({ queryKey: authKeys.fullOrganization(org.id) });
    },
  });
  const cancel = useWrite({
    run: (id: string) => auth.cancelInvitation(id),
    done: t(MB.canceled),
    invalidates: members,
  });
  const remove = useWrite({
    run: (m: Member) => auth.removeMember(m.id),
    done: (_r, m) => t(m.role === "support" ? MB.supportEnded : MB.removed),
    invalidates: members,
  });
  // Only an owner can make someone an owner.
  const assignable = ROLES.filter((r) => r !== "owner" || me.role.split(",").includes("owner"));
  if (full.isLoading) return <Loading shape="table" />;
  if (full.error || !full.data)
    return <LoadError error={full.error} retry={() => full.refetch()} />;
  const pending = full.data.invitations.filter((i) => i.status === "pending");
  return (
    <>
      <PageHeader title={t(MB.title)} />
      {!manage ? (
        <Alert tone="info" className="mb-4">
          {t(MB.readOnly)}
        </Alert>
      ) : null}
      <div className="flex flex-col gap-6">
        <section aria-labelledby="members-heading" className="flex flex-col gap-2">
          <h2 id="members-heading" className="sr-only">
            {t(MB.members)}
          </h2>
          <Table>
            <THead>
              <Tr>
                <Th>{t(MB.email)}</Th>
                <Th>{t(MB.role)}</Th>
                <Th className="hidden sm:table-cell">{t(MB.since)}</Th>
                {manage ? <Th className="w-0" /> : null}
              </Tr>
            </THead>
            <TBody>
              {full.data.members.map((m) => {
                const self = m.id === me.id;
                // Support access: its end instead of a role to change; ending it removes it.
                const support = m.role === "support";
                // The server refuses to remove the last owner: no button that can only fail.
                const lastOwner =
                  m.role === "owner" &&
                  full.data.members.filter((x) => x.role === "owner").length === 1;
                return (
                  <Tr key={m.id}>
                    <Td>
                      <span className="break-all">{m.user.email}</span>
                      {self ? (
                        <Badge className="ms-2" tone="primary">
                          {t(MB.you)}
                        </Badge>
                      ) : null}
                    </Td>
                    <Td>
                      {support ? (
                        <span title={t(MB.supportHelp)}>
                          <Badge tone="warning">{roleLabel(m.role)}</Badge>
                          {m.supportExpiresAt ? (
                            <span className="ms-2 block text-sm text-muted-foreground sm:inline">
                              {t(MB.supportUntil, { when: f.dateTime(m.supportExpiresAt) })}
                            </span>
                          ) : null}
                        </span>
                      ) : manage && !self ? (
                        <Select
                          aria-label={t(MB.roleOf, { email: m.user.email })}
                          value={m.role}
                          disabled={
                            changeRole.isPending ||
                            (m.role === "owner" && !assignable.includes("owner"))
                          }
                          onChange={(e) => changeRole.mutate({ id: m.id, r: e.target.value })}
                          className="w-auto"
                        >
                          {[...new Set([...assignable, m.role])].map((r) => (
                            <option key={r} value={r}>
                              {roleLabel(r)}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        roleLabel(m.role)
                      )}
                    </Td>
                    <Td className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">
                      {f.dateTime(m.createdAt)}
                    </Td>
                    {manage ? (
                      <Td>
                        {!self && !lastOwner ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            onClick={() => setRemoving(m)}
                          >
                            {support ? t(MB.endSupport) : t(MB.remove)}
                          </Button>
                        ) : null}
                      </Td>
                    ) : null}
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </section>

        {manage ? (
          <Card>
            <CardHeader>
              <CardTitle>{t(MB.invite)}</CardTitle>
              <CardDescription>{t(MB.inviteHelp)}</CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="flex flex-wrap items-end gap-4"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  invite.mutate();
                }}
              >
                {invite.error ? (
                  <Alert tone="danger" className="w-full">
                    {errorMessage(t, invite.error)}
                  </Alert>
                ) : null}
                <Field
                  label={t(MB.email)}
                  requiredLabel={t(MB.required)}
                  className="min-w-60 max-w-md flex-1"
                >
                  <Input
                    type="email"
                    inputMode="email"
                    required
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (invite.error) invite.reset();
                    }}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </Field>
                <Field label={t(MB.role)}>
                  <Select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="w-auto min-w-40"
                  >
                    {assignable.map((r) => (
                      <option key={r} value={r}>
                        {roleLabel(r)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button
                  type="submit"
                  disabled={invite.isPending || !email.trim()}
                  aria-busy={invite.isPending}
                >
                  {t(MB.send)}
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        <section aria-labelledby="invitations-heading" className="flex flex-col gap-2">
          <h2 id="invitations-heading" className="text-lg font-semibold">
            {t(MB.invitations)}
          </h2>
          {pending.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t(MB.noInvitations)}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {pending.map((i) => (
                <li
                  key={i.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-surface p-3"
                >
                  <span>
                    <span className="block break-all font-medium">{i.email}</span>
                    <span className="block text-sm text-muted-foreground">
                      {roleLabel(i.role)} · {t(MB.expires, { when: f.relative(i.expiresAt) })}
                    </span>
                  </span>
                  {manage ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={cancel.isPending}
                      onClick={() => cancel.mutate(i.id)}
                    >
                      {t(MB.cancel)}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="matrix-heading" className="flex flex-col gap-2">
          <h2 id="matrix-heading" className="text-lg font-semibold">
            {t(MB.matrix)}
          </h2>
          <Table>
            <THead>
              <Tr>
                <Th>{t(MB.permission)}</Th>
                {ROLES.map((r) => (
                  <Th key={r} className="text-center">
                    {roleLabel(r)}
                  </Th>
                ))}
              </Tr>
            </THead>
            <TBody>
              {PERMISSIONS.map((p) => (
                <Tr key={p}>
                  <Td>{t(PERMISSION_LABELS[p])}</Td>
                  {ROLES.map((r) => {
                    const ok = allows(r, p);
                    return (
                      <Td key={r} className="text-center">
                        <span aria-label={ok ? t(MB.allowed) : t(MB.denied)} role="img">
                          {ok ? "●" : "–"}
                        </span>
                      </Td>
                    );
                  })}
                </Tr>
              ))}
            </TBody>
          </Table>
        </section>
      </div>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t(removing?.role === "support" ? MB.endSupportTitle : MB.removeTitle, {
          email: removing?.user.email ?? "",
        })}
        description={t(removing?.role === "support" ? MB.endSupportBody : MB.removeBody)}
        confirmLabel={t(removing?.role === "support" ? MB.endSupport : MB.remove)}
        cancelLabel={t(MB.keep)}
        destructive
        onConfirm={async () => {
          if (removing) await remove.attempt(removing);
        }}
      />
    </>
  );
}
