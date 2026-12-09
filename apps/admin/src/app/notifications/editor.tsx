/**
 * One push notification. A draft is edited here: its title and message per language with
 * the translation rows, a live lock-screen preview in the language being edited, what it opens,
 * who gets it with a live count, and when it goes. Send and Schedule (`push:send`) open a
 * confirmation; a test goes to one install. Once it left the draft state the page shows where it
 * is: scheduled with Cancel, sending with progress, then its results and deliveries, and a copy of
 * it as a new draft. A draft an AI agent wrote over MCP says so, from the audit log.
 */
import { msg } from "@openodeon/i18n";
import { PushNotification } from "@openodeon/schema";
import type { AuditLogEntry, PushNotificationCreate } from "@openodeon/sdk";
import { Alert, Button, ConfirmDialog, Field, Input, cn, useToast } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Bot, Copy, FlaskConical, Send, Trash2, XCircle } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { api, errorCode } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { useOrg } from "../../auth/session.tsx";
import { currentZone, pickText, useEventCtx } from "../../content/context.tsx";
import { EditorFieldProvider, type EditAccess } from "../../editor/widgets/context.ts";
import { EditorFieldRow } from "../../editor/widgets/field-row.tsx";
import { describeEntity, type FieldDesc } from "../../forms/describe.ts";
import { useRecordDraft } from "../../forms/record-draft.ts";
import { FormBar, SaveBar, SubmitButton } from "../../forms/save-bar.tsx";
import { LocaleSwitcher } from "../../forms/schema-form.tsx";
import { browserTimeZone, fromZonedInput, toZonedInput } from "../../forms/time.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { LeaveGuard } from "../../shell/leave-guard.tsx";
import { LoadError, Loading, PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import { appIdentityQuery, pushCredentialsQuery } from "../queries.ts";
import { Panel } from "../settings/shared.tsx";
import { useAppPaths } from "../shell/paths.ts";
import { AudienceBuilder, AudienceCount, useAudienceSize } from "./audience.tsx";
import { NotificationLinkPicker } from "./link.tsx";
import {
  copyAsDraft,
  draftBody,
  draftPatch,
  draftValues,
  emptyDraft,
  isFinal,
  type DraftValues,
  type Notification,
} from "./model.ts";
import { notificationKeys, notificationOriginQuery, notificationQuery } from "./queries.ts";
import { NotificationPreview } from "./preview.tsx";
import { NotificationResults } from "./results.tsx";
import { NSend, SendDialog, TestSendDialog } from "./send.tsx";
import { NotificationStateBadge, NS, useAudienceSummary } from "./strings.tsx";

export const NE = {
  newTitle: msg("admin.app.notifications.new_title", "New notification"),
  text: msg("admin.app.notifications.text", "Text"),
  textHelp: msg(
    "admin.app.notifications.text_help",
    "Each phone gets its own language when there is a text in it, else the default language's.",
  ),
  opens: msg("admin.app.notifications.opens", "When tapped"),
  timing: msg("admin.app.notifications.timing", "When"),
  timingNow: msg("admin.app.notifications.timing.now", "When a person sends it"),
  timingAt: msg("admin.app.notifications.timing.at", "At a set time"),
  at: msg("admin.app.notifications.timing.at_field", "Date and time"),
  zone: msg("admin.app.notifications.timing.zone", "In the current edition's time zone, {zone}."),
  yourTime: msg(
    "admin.app.notifications.timing.your_time",
    "That is {when} where you are ({zone}).",
  ),
  past: msg(
    "admin.app.notifications.timing.past",
    "This time has passed: choose one in the future.",
  ),
  timingHelp: msg(
    "admin.app.notifications.timing.help",
    "Scheduling is a separate step: saving a time only proposes it.",
  ),
  save: msg("admin.app.notifications.save", "Save"),
  create: msg("admin.app.notifications.create", "Create the draft"),
  saving: msg("admin.app.notifications.saving", "Saving…"),
  saved: msg("admin.app.notifications.saved", "Draft saved."),
  created: msg("admin.app.notifications.created", "Draft created."),
  unsaved: msg("admin.app.notifications.unsaved", "Unsaved changes"),
  discard: msg("admin.app.notifications.discard", "Discard"),
  delete: msg("admin.app.notifications.delete", "Delete"),
  deleteTitle: msg("admin.app.notifications.delete_title", "Delete this draft?"),
  deleteBody: msg(
    "admin.app.notifications.delete_body",
    "It can be restored from the audit log's records only by an administrator.",
  ),
  deleted: msg("admin.app.notifications.deleted", "Draft deleted."),
  keep: msg("admin.app.notifications.keep", "Keep it"),
  conflict: msg(
    "admin.app.notifications.conflict",
    "Someone else changed this draft since you opened it. Reload to see their version; your edits are kept until you do.",
  ),
  reload: msg("admin.app.notifications.reload", "Reload"),
  titleMissing: msg(
    "admin.app.notifications.title_missing",
    "Write a title in {language} before sending: it is the text every phone falls back to.",
  ),
  tooLong: msg("admin.app.notifications.too_long", "At most {max} characters ({language})."),
  sentToast: msg("admin.app.notifications.sent_toast", "Sending started."),
  scheduledToast: msg("admin.app.notifications.scheduled_toast", "Scheduled for {when}."),
  cancel: msg("admin.app.notifications.cancel", "Cancel the notification"),
  cancelTitle: msg("admin.app.notifications.cancel_title", "Cancel this notification?"),
  cancelScheduled: msg(
    "admin.app.notifications.cancel_scheduled",
    "It will not go out. A cancelled notification cannot be scheduled again; copy it to start over.",
  ),
  cancelSending: msg(
    "admin.app.notifications.cancel_sending",
    "Phones that already got it keep it; the rest get nothing.",
  ),
  cancelConfirm: msg("admin.app.notifications.cancel_confirm", "Cancel it"),
  cancelledToast: msg("admin.app.notifications.cancelled_toast", "Cancelled."),
  copy: msg("admin.app.notifications.copy", "Copy to a new draft"),
  copied: msg("admin.app.notifications.copied", "A new draft was made from it."),
  scheduledFor: msg("admin.app.notifications.scheduled_for", "Goes out {when} ({zone})."),
  readOnlyDraft: msg(
    "admin.app.notifications.read_only",
    "Your role can read notifications but not write them.",
  ),
  noSend: msg(
    "admin.app.notifications.no_send",
    "Your role can draft notifications; an owner, admin or editor sends them.",
  ),
  fromAgent: msg(
    "admin.app.notifications.from_agent",
    "Drafted by an AI agent ({client}) for {person}, {when}. Check the text, the audience and the time before sending.",
  ),
  fromApi: msg(
    "admin.app.notifications.from_api",
    "Drafted through the API by {client} for {person}, {when}.",
  ),
  someone: msg("admin.app.notifications.someone", "someone"),
  audienceHeading: msg("admin.app.notifications.audience", "Who gets it"),
  sentText: msg("admin.app.notifications.sent_text", "What was sent"),
  showIn: msg("admin.app.notifications.show_in", "Show in"),
  whatItSays: msg("admin.app.notifications.what_it_says", "What it says"),
};

const FIELDS: FieldDesc[] = describeEntity(PushNotification.schema as never);
const field = (name: string, extra: Partial<FieldDesc> = {}): FieldDesc => ({
  ...FIELDS.find((f) => f.name === name)!,
  ...extra,
});
const TITLE_FIELD = field("title", { required: true, help: undefined });
const BODY_FIELD = field("body", { widget: "paragraph" });

export function NotificationScreen({ id }: { id: string }) {
  if (id === "new") return <NotificationPage notification={null} />;
  return <StoredNotification id={id} />;
}

function StoredNotification({ id }: { id: string }) {
  const { org } = useOrg();
  const q = useQuery({
    ...notificationQuery(org.id, id),
    refetchInterval: (query) => {
      const s = query.state.data?.state;
      return s === "sending" ? 2000 : s === "scheduled" ? 15_000 : false;
    },
  });
  if (q.isLoading) return <Loading shape="form" />;
  if (q.error || !q.data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return <NotificationPage notification={q.data} />;
}

/** The access to the text: write, translate outside the default language, or read. */
function useTextAccess(): EditAccess {
  const { can } = useOrg();
  if (can("push:write")) return "edit";
  return can("translations:write") ? "translate" : "read";
}

/** Where a draft came from, when an AI agent or an API client wrote it (the audit log). */
function useProvenance(id: string | undefined) {
  const { org, can } = useOrg();
  return useQuery({
    ...notificationOriginQuery(org.id, id),
    enabled: !!id && can("audit:read"),
  });
}

function Provenance({ entry }: { entry: AuditLogEntry }) {
  const t = useT();
  const f = useFormat();
  if (entry.source !== "mcp" && entry.source !== "api") return null;
  const values = {
    client: entry.clientName ?? "?",
    person: entry.actor?.name ?? t(NE.someone),
    when: f.dateTime(entry.createdAt),
  };
  return (
    <Alert tone="info" data-testid="notification-origin">
      <span className="flex items-start gap-2">
        <Bot className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {t(entry.source === "mcp" ? NE.fromAgent : NE.fromApi, values)}
      </span>
    </Alert>
  );
}

/** The name under the app's icon in a locale, for the previews: the identity's, else the edition's. */
function useAppName(locale: string): string {
  const { org } = useOrg();
  const ctx = useEventCtx();
  const identity = useQuery(appIdentityQuery(org.id, ctx.event.id));
  const chain = [locale, ctx.defaultLocale, ...ctx.locales];
  return (
    pickText(identity.data?.displayName, chain) ?? pickText(ctx.event.name, chain) ?? ctx.event.slug
  );
}

/** The title shown in the top bar and the list: the default language's, else any. */
function useTitleOf() {
  const t = useT();
  const ctx = useEventCtx();
  return (title: Record<string, string> | undefined) =>
    pickText(title, [ctx.defaultLocale, ...ctx.locales]) || t(NS.untitled);
}

function NotificationPage({ notification: n }: { notification: Notification | null }) {
  const t = useT();
  const paths = useAppPaths();
  const titleOf = useTitleOf();
  const title = n ? titleOf(n.title) : t(NE.newTitle);
  useDocumentTitle(title);
  const origin = useProvenance(n?.id);
  return (
    <>
      <PageHeader
        title={title}
        back={{ to: paths.notifications, label: t(NS.title) }}
        badge={n ? <NotificationStateBadge state={n.state} /> : undefined}
      />
      {origin.data && (origin.data.source === "mcp" || origin.data.source === "api") ? (
        <div className="mb-4">
          <Provenance entry={origin.data} />
        </div>
      ) : null}
      {!n || n.state === "draft" ? (
        <DraftEditor key={n?.id ?? "new"} notification={n} />
      ) : (
        <NotificationView n={n} />
      )}
    </>
  );
}

function DraftEditor({ notification: n }: { notification: Notification | null }) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAppPaths();
  const access = useTextAccess();
  const d = useRecordDraft(n, {
    toDraft: (it) => (it ? draftValues(it) : emptyDraft()),
    // A new draft is sent whole, once something was typed.
    toPatch: (from, v) =>
      n ? draftPatch(from, v) : JSON.stringify(v) === JSON.stringify(from) ? {} : draftBody(v),
    send: (patch, base): Promise<Notification> =>
      base
        ? api.pushNotifications.update(base.id, patch as never, { ifMatch: base.updatedAt })
        : api.pushNotifications.create(patch as PushNotificationCreate, { event: ctx.event.id }),
    read: () => qc.fetchQuery({ ...notificationQuery(org.id, n!.id), staleTime: 0 }),
    done: (_saved, was) => t(was ? NE.saved : NE.created),
    invalidates: [notificationKeys.lists(org.id)],
    after: async (saved, was) => {
      qc.setQueryData(notificationKeys.one(org.id, saved!.id), saved);
      if (!was) await navigate({ to: paths.notification(saved!.id), replace: true });
    },
  });
  const { draft: v, setDraft: setV, dirty } = d;
  const [locale, setLocale] = useState(() =>
    access === "translate"
      ? (ctx.locales.find((l) => l !== ctx.defaultLocale) ?? ctx.defaultLocale)
      : ctx.defaultLocale,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** A send or a schedule refused because the draft changed elsewhere: the same conflict as a save's. */
  const [sendRefused, setSendRefused] = useState(false);
  const conflict = d.conflict || sendRefused;
  const [confirming, setConfirming] = useState(false);
  const [testing, setTesting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [itemName, setItemName] = useState<string>();
  const editable = access !== "read";
  const structure = access === "edit";
  const size = useAudienceSize(v.audience);
  const credentials = useQuery({
    ...pushCredentialsQuery(org.id, ctx.event.id),
    enabled: can("settings:manage"),
  });
  const appName = useAppName(locale);

  const check = (): boolean => {
    const e: Record<string, string> = {};
    for (const [name, max] of [
      ["title", TITLE_FIELD.maxLength ?? 100],
      ["body", BODY_FIELD.maxLength ?? 900],
    ] as const) {
      for (const [l, s] of Object.entries(v[name])) {
        if ([...s.trim()].length > max) e[name] = t(NE.tooLong, { max, language: l });
      }
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const remove = useWrite({
    run: (it: Notification) => api.pushNotifications.delete(it.id, { ifMatch: it.updatedAt }),
    done: t(NE.deleted),
    after: async () => {
      // The list reads again behind the navigation, which does not wait for it.
      void qc.invalidateQueries({ queryKey: notificationKeys.lists(org.id) });
      await navigate({ to: paths.notifications });
    },
  });
  /** Saves what is on screen, if anything changed: before a send or a test. */
  const flush = async (): Promise<Notification> => {
    if (!dirty) return n!;
    if (!check()) throw new Error("invalid");
    const r = await d.save({ quiet: true });
    if (r.status !== "saved") throw r.error;
    return r.record!;
  };

  const askSend = () => {
    if (!check()) return;
    if (!v.title[ctx.defaultLocale]?.trim()) {
      setLocale(ctx.defaultLocale);
      setErrors({ title: t(NE.titleMissing, { language: ctx.defaultLocale }) });
      return;
    }
    if (v.timing === "at" && (!v.sendAt || Date.parse(v.sendAt) <= Date.now())) {
      setErrors({ sendAt: t(NE.past) });
      return;
    }
    setConfirming(true);
  };
  const send = async () => {
    let fresh: Notification;
    try {
      fresh = await flush();
    } catch {
      // The draft says why it was not saved.
      return;
    }
    try {
      const r =
        v.timing === "now"
          ? await api.pushNotifications.send(fresh.id, { ifMatch: fresh.updatedAt })
          : await api.pushNotifications.schedule(fresh.id, {
              sendAt: v.sendAt!,
              ifMatch: fresh.updatedAt,
            });
      qc.setQueryData(notificationKeys.one(org.id, r.id), r);
      void qc.invalidateQueries({ queryKey: notificationKeys.lists(org.id) });
      toast({
        title:
          v.timing === "now"
            ? t(NE.sentToast)
            : t(NE.scheduledToast, { when: f.dateTime(r.sendAt ?? v.sendAt!, currentZone(ctx)) }),
        tone: "success",
      });
    } catch (e) {
      if (errorCode(e) === "version_mismatch") setSendRefused(true);
      else toast({ title: errorMessage(t, e), tone: "danger" });
    }
  };

  const missingIn = (l: string) => {
    if (l === ctx.defaultLocale) return v.title[l]?.trim() ? 0 : 1;
    return (["title", "body"] as const).filter(
      (k) => v[k][ctx.defaultLocale]?.trim() && !v[k][l]?.trim(),
    ).length;
  };
  const canSend = can("push:send") && !!n;

  return (
    <>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (check()) void d.save();
        }}
        className="flex flex-col gap-5"
      >
        {access === "read" ? <Alert tone="info">{t(NE.readOnlyDraft)}</Alert> : null}
        {n && access === "edit" && !can("push:send") ? (
          <Alert tone="info">{t(NE.noSend)}</Alert>
        ) : null}
        {conflict ? (
          <Alert
            tone="warning"
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setSendRefused(false);
                  void d.resolve("theirs");
                }}
              >
                {t(NE.reload)}
              </Button>
            }
          >
            {t(NE.conflict)}
          </Alert>
        ) : null}
        <FormBar>
          <LocaleSwitcher
            locales={ctx.locales}
            value={locale}
            onChange={setLocale}
            missing={missingIn}
          />
          {(editable && n && structure) || canSend ? (
            <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
              {editable && n && structure ? (
                <Button type="button" variant="ghost" onClick={() => setDeleting(true)}>
                  <Trash2 aria-hidden="true" />
                  {t(NE.delete)}
                </Button>
              ) : null}
              {canSend ? (
                <>
                  <Button
                    variant="outline"
                    onClick={() => setTesting(true)}
                    data-testid="notification-test"
                  >
                    <FlaskConical aria-hidden="true" />
                    {t(NSend.test)}
                  </Button>
                  <Button onClick={askSend} data-testid="notification-send">
                    <Send aria-hidden="true" />
                    {t(v.timing === "now" ? NSend.sendNow : NSend.schedule)}
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
        </FormBar>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="flex min-w-0 flex-col gap-5">
            <Panel title={t(NE.text)} description={t(NE.textHelp)}>
              <EditorFieldProvider
                value={{ locales: ctx.locales, defaultLocale: ctx.defaultLocale, locale, access }}
              >
                <EditorFieldRow
                  field={TITLE_FIELD}
                  value={v.title}
                  error={errors.title ? { message: errors.title as never } : undefined}
                  onChange={(x) => (
                    setV((s) => ({ ...s, title: (x ?? {}) as Record<string, string> })),
                    setErrors({})
                  )}
                />
                <EditorFieldRow
                  field={BODY_FIELD}
                  value={v.body}
                  error={errors.body ? { message: errors.body as never } : undefined}
                  onChange={(x) => (
                    setV((s) => ({ ...s, body: (x ?? {}) as Record<string, string> })),
                    setErrors({})
                  )}
                />
              </EditorFieldProvider>
            </Panel>
            <Panel title={t(NE.opens)}>
              <NotificationLinkPicker
                value={v.link}
                disabled={!structure}
                onChange={(link) => setV((s) => ({ ...s, link }))}
              />
            </Panel>
            <Panel title={t(NE.audienceHeading)}>
              <AudienceBuilder
                value={v.audience}
                disabled={!structure}
                onChange={(audience) => setV((s) => ({ ...s, audience }))}
                onItemName={setItemName}
              />
            </Panel>
            <Panel title={t(NE.timing)} description={t(NE.timingHelp)}>
              <Timing
                value={v}
                error={errors.sendAt}
                disabled={!structure}
                onChange={(p) => (setV((s) => ({ ...s, ...p })), setErrors({}))}
              />
            </Panel>
          </div>
          <aside className="flex flex-col gap-4 lg:sticky lg:top-28">
            <AudienceCount query={size} />
            <NotificationPreview
              title={v.title}
              body={v.body}
              locale={locale}
              defaultLocale={ctx.defaultLocale}
              locales={ctx.locales}
              appName={appName}
            />
          </aside>
        </div>
        <LeaveGuard unsaved={() => dirty && !d.saving} />
        {editable ? (
          <SaveBar
            dirty={dirty && !!n}
            unsaved={t(NE.unsaved)}
            discard={t(NE.discard)}
            onDiscard={() => (d.discard(), setErrors({}))}
          >
            <SubmitButton
              pending={d.saving}
              creating={!n}
              disabled={d.saving || !dirty}
              data-testid="notification-save"
            >
              {d.saving ? t(NE.saving) : n ? t(NE.save) : t(NE.create)}
            </SubmitButton>
          </SaveBar>
        ) : null}
      </form>
      {n ? (
        <>
          <SendDialog
            open={confirming}
            onOpenChange={setConfirming}
            values={v}
            size={size.data}
            credentials={can("settings:manage") ? (credentials.data ?? null) : null}
            itemName={itemName}
            onConfirm={send}
          />
          <TestSendDialog
            open={testing}
            onOpenChange={setTesting}
            notificationId={n.id}
            beforeSend={async () => void (await flush())}
          />
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={t(NE.deleteTitle)}
            confirmLabel={t(NE.delete)}
            cancelLabel={t(NE.keep)}
            destructive
            onConfirm={() => remove.attempt(n)}
          />
        </>
      ) : null}
    </>
  );
}

/**
 * Now, or a date and time in the current edition's time zone (the edition the apps show), said
 * with the person's own time beside it.
 */
function Timing({
  value,
  onChange,
  error,
  disabled,
}: {
  value: DraftValues;
  onChange: (p: Partial<DraftValues>) => void;
  error: string | undefined;
  disabled: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const name = useId();
  const mine = browserTimeZone();
  const local = value.sendAt ? toZonedInput(value.sendAt, currentZone(ctx)) : "";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2" role="radiogroup" aria-label={t(NE.timing)}>
        {(["now", "at"] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name={name}
              className="accent-primary"
              checked={value.timing === k}
              disabled={disabled}
              data-testid={`timing-${k}`}
              onChange={() => onChange({ timing: k })}
            />
            {t(k === "now" ? NE.timingNow : NE.timingAt)}
          </label>
        ))}
      </div>
      {value.timing === "at" ? (
        <Field
          label={t(NE.at)}
          help={t(NE.zone, { zone: currentZone(ctx) })}
          error={error}
          className="ms-6"
        >
          <Input
            type="datetime-local"
            className="w-auto"
            value={local}
            disabled={disabled}
            onChange={(e) =>
              onChange({
                sendAt: e.target.value
                  ? (fromZonedInput(e.target.value, currentZone(ctx)) ?? undefined)
                  : undefined,
              })
            }
          />
        </Field>
      ) : null}
      {value.timing === "at" && value.sendAt && mine !== currentZone(ctx) ? (
        <p className="ms-6 text-xs text-muted-foreground">
          {t(NE.yourTime, { when: f.dateTime(value.sendAt, mine), zone: mine })}
        </p>
      ) : null}
    </div>
  );
}

/** A notification past its draft: what was sent, to whom, when, and how it went. */
function NotificationView({ n }: { n: Notification }) {
  const t = useT();
  const f = useFormat();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAppPaths();
  const summary = useAudienceSummary();
  const [locale, setLocale] = useState(ctx.defaultLocale);
  const [cancelling, setCancelling] = useState(false);
  const [testing, setTesting] = useState(false);
  const appName = useAppName(locale);
  const copy = useWrite({
    run: () => api.pushNotifications.create(copyAsDraft(n), { event: n.eventId }),
    done: t(NE.copied),
    after: async (made) => {
      // The list reads again behind the navigation, which does not wait for it.
      void qc.invalidateQueries({ queryKey: notificationKeys.lists(org.id) });
      await navigate({ to: paths.notification(made.id) });
    },
  });
  const cancel = useWrite({
    run: async () => {
      const r = await api.pushNotifications.cancel(n.id, { ifMatch: n.updatedAt });
      qc.setQueryData(notificationKeys.one(org.id, n.id), r);
    },
    done: t(NE.cancelledToast),
  });
  useEffect(() => {
    if (isFinal(n.state)) void qc.invalidateQueries({ queryKey: notificationKeys.lists(org.id) });
  }, [n.state, qc, org.id]);
  const active = n.state === "scheduled" || n.state === "sending";
  const canTest = can("push:send");
  const canCancel = active && can("push:send");
  const canCopy = isFinal(n.state) && can("push:write");
  return (
    <>
      <div className="flex flex-col gap-5">
        {/* The language the preview shows, and what acts on the notification. */}
        <FormBar>
          <LocaleSwitcher
            locales={ctx.locales}
            value={locale}
            onChange={setLocale}
            missing={() => 0}
            label={t(NE.showIn)}
          />
          {canTest || canCancel || canCopy ? (
            <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
              {canTest ? (
                <Button variant="outline" onClick={() => setTesting(true)}>
                  <FlaskConical aria-hidden="true" />
                  {t(NSend.test)}
                </Button>
              ) : null}
              {canCancel ? (
                <Button
                  variant="destructive"
                  onClick={() => setCancelling(true)}
                  data-testid="notification-cancel"
                >
                  <XCircle aria-hidden="true" />
                  {t(NE.cancel)}
                </Button>
              ) : null}
              {canCopy ? (
                <Button
                  variant="outline"
                  onClick={() => copy.mutate()}
                  disabled={copy.isPending}
                  data-testid="notification-copy"
                >
                  <Copy aria-hidden="true" />
                  {t(NE.copy)}
                </Button>
              ) : null}
            </div>
          ) : null}
        </FormBar>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="flex min-w-0 flex-col gap-5">
            {n.state === "scheduled" && n.sendAt ? (
              <Alert tone="info">
                {t(NE.scheduledFor, {
                  when: f.dateTime(n.sendAt, currentZone(ctx)),
                  zone: currentZone(ctx),
                })}
              </Alert>
            ) : null}
            {n.state !== "scheduled" ? <NotificationResults n={n} /> : null}
            <Panel
              title={t(
                n.state === "scheduled" || n.state === "cancelled" ? NE.whatItSays : NE.sentText,
              )}
            >
              <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
                {ctx.locales.map((l) =>
                  n.title?.[l] || n.body?.[l] ? (
                    <div key={l} className="contents">
                      <dt className="pt-0.5 font-mono text-xs text-muted-foreground uppercase">
                        {l}
                      </dt>
                      <dd lang={l} className={cn("min-w-0 break-words")}>
                        <span className="block font-medium">{n.title?.[l]}</span>
                        {n.body?.[l] ? (
                          <span className="block whitespace-pre-line">{n.body[l]}</span>
                        ) : null}
                      </dd>
                    </div>
                  ) : null,
                )}
                <dt className="text-muted-foreground">{t(NE.audienceHeading)}</dt>
                <dd>{summary(n.audience ?? {})}</dd>
              </dl>
            </Panel>
          </div>
          <aside className="flex flex-col gap-4 lg:sticky lg:top-28">
            <NotificationPreview
              title={n.title ?? {}}
              body={n.body ?? {}}
              locale={locale}
              defaultLocale={ctx.defaultLocale}
              locales={ctx.locales}
              appName={appName}
            />
          </aside>
        </div>
      </div>
      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={t(NE.cancelTitle)}
        description={t(n.state === "scheduled" ? NE.cancelScheduled : NE.cancelSending)}
        confirmLabel={t(NE.cancelConfirm)}
        cancelLabel={t(NE.keep)}
        destructive
        onConfirm={() => cancel.attempt()}
      />
      <TestSendDialog open={testing} onOpenChange={setTesting} notificationId={n.id} />
    </>
  );
}
