/**
 * Sending is deliberate (decision 13): the confirmation restates the text in the default language,
 * how many phones it reaches and when, and names what is missing (translations, a platform's
 * credential) before the person commits. A test goes to one install by its id first.
 */
import { msg } from "@openodeon/i18n";
import type { PushAudienceSize, PushCredentials, PushTestResult } from "@openodeon/sdk";
import { Alert, Badge, Button, ConfirmDialog, Dialog, Field, Input } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api } from "../../api/client.ts";
import { currentZone, useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useAppPaths } from "../shell/paths.ts";
import { credentialGaps, missingTranslations, type DraftValues } from "./model.ts";
import { NS, useAudienceSummary } from "./strings.tsx";

export const NSend = {
  sendNow: msg("admin.app.notifications.send_now", "Send now…"),
  schedule: msg("admin.app.notifications.schedule", "Schedule…"),
  sendTitle: msg("admin.app.notifications.send.title", "Send this notification now?"),
  scheduleTitle: msg("admin.app.notifications.schedule.title", "Schedule this notification?"),
  sendBody: msg(
    "admin.app.notifications.send.body",
    "It goes out at once and cannot be taken back from phones that got it.",
  ),
  scheduleBody: msg(
    "admin.app.notifications.schedule.body",
    "It goes out by itself at this time. Until then you can cancel it, but not change it.",
  ),
  text: msg("admin.app.notifications.send.text", "Text in {language}"),
  audience: msg("admin.app.notifications.send.audience", "Audience"),
  audienceLine: msg(
    "admin.app.notifications.send.audience_line",
    "{phones} now: {ios} on iOS, {android} on Android.",
  ),
  when: msg("admin.app.notifications.send.when", "When"),
  whenNow: msg("admin.app.notifications.send.when_now", "Now"),
  whenAt: msg("admin.app.notifications.send.when_at", "{when} ({zone})"),
  missing: msg("admin.app.notifications.send.missing", "Before you go on"),
  missingText: msg(
    "admin.app.notifications.send.missing_text",
    "No {language} {parts}: phones in {language} get the {source} text.",
  ),
  partTitle: msg("admin.app.notifications.send.part_title", "title"),
  partBody: msg("admin.app.notifications.send.part_body", "message"),
  partBoth: msg("admin.app.notifications.send.part_both", "title or message"),
  noCredential: msg(
    "admin.app.notifications.send.no_credential",
    "{platform} has no push credential: {phones} on {platform} get nothing.",
  ),
  noCredentialCount: msg(
    "admin.app.notifications.send.no_credential_count",
    "{platform} has no push credential: phones on {platform} get nothing.",
  ),
  unreadableCredential: msg(
    "admin.app.notifications.send.unreadable_credential",
    "{platform}'s push credential must be entered again: {phones} on {platform} get nothing.",
  ),
  credentialsUnknown: msg(
    "admin.app.notifications.send.credentials_unknown",
    "Your role cannot see the push credentials, so whether both platforms can be reached was not checked.",
  ),
  setUpCredentials: msg(
    "admin.app.notifications.send.set_up_credentials",
    "Open the push settings",
  ),
  nobody: msg(
    "admin.app.notifications.send.nobody",
    "No phone matches the audience now: nothing would be sent.",
  ),
  confirmSend: msg(
    "admin.app.notifications.send.confirm",
    "{count, plural, one {Send to # phone} other {Send to # phones}}",
  ),
  confirmSchedule: msg("admin.app.notifications.schedule.confirm", "Schedule"),
  cancel: msg("admin.app.notifications.cancel_dialog", "Not now"),
  test: msg("admin.app.notifications.test", "Send a test…"),
  testTitle: msg("admin.app.notifications.test.title", "Send a test to one phone"),
  testBody: msg(
    "admin.app.notifications.test.body",
    "The current text goes to one install now, marked as a test. It is not counted in the results.",
  ),
  deviceId: msg("admin.app.notifications.test.device_id", "Install id"),
  deviceHelp: msg(
    "admin.app.notifications.test.device_help",
    "The id the app got when it registered on that phone. The admin cannot list installs yet, so copy it from the phone or ask whoever built the app.",
  ),
  deviceInvalid: msg(
    "admin.app.notifications.test.device_invalid",
    "An install id looks like 0b6f6c1e-7d43-4b4a-9a55-3c1f8c2d9e10.",
  ),
  recent: msg("admin.app.notifications.test.recent", "Used before on this computer"),
  testSend: msg("admin.app.notifications.test.send", "Send the test"),
  testSending: msg("admin.app.notifications.test.sending", "Sending…"),
  testResult: {
    sent: msg("admin.app.notifications.test.result.sent", "Sent, with the {language} text."),
    invalid: msg(
      "admin.app.notifications.test.result.invalid",
      "Apple or Google refused this phone's token: the app has to register again.",
    ),
    retry: msg(
      "admin.app.notifications.test.result.retry",
      "Apple or Google did not answer in time. Try again in a moment.",
    ),
    failed: msg("admin.app.notifications.test.result.failed", "Not sent: {error}."),
  },
  close: msg("admin.app.notifications.test.close", "Close"),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function SendDialog({
  open,
  onOpenChange,
  values,
  size,
  credentials,
  itemName,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  values: DraftValues;
  size: PushAudienceSize | undefined;
  /** Null: the role cannot read them. */
  credentials: PushCredentials | null;
  itemName: string | undefined;
  onConfirm: () => Promise<unknown>;
}) {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const ctx = useEventCtx();
  const paths = useAppPaths();
  const summary = useAudienceSummary();
  const now = values.timing === "now";
  const missing = missingTranslations(values, ctx.locales, ctx.defaultLocale);
  const gaps = credentialGaps(values.audience, credentials, size ?? null);
  const lang = (l: string) => languageName(l, ui);
  const phones = (n: number) => t(NS.phones, { count: n });
  const title = values.title[ctx.defaultLocale] ?? "";
  const body = values.body[ctx.defaultLocale] ?? "";
  const warnings: string[] = [];
  if (size && size.total === 0) warnings.push(t(NSend.nobody));
  for (const m of missing) {
    const parts = m.title && m.body ? NSend.partBoth : m.title ? NSend.partTitle : NSend.partBody;
    warnings.push(
      t(NSend.missingText, {
        language: lang(m.locale),
        parts: t(parts),
        source: lang(ctx.defaultLocale),
      }),
    );
  }
  for (const g of gaps ?? []) {
    const platform = t(NS[g.platform]);
    warnings.push(
      g.unreadable
        ? t(NSend.unreadableCredential, { platform, phones: phones(g.phones ?? 0) })
        : g.phones === null
          ? t(NSend.noCredentialCount, { platform })
          : t(NSend.noCredential, { platform, phones: phones(g.phones) }),
    );
  }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(now ? NSend.sendTitle : NSend.scheduleTitle)}
      description={t(now ? NSend.sendBody : NSend.scheduleBody)}
      confirmLabel={
        now ? t(NSend.confirmSend, { count: size?.total ?? 0 }) : t(NSend.confirmSchedule)
      }
      cancelLabel={t(NSend.cancel)}
      onConfirm={onConfirm}
    >
      <div className="flex flex-col gap-3 text-sm" data-testid="send-confirmation">
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">
            {t(NSend.text, { language: lang(ctx.defaultLocale) })}
          </p>
          <div className="rounded-md border bg-muted/50 p-2.5" lang={ctx.defaultLocale}>
            <p className="font-semibold break-words">{title}</p>
            {body ? <p className="whitespace-pre-line break-words">{body}</p> : null}
          </div>
        </div>
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1.5">
          <dt className="text-muted-foreground">{t(NSend.audience)}</dt>
          <dd>
            <span className="block">{summary(values.audience, itemName)}</span>
            {size ? (
              <span className="block font-medium tabular-nums">
                {t(NSend.audienceLine, {
                  phones: phones(size.total),
                  ios: f.number(size.platforms.ios),
                  android: f.number(size.platforms.android),
                })}
              </span>
            ) : null}
          </dd>
          <dt className="text-muted-foreground">{t(NSend.when)}</dt>
          <dd className="font-medium">
            {now || !values.sendAt
              ? t(NSend.whenNow)
              : t(NSend.whenAt, {
                  when: f.dateTime(values.sendAt, currentZone(ctx)),
                  zone: currentZone(ctx),
                })}
          </dd>
        </dl>
        {warnings.length ? (
          <Alert tone="warning" title={t(NSend.missing)}>
            <ul className="list-disc ps-4" data-testid="send-warnings">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
            {gaps?.length ? (
              <Link to={paths.pushSettings} className="mt-1 inline-block ui-link">
                {t(NSend.setUpCredentials)}
              </Link>
            ) : null}
          </Alert>
        ) : null}
        {credentials === null ? (
          <p className="text-xs text-muted-foreground">{t(NSend.credentialsUnknown)}</p>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}

const recentKey = (eventId: string) => `odeon.push.test-devices.${eventId}`;

function readRecent(eventId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey(eventId)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

function keepRecent(eventId: string, id: string) {
  try {
    const next = [id, ...readRecent(eventId).filter((x) => x !== id)].slice(0, 5);
    localStorage.setItem(recentKey(eventId), JSON.stringify(next));
  } catch {
    // Without storage the ids are only not remembered.
  }
}

export function TestSendDialog({
  open,
  onOpenChange,
  notificationId,
  beforeSend,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notificationId: string;
  /** Saves pending edits first, so the test carries the text on screen. */
  beforeSend?: () => Promise<void>;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const { event } = useEventCtx();
  const [deviceId, setDeviceId] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PushTestResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const recent = open ? readRecent(event.id) : [];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = deviceId.trim();
    if (!UUID.test(id)) return setInvalid(true);
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      await beforeSend?.();
      const r = await api.pushNotifications.test(notificationId, { deviceId: id });
      keepRecent(event.id, id);
      setResult(r);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setResult(null);
          setError(null);
        }
      }}
      title={t(NSend.testTitle)}
      description={t(NSend.testBody)}
    >
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <Field
          label={t(NSend.deviceId)}
          help={t(NSend.deviceHelp)}
          error={invalid ? t(NSend.deviceInvalid) : undefined}
        >
          <Input
            value={deviceId}
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => (setDeviceId(e.target.value), setInvalid(false))}
          />
        </Field>
        {recent.length ? (
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">{t(NSend.recent)}</p>
            <ul className="flex flex-wrap gap-1.5">
              {recent.map((id) => (
                <li key={id}>
                  <button type="button" onClick={() => setDeviceId(id)}>
                    <Badge className="font-mono hover:bg-accent">{id.slice(0, 8)}…</Badge>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {result ? (
          <Alert tone={result.status === "sent" ? "success" : "warning"}>
            {result.status === "sent"
              ? t(NSend.testResult.sent, { language: languageName(result.locale, ui) })
              : result.status === "failed"
                ? t(NSend.testResult.failed, { error: result.error ?? "" })
                : t(NSend.testResult[result.status])}
          </Alert>
        ) : null}
        {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t(NSend.close)}
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? t(NSend.testSending) : t(NSend.testSend)}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
