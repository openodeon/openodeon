/**
 * The event's push notifications: newest first, searched by title on the server (`q`), filtered by
 * state, with when each goes or went out in the current edition's time zone and how it did. The
 * list is read again every few seconds while one is sending.
 */
import { msg } from "@openodeon/i18n";
import {
  Alert,
  Button,
  EmptyState,
  Input,
  Select,
  Spinner,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BellRing, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useOrg } from "../../auth/session.tsx";
import { currentZone, pickText, useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { DL } from "../../lists/data-list.tsx";
import { useDebounced } from "../../lists/debounce.ts";
import { FilterBar, PageHeader, PrimaryActionButton, useDocumentTitle } from "../../shell/page.tsx";
import { useAppPaths } from "../shell/paths.ts";
import type { Notification } from "./model.ts";
import { notificationsQuery } from "./queries.ts";
import { NotificationStateBadge, NS, useAudienceSummary } from "./strings.tsx";

export const NL = {
  new: msg("admin.app.notifications.new", "New notification"),
  allStates: msg("admin.app.notifications.all_states", "All states"),
  colTitle: msg("admin.app.notifications.col.title", "Notification"),
  colState: msg("admin.app.notifications.col.state", "State"),
  colWhen: msg("admin.app.notifications.col.when", "Sends"),
  colResults: msg("admin.app.notifications.col.results", "Results"),
  proposed: msg("admin.app.notifications.proposed", "Proposed for {when}"),
  noTime: msg("admin.app.notifications.no_time", "When it is sent"),
  results: msg(
    "admin.app.notifications.results_line",
    "{sent} sent · {failed} failed · {invalid} gone",
  ),
  targeted: msg("admin.app.notifications.targeted", "of {count}"),
  empty: msg("admin.app.notifications.empty", "No notification yet."),
  emptyHint: msg(
    "admin.app.notifications.empty_hint",
    "Write one here, or ask an AI agent to draft it: it waits here for a person to send.",
  ),
  zone: msg("admin.app.notifications.zone", "Times in {zone}."),
};

const STATES = ["draft", "scheduled", "sending", "sent", "failed", "cancelled"] as const;

export function NotificationsScreen() {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAppPaths();
  const summary = useAudienceSummary();
  useDocumentTitle(t(NS.title));
  const [query, setQuery] = useState("");
  const [state, setState] = useState("");
  const search = useDebounced(query.trim());
  const params = {
    event: ctx.event.id,
    sort: "-createdAt" as const,
    ...(search ? { q: search } : {}),
    ...(state ? { state: state as Notification["state"] } : {}),
  };
  const q = useInfiniteQuery({
    ...notificationsQuery(org.id, params),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.pages.some((p) => p.items.some((n) => n.state === "sending"))
        ? 3000
        : false,
  });
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const locales = [ctx.defaultLocale, ...ctx.locales];
  const searching = q.isFetching && !q.isFetchingNextPage && q.isPlaceholderData;
  const when = (n: Notification) => {
    if (n.state === "sent" || n.state === "failed" || n.state === "sending")
      return n.startedAt ?? n.sendAt;
    return n.sendAt;
  };
  return (
    <>
      <PageHeader
        title={t(NS.title)}
        primaryAction={
          can("push:write") ? (
            <PrimaryActionButton asChild>
              <Link to={paths.notification("new")} data-testid="notification-new">
                <Plus aria-hidden="true" />
                <span>{t(NL.new)}</span>
              </Link>
            </PrimaryActionButton>
          ) : null
        }
      />
      <div className="flex flex-col gap-3">
        <FilterBar className="flex flex-wrap items-end gap-2">
          <label className="relative max-w-sm min-w-48 flex-1">
            <span className="sr-only">{t(DL.search)}</span>
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(DL.search)}
              className="ps-8"
              aria-busy={searching}
            />
            {searching ? (
              <span className="pointer-events-none absolute end-8 top-1/2 -translate-y-1/2">
                <Spinner label={t(DL.searching)} />
              </span>
            ) : null}
          </label>
          <Select
            aria-label={t(NL.colState)}
            value={state}
            onChange={(e) => setState(e.target.value)}
            className="w-auto"
          >
            <option value="">{t(NL.allStates)}</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {t(NS.state[s])}
              </option>
            ))}
          </Select>
          <span className="self-center text-xs text-muted-foreground max-md:hidden">
            {t(NL.zone, { zone: currentZone(ctx) })}
          </span>
        </FilterBar>
        {q.isLoading ? (
          <div className="flex justify-center p-8">
            <Spinner />
          </div>
        ) : q.error ? (
          <Alert
            tone="danger"
            action={
              <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
                {t(DL.retry)}
              </Button>
            }
          >
            {errorMessage(t, q.error)}
          </Alert>
        ) : items.length === 0 && (search || state) ? (
          <EmptyState
            icon={<Search />}
            title={search ? t(DL.noSearchMatch, { query: search }) : t(DL.noMatch)}
          />
        ) : items.length === 0 ? (
          <EmptyState icon={<BellRing />} title={t(NL.empty)} description={t(NL.emptyHint)} />
        ) : (
          <>
            <Table>
              <THead>
                <Tr>
                  <Th>{t(NL.colTitle)}</Th>
                  <Th>{t(NL.colState)}</Th>
                  <Th>{t(NL.colWhen)}</Th>
                  <Th className="hidden lg:table-cell">{t(NL.colResults)}</Th>
                  <Th className="hidden md:table-cell">{t(DL.updated)}</Th>
                </Tr>
              </THead>
              <TBody>
                {items.map((n) => {
                  const at = when(n);
                  const title = pickText(n.title, locales) || t(NS.untitled);
                  return (
                    <Tr key={n.id} data-testid="notification-row">
                      <Td className="max-w-96 min-w-48">
                        <Link
                          to={paths.notification(n.id)}
                          className="line-clamp-1 font-medium text-foreground underline-offset-4 hover:underline"
                        >
                          {title}
                        </Link>
                        <span className="line-clamp-1 text-xs text-muted-foreground">
                          {summary(n.audience ?? {})}
                        </span>
                      </Td>
                      <Td>
                        <NotificationStateBadge state={n.state} />
                      </Td>
                      <Td className="whitespace-nowrap">
                        {at ? (
                          <time
                            dateTime={at}
                            className={n.state === "draft" ? "text-muted-foreground" : undefined}
                          >
                            {n.state === "draft"
                              ? t(NL.proposed, { when: f.dateTime(at, currentZone(ctx)) })
                              : f.dateTime(at, currentZone(ctx))}
                          </time>
                        ) : (
                          <span className="text-muted-foreground">{t(NL.noTime)}</span>
                        )}
                      </Td>
                      <Td className="hidden text-sm whitespace-nowrap tabular-nums lg:table-cell">
                        {n.results ? (
                          <>
                            {t(NL.results, {
                              sent: f.number(n.results.sent),
                              failed: f.number(n.results.failed),
                              invalid: f.number(n.results.invalid),
                            })}
                            {n.results.targeted !== undefined ? (
                              <span className="text-muted-foreground">
                                {" "}
                                {t(NL.targeted, { count: f.number(n.results.targeted) })}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-muted-foreground">–</span>
                        )}
                      </Td>
                      <Td className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                        <time dateTime={n.updatedAt} title={f.dateTime(n.updatedAt)}>
                          {f.relative(n.updatedAt)}
                        </time>
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <span role="status">{t(DL.shown, { count: items.length })}</span>
              {q.hasNextPage ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void q.fetchNextPage()}
                  disabled={q.isFetchingNextPage}
                >
                  {t(DL.loadMore)}
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </>
  );
}
