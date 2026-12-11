/**
 * One check-in list, read with `checkin:scan`: what it admits and when, how many got in of how many
 * in all and per type, its latest scans with undo, and a ticket checked in by hand after finding
 * its order (a role that reads orders). Counts and scans are read again every few seconds while
 * the list is open now. Staff with `tickets:write` edit it, and delete one that is not a session's
 * own and has no scans.
 */
import type { CheckInCounts, CheckInScan, TicketTypeResource } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Input,
  Progress,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Pencil, ScanLine, Search, Trash2, Undo2, UserCheck } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { pickText, useEventCtx } from "../content/context.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { useDebounced } from "../lists/debounce.ts";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  useDocumentTitle,
} from "../shell/page.tsx";
import { NotFoundPage } from "../routes/not-found.tsx";
import { useTicketPaths } from "./paths.ts";
import { allTypesQuery, checkInCountsQuery, checkInKeys, checkInListQuery } from "./queries.ts";
import {
  CheckInForbidden,
  CI,
  ListDialog,
  LIVE_MS,
  OutcomeAlert,
  ownWindow,
  UndoScan,
  useAdmit,
  useAdmitsText,
  useDeviceText,
  useListName,
  useListViews,
  useWindow,
  WindowBadge,
} from "./checkin.tsx";

/** One list: what it admits, its counts per type, its scans, and a ticket checked in by hand. */
export function CheckInListScreen({ listId }: { listId: string }) {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(CI.title));
  if (!can("checkin:scan")) return <CheckInForbidden />;
  return <OneList listId={listId} />;
}

