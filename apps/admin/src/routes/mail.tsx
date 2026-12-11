/**
 * The organization's mail identity: the name invitations and form notifications
 * go out under, and where replies go. `GET` and `PUT /v1/mail-identity`; owners and admins
 * (`members:manage`) change it, other members read it. The sender address stays the server's.
 */
import { msg } from "@openodeon/i18n";
import type { MailIdentity } from "@openodeon/sdk";
import { Alert, Button, Card, CardContent, Field, Input } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { mailIdentityQuery } from "./queries.ts";

const ML = {
  title: msg("admin.mail.title", "Mail"),
  intro: msg(
    "admin.mail.intro",
    "Used for invitations and form notifications. Sign-in codes are not affected.",
  ),
  fromName: msg("admin.mail.from_name", "Sender name"),
  fromNameHelp: msg(
    "admin.mail.from_name_help",
    "For example your festival's name. Empty: the install's own name.",
  ),
  replyTo: msg("admin.mail.reply_to", "Reply address"),
  replyToHelp: msg(
    "admin.mail.reply_to_help",
    "Where replies go. A form's notification replies to the visitor when the form asks for their address. Empty: replies go to the address the mail came from.",
  ),
  save: msg("admin.mail.save", "Save"),
  saved: msg("admin.mail.saved", "Mail settings saved"),
  readOnly: msg("admin.mail.read_only", "Only owners and admins change these."),
};

export function MailPage() {
  const t = useT();
  const { org, can } = useOrg();
  useDocumentTitle(t(ML.title));
  const q = useQuery(mailIdentityQuery(org.id));
  if (q.isLoading) return <Loading shape="form" />;
  if (q.error || !q.data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return (
    <>
      <PageHeader title={t(ML.title)} />
      <MailForm identity={q.data} manage={can("members:manage")} />
    </>
  );
}

function MailForm({ identity, manage }: { identity: MailIdentity; manage: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const { org } = useOrg();
  const [fromName, setFromName] = useState(identity.fromName ?? "");
  const [replyTo, setReplyTo] = useState(identity.replyTo ?? "");
  const save = useWrite({
    run: () =>
      api.mailIdentity.set({
        fromName: fromName.trim() || null,
        replyTo: replyTo.trim() || null,
      }),
    done: t(ML.saved),
    after: (saved) => {
      qc.setQueryData(mailIdentityQuery(org.id).queryKey, saved);
      setFromName(saved.fromName ?? "");
      setReplyTo(saved.replyTo ?? "");
    },
    // The error shows in the form.
    failure: "inline",
  });
  return (
    <Card className="max-w-3xl">
      <CardContent className="pt-5 sm:pt-6">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <p className="text-sm text-muted-foreground">{t(ML.intro)}</p>
          {save.error ? <Alert tone="danger">{errorMessage(t, save.error)}</Alert> : null}
          {manage ? null : <Alert tone="info">{t(ML.readOnly)}</Alert>}
          <Field label={t(ML.fromName)} help={t(ML.fromNameHelp)}>
            <Input
              value={fromName}
              maxLength={100}
              disabled={!manage}
              onChange={(e) => {
                setFromName(e.target.value);
                if (save.error) save.reset();
              }}
              autoComplete="off"
            />
          </Field>
          <Field label={t(ML.replyTo)} help={t(ML.replyToHelp)}>
            <Input
              type="email"
              inputMode="email"
              value={replyTo}
              maxLength={254}
              disabled={!manage}
              onChange={(e) => {
                setReplyTo(e.target.value);
                if (save.error) save.reset();
              }}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          </Field>
          {manage ? (
            <div>
              <Button type="submit" disabled={save.isPending} aria-busy={save.isPending}>
                {t(ML.save)}
              </Button>
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
