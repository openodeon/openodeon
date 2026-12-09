/**
 * A form's private settings (`form-settings`): who gets an email for each submission
 * (at most 10 addresses), and in which language. Read with `forms:read`, changed with
 * `forms:write`. Says what happens when the install sends no mail.
 *
 * The last card of the form's Settings tab, under the form's own save bar: it is another stored
 * item than the form, so it has a save button of its own inside the card and says so. Its unsaved
 * edits mark the tab and ask before the screen is left, as the form's do.
 */
import { msg } from "@openodeon/i18n";
import { FORM_NOTIFY_EMAILS_MAX, emailAddress } from "@openodeon/schema";
import type { FormSettingsResource } from "@openodeon/sdk";
import { Alert, Button, Field, Input, Select } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Mail, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useRecordDraft } from "../../forms/record-draft.ts";
import { useLatest } from "../../shell/latest.ts";
import { formSettingsQuery } from "./queries.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { LeaveGuard } from "../../shell/leave-guard.tsx";
import { LoadError, Loading } from "../../shell/page.tsx";
import { FB } from "./strings.ts";

export const FSET = {
  heading: msg("admin.forms.settings.heading", "Notifications"),
  apart: msg("admin.forms.settings.apart", "Saved separately. Only your team sees these."),
  notify: msg("admin.forms.settings.notify", "Send an email to"),
  notifyHelp: msg(
    "admin.forms.settings.notify_help",
    "Each address gets an email for every submission, with the answers and a link here. At most {max} addresses.",
  ),
  addAddress: msg("admin.forms.settings.add_address", "Add an address"),
  newAddress: msg("admin.forms.settings.new_address", "New address"),
  removeAddress: msg("admin.forms.settings.remove_address", "Remove {address}"),
  nobody: msg(
    "admin.forms.settings.nobody",
    "Nobody is told about new submissions: they only show in the Inbox.",
  ),
  invalidAddress: msg(
    "admin.forms.settings.invalid_address",
    "This does not look like an email address.",
  ),
  duplicateAddress: msg(
    "admin.forms.settings.duplicate_address",
    "This address is listed already.",
  ),
  full: msg("admin.forms.settings.full", "At most {max} addresses."),
  mailLocale: msg("admin.forms.settings.mail_locale", "Language of the email"),
  noMail: msg(
    "admin.forms.settings.no_mail",
    "These emails need the install to be able to send mail, which its administrator sets up. Where it cannot, no email is sent: every submission is still stored and shows in the Inbox, so check there.",
  ),
  visitor: msg("admin.forms.settings.visitor", "Visitors who fill in the form get no email."),
  save: msg("admin.forms.settings.save", "Save notifications"),
  saving: msg("admin.forms.settings.saving", "Saving…"),
  saved: msg("admin.forms.settings.saved", "Notifications saved."),
  changed: msg(
    "admin.forms.settings.changed",
    "Someone else changed these settings meanwhile. Their version is shown now: make your change again.",
  ),
  readOnly: msg(
    "admin.forms.settings.read_only",
    "Your role can see these settings but not change them.",
  ),
};

interface Draft {
  notifyEmails: string[];
  mailLocale: string;
}

const toDraft = (s: FormSettingsResource): Draft => ({
  notifyEmails: s.notifyEmails ?? [],
  mailLocale: s.mailLocale,
});

const toBody = (d: Draft) => ({
  notifyEmails: d.notifyEmails,
  mailLocale: d.mailLocale,
});

/** The settings are sent whole once one of them changed. */
const toPatch = (from: Draft, d: Draft): Partial<ReturnType<typeof toBody>> =>
  JSON.stringify(toBody(from)) === JSON.stringify(toBody(d)) ? {} : toBody(d);

export interface FormSettingsCardProps {
  formId: string;
  /** The Settings tab is on screen: the card stays, hidden, while another tab shows. */
  shown: boolean;
  /** Told whether the card holds edits that are not saved, each time that changes. */
  onDirtyChange(dirty: boolean): void;
  /** The form's editor holds unsaved edits too: it asks before leaving, once for both. */
  editorAsks(): boolean;
}

export function FormSettingsCard({
  formId,
  shown,
  onDirtyChange,
  editorAsks,
}: FormSettingsCardProps) {
  const t = useT();
  const { org, can } = useOrg();
  const settingsQuery = formSettingsQuery(org.id, formId);
  const q = useQuery(settingsQuery);
  return (
    <section
      aria-labelledby="form-private-heading"
      hidden={!shown}
      className="flex w-full max-w-3xl flex-col rounded-lg border bg-muted/50"
      data-testid="form-private"
    >
      <div className="flex items-start gap-2.5 border-b px-4 py-3 sm:px-5">
        <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="form-private-heading" className="text-sm font-semibold">
            {t(FSET.heading)}
          </h2>
          <p className="text-[0.8125rem] text-pretty text-muted-foreground">{t(FSET.apart)}</p>
        </div>
      </div>
      <div className="p-4 sm:p-5">
        {q.isLoading ? (
          <Loading shape="form" />
        ) : q.error ? (
          <LoadError error={q.error} retry={() => void q.refetch()} />
        ) : (
          <SettingsForm
            key={formId}
            settings={q.data!}
            canWrite={can("forms:write")}
            query={settingsQuery}
            onDirtyChange={onDirtyChange}
            editorAsks={editorAsks}
          />
        )}
      </div>
    </section>
  );
}