function OneList({ listId }: { listId: string }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const navigate = useNavigate();
  const listName = useListName();
  const admitsText = useAdmitsText();
  const win = useWindow();
  const { views, isLoading, error, refetch } = useListViews();
  const record = useQuery(checkInListQuery(org.id, listId));
  const types = useQuery(allTypesQuery(org.id, ctx.edition!.id));
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [admitting, setAdmitting] = useState(false);
  const view = views.find((v) => v.id === listId);
  const name = view ? listName(view.live) : "";
  useDocumentTitle(name || t(CI.title));
  const remove = useWrite({
    run: () => api.checkinLists.delete(listId, { ifMatch: record.data!.updatedAt }),
    done: t(CI.removed),
    invalidates: [checkInKeys.all(org.id)],
    after: () => navigate({ to: paths.checkIn }),
  });
  const back = { to: paths.checkIn, label: t(CI.title) };
  if (isLoading) return <Loading shape="form" />;
  if (error) return <LoadError error={error} retry={refetch} />;
  if (!view) return <NotFoundPage />;
  const live = view.live;
  const open = win.state(live) === "open";
  const canWrite = can("tickets:write");
  const typeNames = (live.typeShortIds ?? []).map(
    (sid) => pickText(types.data?.find((x) => x.shortId === sid)?.name, ctx.locales) ?? `#${sid}`, // i18n-ignore: a type's number when its name is not loaded
  );
  return (
    <>
      <PageHeader
        back={back}
        title={name}
        badge={
          <span className="flex flex-wrap items-center gap-1">
            <WindowBadge state={win.state(live)} />
            {live.automatic ? (
              <Badge tone="neutral">{t(live.sessionId ? CI.automatic : CI.automaticEdition)}</Badge>
            ) : null}
            {live.fastMode ? <Badge tone="warning">{t(CI.fast)}</Badge> : null}
          </span>
        }
        primaryAction={
          <PrimaryActionButton onClick={() => setAdmitting(true)}>
            <UserCheck aria-hidden="true" />
            <span>{t(CI.admitAction)}</span>
          </PrimaryActionButton>
        }
        actions={
          canWrite && record.data ? (
            <>
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" />
                {t(CI.edit)}
              </Button>
              {!live.automatic ? (
                <Button variant="ghost" onClick={() => setRemoving(true)}>
                  <Trash2 aria-hidden="true" />
                  {t(CI.remove)}
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
      <div className="flex max-w-5xl min-w-0 flex-col gap-8">
        <section aria-labelledby="checkin-facts" className="flex flex-col gap-2">
          <h2 id="checkin-facts" className="text-base font-semibold">
            {t(CI.facts)}
          </h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-lg border bg-surface p-4 text-sm sm:grid-cols-[max-content_1fr]">
            <dt className="text-muted-foreground">{t(CI.colAdmits)}</dt>
            <dd>
              {admitsText(live)}
              {live.sessionId && can("orders:read") ? (
                <>
                  {" · "}
                  <Link
                    to={paths.orders}
                    search={{ session: live.sessionId } as never}
                    className="underline-offset-4 hover:underline"
                  >
                    {t(CI.sessionOrders)}
                  </Link>
                </>
              ) : null}
            </dd>
            <dt className="text-muted-foreground">{t(CI.types)}</dt>
            <dd>{typeNames.length ? typeNames.join(", ") : t(CI.allTypes)}</dd>
            <dt className="text-muted-foreground">{t(CI.window)}</dt>
            <dd>
              {win.text(live)}
              {ownWindow(view) ? null : ` (${t(CI.windowDefault)})`}
            </dd>
            <dt className="text-muted-foreground">{t(CI.fastMode)}</dt>
            <dd className="flex flex-col gap-1">
              <span>{t(live.fastMode ? CI.on : CI.off)}</span>
              <span className="text-xs text-muted-foreground">{t(CI.fastHelp)}</span>
            </dd>
          </dl>
        </section>
        <CountsCard listId={listId} live={open} types={types.data ?? []} />
        <ScansCard listId={listId} live={open} types={types.data ?? []} />
      </div>
      {record.data ? (
        <ListDialog list={editing ? record.data : null} onClose={() => setEditing(false)} />
      ) : null}
      <ConfirmDialog
        open={removing}
        onOpenChange={(o) => !o && setRemoving(false)}
        title={t(CI.removeTitle, { name })}
        description={t(CI.removeBody)}
        confirmLabel={t(CI.remove)}
        cancelLabel={t(CI.cancel)}
        destructive
        onConfirm={() => remove.attempt()}
      />
      {admitting ? <FindAndAdmit listId={listId} onClose={() => setAdmitting(false)} /> : null}
    </>
  );
}

/** How many got in, of how many, in all and per type. */
function CountsCard({
  listId,
  live,
  types,
}: {
  listId: string;
  live: boolean;
  types: readonly TicketTypeResource[];
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const q = useQuery({
    ...checkInCountsQuery(org.id, listId),
    refetchInterval: live ? LIVE_MS : false,
  });
  const c: CheckInCounts | undefined = q.data;
  const typeName = (id: string) =>
    pickText(types.find((x) => x.id === id)?.name, ctx.locales) ?? "";
  return (
    <section aria-labelledby="checkin-counts" className="flex flex-col gap-2">
      <h2 id="checkin-counts" className="text-base font-semibold">
        {t(CI.counts)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(CI.countsHelp)}</p>
      {q.isLoading ? (
        <Loading shape="table" count={3} />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : c ? (
        <>
          <Table>
            <THead>
              <Tr>
                <Th>{t(CI.colType)}</Th>
                <Th className="text-end">{t(CI.colAdmitted)}</Th>
                <Th className="text-end">{t(CI.colExpected)}</Th>
                <Th className="w-40">
                  <span className="sr-only">{t(CI.counts)}</span>
                </Th>
              </Tr>
            </THead>
            <TBody>
              {[
                { key: "all", name: t(CI.total), admitted: c.admitted, expected: c.expected },
                ...c.types.map((x) => ({
                  key: x.ticketTypeId,
                  name: typeName(x.ticketTypeId),
                  admitted: x.admitted,
                  expected: x.expected,
                })),
              ].map((row) => (
                <Tr key={row.key}>
                  <Td className={row.key === "all" ? "font-semibold" : "font-medium"}>
                    {row.name}
                  </Td>
                  <Td className="text-end tabular-nums">{f.number(row.admitted)}</Td>
                  <Td className="text-end tabular-nums">{f.number(row.expected)}</Td>
                  <Td>
                    <Progress
                      value={row.admitted}
                      max={Math.max(row.expected, 1)}
                      label={t(CI.inLabel, {
                        name: row.name,
                        admitted: f.number(row.admitted),
                        expected: f.number(row.expected),
                      })}
                    />
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            {t(CI.updated, { time: f.time(new Date(q.dataUpdatedAt).toISOString(), ctx.timeZone) })}
          </p>
        </>
      ) : null}
    </section>
  );
}

/** The list's latest scans, with undo. */
function ScansCard({
  listId,
  live,
  types,
}: {
  listId: string;
  live: boolean;
  types: readonly TicketTypeResource[];
}) {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const deviceText = useDeviceText();
  const params = { edition: ctx.edition!.id, list: listId, limit: "100" };
  const q = useQuery({
    queryKey: checkInKeys.scans(org.id, ctx.edition!.id, params),
    queryFn: () => api.checkin.scans(params),
    refetchInterval: live ? LIVE_MS : false,
  });
  const [undoing, setUndoing] = useState<CheckInScan | null>(null);
  const typeName = (id: string) =>
    pickText(types.find((x) => x.id === id)?.name, ctx.locales) ?? "";
  const orders = can("orders:read");
  return (
    <section aria-labelledby="checkin-scans" className="flex flex-col gap-2">
      <h2 id="checkin-scans" className="text-base font-semibold">
        {t(CI.scans)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(CI.scansHelp)}</p>
      {q.isLoading ? (
        <Loading shape="table" count={3} />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState icon={<ScanLine aria-hidden="true" />} title={t(CI.noScans)} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(CI.colWhen)}</Th>
              <Th>{t(CI.colTicket)}</Th>
              <Th>{t(CI.colOrder)}</Th>
              <Th>{t(CI.colDevice)}</Th>
              <Th className="w-0">
                <span className="sr-only">{t(CI.undo)}</span>
              </Th>
            </Tr>
          </THead>
          <TBody>
            {q.data.items.map((s) => (
              <Tr key={s.id} className={s.undoneAt ? "text-muted-foreground" : undefined}>
                <Td className="text-sm whitespace-nowrap">
                  <span className="flex flex-col items-start gap-1">
                    <span className={s.undoneAt ? "line-through" : undefined}>
                      {f.dateTime(s.scannedAt, ctx.timeZone)}
                    </span>
                    {s.offline ? (
                      <Badge
                        tone="neutral"
                        title={t(CI.offlineHelp, { time: f.dateTime(s.receivedAt, ctx.timeZone) })}
                      >
                        {t(CI.offline)}
                      </Badge>
                    ) : null}
                    {s.undoneAt ? <Badge tone="warning">{t(CI.undone)}</Badge> : null}
                  </span>
                </Td>
                <Td className="text-sm">
                  <span className="flex flex-col">
                    <span className="font-medium">{typeName(s.ticketTypeId)}</span>
                    {s.holderName ? (
                      <span className="text-xs text-muted-foreground">{s.holderName}</span>
                    ) : null}
                  </span>
                </Td>
                <Td className="font-mono text-sm">
                  {orders ? (
                    <Link to={paths.order(s.orderId)} className="hover:underline">
                      {s.orderCode}
                    </Link>
                  ) : (
                    s.orderCode
                  )}
                </Td>
                <Td className="text-sm">{deviceText(s)}</Td>
                <Td className="text-end">
                  {s.undoneAt ? null : (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t(CI.undoOf, {
                        ticket: typeName(s.ticketTypeId),
                        time: f.dateTime(s.scannedAt, ctx.timeZone),
                      })}
                      onClick={() => setUndoing(s)}
                    >
                      <Undo2 aria-hidden="true" />
                      {t(CI.undo)}
                    </Button>
                  )}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <UndoScan scan={undoing} onClose={() => setUndoing(null)} />
    </section>
  );
}

/**
 * "Check in a ticket" from a list: find its tickets (`GET /checkin/lists/{id}/search`), then check
 * one in. A member who reads orders finds them by a holder's or buyer's name or the order code; one
 * who only checks in (door staff) by the order code the buyer shows, and sees no names.
 */
function FindAndAdmit({ listId, onClose }: { listId: string; onClose: () => void }) {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const { locale } = useI18n();
  const [text, setText] = useState("");
  const typed = useDebounced(text.trim());
  const names = can("orders:read");
  const params = { q: typed, locale };
  const found = useQuery({
    queryKey: checkInKeys.search(org.id, listId, params),
    queryFn: () => api.checkin.listSearch(listId, params),
    enabled: typed.length >= 2,
  });
  const { write, result, clear } = useAdmit(() => void found.refetch());
  const label = t(names ? CI.findOrder : CI.findByCode);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !write.isPending && onClose()}
      title={t(CI.admitTitle)}
      description={t(CI.admitBody)}
      size="lg"
    >
      <div className="flex flex-col gap-4">
        {names ? null : <p className="text-sm text-muted-foreground">{t(CI.noOrderRead)}</p>}
        <label className="relative">
          <span className="sr-only">{label}</span>
          <Search
            className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            autoFocus
            value={text}
            placeholder={label}
            className="ps-8"
            maxLength={100}
            onChange={(e) => {
              setText(e.target.value);
              clear();
            }}
          />
        </label>
        {typed.length >= 2 ? (
          found.isLoading ? (
            <Loading shape="table" count={3} />
          ) : found.error ? (
            <Alert tone="danger">{errorMessage(t, found.error)}</Alert>
          ) : found.data?.items.length ? (
            <ul className="flex flex-col divide-y rounded-lg border">
              {found.data.items.map((x) => {
                const first = x.scans[0];
                const name = [x.typeName, x.holderName, x.orderCode].filter(Boolean).join(" · ");
                return (
                  <li key={x.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="flex min-w-0 flex-col text-sm">
                      <span className="font-medium">{name}</span>
                      {x.state !== "valid" ? (
                        <span className="text-xs text-destructive">
                          {t(x.state === "cancelled" ? CI.oCancelled : CI.oBlocked)}
                        </span>
                      ) : first ? (
                        <span className="text-xs text-muted-foreground">
                          {t(CI.checkedInAt, { time: f.dateTime(first.at, ctx.timeZone) })}
                        </span>
                      ) : null}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={write.isPending}
                      aria-label={t(CI.admitTicketOf, { name })}
                      onClick={() => {
                        clear();
                        write.mutate({ listId, ticketId: x.id });
                      }}
                    >
                      {t(CI.admitTicket)}
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t(CI.noOrderFound)}</p>
          )
        ) : null}
        {result ? <OutcomeAlert result={result} /> : null}
        {write.error ? <Alert tone="danger">{errorMessage(t, write.error)}</Alert> : null}
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose} disabled={write.isPending}>
            {t(CI.close)}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
