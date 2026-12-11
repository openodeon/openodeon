/**
 * How a notification did: progress while it sends, then how many phones were
 * targeted, reached, failed or had a token the stores refused, and per install behind a details
 * dialog (`GET …/deliveries`, by status, a page at a time).
 */
import { msg } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Progress,
  Select,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useOrg } from "../../auth/session.tsx";
import { currentZone, useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { progress, type Notification } from "./model.ts";
import { deliveriesQuery } from "./queries.ts";
import { NS } from "./strings.tsx";
import { Loading } from "../../shell/page.tsx";

export const NR = {
  heading: msg("admin.app.notifications.results", "Results"),
  sending: msg("admin.app.notifications.results.sending", "Sending: {done} of {total}"),
  starting: msg("admin.app.notifications.results.starting", "Finding the phones…"),
  targeted: msg("admin.app.notifications.results.targeted", "Targeted"),
  sent: msg("admin.app.notifications.results.sent", "Sent"),
  failed: msg("admin.app.notifications.results.failed", "Failed"),
  invalid: msg("admin.app.notifications.results.invalid", "No longer installed"),
  invalidHelp: msg(
    "admin.app.notifications.results.invalid_help",
    "Apple or Google said the app is gone from these phones; they are not sent to again.",
  ),
  started: msg("admin.app.notifications.results.started", "Started {when}"),
  finished: msg("admin.app.notifications.results.finished", "Finished {when}"),
  error: msg("admin.app.notifications.results.error", "Why it failed: {reason}"),
  details: msg("admin.app.notifications.results.details", "Per phone…"),
  detailsTitle: msg("admin.app.notifications.results.details_title", "Deliveries per phone"),
  detailsBody: msg(
    "admin.app.notifications.results.details_body",
    "Each install of the audience, by its id: phones are anonymous.",
  ),
  allStatuses: msg("admin.app.notifications.results.all_statuses", "All statuses"),
  colInstall: msg("admin.app.notifications.results.col.install", "Install"),
  colPlatform: msg("admin.app.notifications.results.col.platform", "Platform"),
  colLanguage: msg("admin.app.notifications.results.col.language", "Language"),
  colStatus: msg("admin.app.notifications.results.col.status", "Status"),
  colAttempts: msg("admin.app.notifications.results.col.attempts", "Attempts"),
  colAt: msg("admin.app.notifications.results.col.at", "Sent"),
  noDeliveries: msg("admin.app.notifications.results.none", "No delivery here."),
  loadMore: msg("admin.app.notifications.results.load_more", "Load more"),
  status: {
    pending: msg("admin.app.notifications.delivery.pending", "Waiting"),
    in_flight: msg("admin.app.notifications.delivery.in_flight", "Sending"),
    sent: msg("admin.app.notifications.delivery.sent", "Sent"),
    failed: msg("admin.app.notifications.delivery.failed", "Failed"),
    invalid: msg("admin.app.notifications.delivery.invalid", "Not installed"),
    cancelled: msg("admin.app.notifications.delivery.cancelled", "Cancelled"),
  },
};

/** Push error codes in words: what failed and what to do. */
export const PUSH_ERRORS: Record<string, ReturnType<typeof msg>> = {
  push_credentials_missing: msg(
    "admin.app.notifications.error.push_credentials_missing",
    "the platform has no push credential",
  ),
  push_credentials_unreadable: msg(
    "admin.app.notifications.error.push_credentials_unreadable",
    "the platform's push credential must be entered again",
  ),
  interrupted: msg(
    "admin.app.notifications.error.interrupted",
    "the server stopped while sending; these were not sent again so no phone gets it twice",
  ),
  cancelled: msg("admin.app.notifications.error.cancelled", "cancelled before it went out"),
};

const TONE = {
  pending: "neutral",
  in_flight: "info",
  sent: "success",
  failed: "danger",
  invalid: "warning",
  cancelled: "neutral",
} as const;

type Status = keyof typeof TONE;

export function useErrorText() {
  const t = useT();
  return (code: string) => (PUSH_ERRORS[code] ? t(PUSH_ERRORS[code]) : code);
}

export function NotificationResults({ n }: { n: Notification }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const errorText = useErrorText();
  const [details, setDetails] = useState(false);
  const p = progress(n);
  const r = n.results;
  const tiles = [
    { id: "targeted", label: t(NR.targeted), value: r?.targeted },
    { id: "sent", label: t(NR.sent), value: r?.sent },
    { id: "failed", label: t(NR.failed), value: r?.failed },
    { id: "invalid", label: t(NR.invalid), value: r?.invalid, help: t(NR.invalidHelp) },
  ];
  return (
    <section
      className="flex flex-col gap-3"
      aria-labelledby="notification-results"
      data-testid="notification-results"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="notification-results" className="text-base font-semibold">
          {t(NR.heading)}
        </h2>
        {n.state !== "draft" && n.state !== "scheduled" ? (
          <Button size="sm" variant="outline" onClick={() => setDetails(true)}>
            {t(NR.details)}
          </Button>
        ) : null}
      </div>
      {n.state === "sending" ? (
        <div className="flex flex-col gap-1">
          <Progress
            label={t(NR.heading)}
            value={p.total === null ? null : p.done}
            max={Math.max(p.total ?? 1, 1)}
          />
          <span className="text-xs text-muted-foreground tabular-nums" role="status">
            {p.total === null
              ? t(NR.starting)
              : t(NR.sending, { done: f.number(p.done), total: f.number(p.total) })}
          </span>
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.id} className="rounded-md border bg-surface p-3" title={tile.help}>
            <dt className="text-xs text-muted-foreground">{tile.label}</dt>
            <dd className="text-xl font-semibold tabular-nums" data-testid={`result-${tile.id}`}>
              {tile.value === undefined ? "–" : f.number(tile.value)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {[
          n.startedAt ? t(NR.started, { when: f.dateTime(n.startedAt, currentZone(ctx)) }) : null,
          n.finishedAt
            ? t(NR.finished, { when: f.dateTime(n.finishedAt, currentZone(ctx)) })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {n.error ? <Alert tone="danger">{t(NR.error, { reason: errorText(n.error) })}</Alert> : null}
      <Dialog
        open={details}
        onOpenChange={setDetails}
        title={t(NR.detailsTitle)}
        description={t(NR.detailsBody)}
        size="lg"
      >
        {details ? <Deliveries id={n.id} /> : null}
      </Dialog>
    </section>
  );
}

function Deliveries({ id }: { id: string }) {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const ctx = useEventCtx();
  const errorText = useErrorText();
  const { org } = useOrg();
  const [status, setStatus] = useState<Status | "">("");
  const q = useInfiniteQuery(deliveriesQuery(org.id, id, status));
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="flex flex-col gap-3">
      <Select
        aria-label={t(NR.colStatus)}
        value={status}
        onChange={(e) => setStatus(e.target.value as Status | "")}
        className="w-auto self-start"
      >
        <option value="">{t(NR.allStatuses)}</option>
        {(Object.keys(TONE) as Status[]).map((s) => (
          <option key={s} value={s}>
            {t(NR.status[s])}
          </option>
        ))}
      </Select>
      {q.isLoading ? (
        <Loading shape="table" count={4} />
      ) : q.error ? (
        <Alert tone="danger">{errorMessage(t, q.error)}</Alert>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(NR.noDeliveries)}</p>
      ) : (
        <div className="max-h-[55vh] overflow-auto">
          <Table>
            <THead>
              <Tr>
                <Th>{t(NR.colInstall)}</Th>
                <Th>{t(NR.colPlatform)}</Th>
                <Th>{t(NR.colLanguage)}</Th>
                <Th>{t(NR.colStatus)}</Th>
                <Th className="text-end">{t(NR.colAttempts)}</Th>
                <Th>{t(NR.colAt)}</Th>
              </Tr>
            </THead>
            <TBody>
              {rows.map((d) => (
                <Tr key={d.deviceId}>
                  <Td className="font-mono text-xs" title={d.deviceId}>
                    {d.deviceId.slice(0, 8)}
                  </Td>
                  <Td>{t(NS[d.platform])}</Td>
                  <Td>{d.locale ? languageName(d.locale, ui) : "–"}</Td>
                  <Td>
                    <Badge tone={TONE[d.status]}>{t(NR.status[d.status])}</Badge>
                    {d.error ? (
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {errorText(d.error)}
                      </span>
                    ) : null}
                  </Td>
                  <Td className="text-end tabular-nums">{f.number(d.attempts)}</Td>
                  <Td className="text-xs whitespace-nowrap text-muted-foreground">
                    {d.sentAt ? f.time(d.sentAt, currentZone(ctx)) : "–"}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
      {q.hasNextPage ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => void q.fetchNextPage()}
          disabled={q.isFetchingNextPage}
        >
          {t(NR.loadMore)}
        </Button>
      ) : null}
    </div>
  );
}