function SettingsForm({
  settings,
  canWrite,
  query,
  onDirtyChange,
  editorAsks,
}: {
  settings: FormSettingsResource;
  canWrite: boolean;
  query: ReturnType<typeof formSettingsQuery>;
  onDirtyChange(dirty: boolean): void;
  editorAsks(): boolean;
}) {
  const t = useT();
  const f = useFormat();
  const qc = useQueryClient();
  const ctx = useEventCtx();
  const { locale: ui } = useI18n();
  const d = useRecordDraft(settings, {
    toDraft,
    toPatch,
    send: (patch, base) => api.formSettings.update(base.formId, patch, { ifMatch: base.updatedAt }),
    read: () => qc.fetchQuery({ ...query, staleTime: 0 }),
    done: t(FSET.saved),
    after: (saved) => qc.setQueryData(query.queryKey, saved),
    failure: "inline",
  });
  const { draft, setDraft, dirty, error } = d;
  const busy = d.saving;
  const [adding, setAdding] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  /** Their version replaced the edits after a refused save, until the next save. */
  const [theirsShown, setTheirsShown] = useState(false);

  // Read when someone leaves, and told to the screen: a version saved or read again starts clean.
  const unsaved = useLatest(dirty);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  const full = draft.notifyEmails.length >= FORM_NOTIFY_EMAILS_MAX;

  const addAddress = () => {
    const a = adding.trim().toLowerCase();
    if (!a) return;
    if (!emailAddress.safeParse(a).success) return setAddError(t(FSET.invalidAddress));
    if (draft.notifyEmails.includes(a)) return setAddError(t(FSET.duplicateAddress));
    setDraft((d) => ({ ...d, notifyEmails: [...d.notifyEmails, a] }));
    setAdding("");
    setAddError(null);
  };

  const save = async () => {
    setTheirsShown(false);
    if ((await d.save()).status !== "conflict") return;
    if ((await d.resolve("theirs")).status === "saved") setTheirsShown(true);
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (canWrite && dirty) void save();
      }}
    >
      {!canWrite ? <Alert tone="info">{t(FSET.readOnly)}</Alert> : null}
      {theirsShown ? <Alert tone="warning">{t(FSET.changed)}</Alert> : null}
      <Field
        label={t(FSET.notify)}
        help={t(FSET.notifyHelp, { max: f.number(FORM_NOTIFY_EMAILS_MAX) })}
        group
      >
        <div className="flex flex-col gap-2">
          {draft.notifyEmails.length ? (
            <ul className="flex max-w-md flex-col gap-1" data-testid="notify-emails">
              {draft.notifyEmails.map((a) => (
                <li
                  key={a}
                  className="flex items-center gap-2 rounded-md border bg-surface py-1 ps-2.5 pe-1 text-sm"
                >
                  <Mail className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 break-all">{a}</span>
                  {canWrite ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t(FSET.removeAddress, { address: a })}
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          notifyEmails: d.notifyEmails.filter((x) => x !== a),
                        }))
                      }
                    >
                      <X aria-hidden="true" />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t(FSET.nobody)}</p>
          )}
          {canWrite ? (
            full ? (
              <p className="text-xs text-muted-foreground">
                {t(FSET.full, { max: f.number(FORM_NOTIFY_EMAILS_MAX) })}
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap gap-2">
                  <Input
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    value={adding}
                    placeholder="name@example.org" // i18n-ignore: an example address
                    aria-label={t(FSET.newAddress)}
                    aria-invalid={addError ? true : undefined}
                    className="max-w-xs"
                    onChange={(e) => {
                      setAdding(e.target.value);
                      setAddError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addAddress();
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={addAddress}
                    disabled={!adding.trim()}
                  >
                    <Plus aria-hidden="true" />
                    {t(FSET.addAddress)}
                  </Button>
                </div>
                {addError ? (
                  <p role="alert" className="text-xs text-destructive">
                    {addError}
                  </p>
                ) : null}
              </div>
            )
          ) : null}
        </div>
      </Field>
      <Alert tone="info">
        <p>{t(FSET.noMail)}</p>
        <p className="mt-1">{t(FSET.visitor)}</p>
      </Alert>
      <Field label={t(FSET.mailLocale)}>
        <Select
          value={draft.mailLocale}
          disabled={!canWrite}
          className="max-w-xs"
          onChange={(e) => setDraft((d) => ({ ...d, mailLocale: e.target.value }))}
        >
          {[...new Set([...ctx.locales, draft.mailLocale])].map((l) => (
            <option key={l} value={l}>
              {languageName(l, ui)}
            </option>
          ))}
        </Select>
      </Field>
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      {canWrite ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-4">
          <Button type="submit" disabled={!dirty || busy} aria-busy={busy}>
            {busy ? t(FSET.saving) : t(FSET.save)}
          </Button>
          {dirty ? (
            <p
              className="text-sm text-muted-foreground"
              role="status"
              data-testid="form-private-unsaved"
            >
              {t(FB.unsavedTab)}
            </p>
          ) : null}
        </div>
      ) : null}
      <LeaveGuard unsaved={() => unsaved.current && !editorAsks()} />
    </form>
  );
}
