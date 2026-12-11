/**
 * An edition's orders (C, K2), newest first, read with `orders:read`. The search finds an order by
 * its code, or by text in the buyer's address or name or a holder's name; the filters narrow by
 * state (the stored ones, and refunded, part refunded, disputed and needing a review, which the
 * money and the flags say), session, ticket type, the days it was made and whether it is a test.
 * They are in the address, so a session's page links to its orders. A page holds 50 orders and
 * "Load more" follows the cursor.
 *
 * Disputes and reviews show in words beside the state, and the filter finds them: they are what
 * someone has to look at.
 */
import { msg } from "@openodeon/i18n";
import { ORDER_LIST_STATES, type OrderListState } from "@openodeon/schema";
import type { Order } from "@openodeon/sdk";
import {
  Alert,
  Button,
  EmptyState,
  Field,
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
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Download, Plus, Receipt, Search, ShieldX } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { pickText, useEventCtx } from "../content/context.tsx";
import { dayStart } from "../audience/forms/submissions-shared.tsx";
import type { FieldDesc } from "../forms/describe.ts";
import { RelationWidget } from "../forms/widgets/relations.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { useDebounced } from "../lists/debounce.ts";
import {
  FilterBar,
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  StatePanel,
  useDocumentTitle,
} from "../shell/page.tsx";
import { saveResponse } from "./files.ts";
import { OR, OrderFlags, OrderStateBadge, useSourceText } from "./order-parts.tsx";
import { useTicketPaths } from "./paths.ts";
import { allTypesQuery, orderKeys } from "./queries.ts";
import { NeedsSettings, useMoney, useTicketSettings } from "./shared.tsx";

export const OL = {
  intro: msg(
    "admin.tickets.orders.intro",
    "Every order of the edition, newest first: what buyers hold, pay and paid, and what staff made.",
  ),
  search: msg("admin.tickets.orders.search", "Code, email or name"),
  state: msg("admin.tickets.orders.filter.state", "State"),
  anyState: msg("admin.tickets.orders.filter.any_state", "Any state"),
  session: msg("admin.tickets.orders.filter.session", "Session"),
  type: msg("admin.tickets.orders.filter.type", "Ticket type"),
  anyType: msg("admin.tickets.orders.filter.any_type", "Any type"),
  from: msg("admin.tickets.orders.filter.from", "Made from"),
  to: msg("admin.tickets.orders.filter.to", "Made until"),
  test: msg("admin.tickets.orders.filter.test", "Test orders"),
  testBoth: msg("admin.tickets.orders.filter.test_both", "With test orders"),
  testNo: msg("admin.tickets.orders.filter.test_no", "Without test orders"),
  testOnly: msg("admin.tickets.orders.filter.test_only", "Only test orders"),
  clear: msg("admin.tickets.orders.filter.clear", "Clear filters"),
  colCode: msg("admin.tickets.orders.column.code", "Order"),
  colBuyer: msg("admin.tickets.orders.column.buyer", "Buyer"),
  colState: msg("admin.tickets.orders.column.state", "State"),
  colTotal: msg("admin.tickets.orders.column.total", "Total"),
  colTickets: msg("admin.tickets.orders.column.tickets", "Valid tickets"),
  colMade: msg("admin.tickets.orders.column.made", "Made"),
  refundedOf: msg("admin.tickets.orders.refunded_of", "{amount} refunded"),
  none: msg(
    "admin.tickets.orders.none",
    "No order yet. Orders come from the checkout once sales are open, or from staff with New order.",
  ),
  noMatch: msg("admin.tickets.orders.no_match", "No order matches these filters."),
  loadMore: msg("admin.list.load_more", "Load more"),
  loading: msg("admin.ui.loading", "Loading…"),
  newOrder: msg("admin.tickets.orders.new", "New order"),
  export: msg("admin.tickets.orders.export", "Export CSV"),
  exportHelp: msg(
    "admin.tickets.orders.export_help",
    "Every order of the edition but test orders, whatever the filters.",
  ),
  forbidden: msg(
    "admin.tickets.orders.forbidden",
    "Your role does not let you see orders: they hold the buyers' names and addresses.",
  ),
  stateHeld: msg("admin.tickets.orders.filter.held", "Held, not paid yet"),
};

/** The words of each state the filter takes. */
const STATE_WORDS: Record<OrderListState, (typeof OR)[keyof typeof OR]> = {
  held: OL.stateHeld,
  pending: OR.pending,
  paid: OR.paid,
  expired: OR.expired,
  cancelled: OR.cancelled,
  refunded: OR.refunded,
  partlyRefunded: OR.partlyRefunded,
  disputed: OR.disputed,
  needsReview: OR.needsReview,
};

/** What the address narrows the list to. */
export interface OrdersSearch {
  q?: string;
  state?: string;
  session?: string;
  type?: string;
  from?: string;
  to?: string;
  test?: string;
}

export const readOrdersSearch = (s: Record<string, unknown>): OrdersSearch => {
  const str = (k: string) =>
    typeof s[k] === "string" && s[k] !== "" ? (s[k] as string) : undefined;
  return {
    q: str("q"),
    state: str("state"),
    session: str("session"),
    type: str("type"),
    from: str("from"),
    to: str("to"),
    test: str("test"),
  };
};

const SESSION_FIELD: FieldDesc = {
  name: "session",
  kind: "relation",
  ref: "session",
  label: { text: "" },
  emptyLabel: msg("admin.tickets.orders.filter.any_session", "Any session"),
  translatable: false,
  required: false,
  multiple: false,
};

export function OrdersScreen() {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(OR.title));
  if (!can("orders:read")) {
    return <StatePanel icon={<ShieldX />} title={t(OR.title)} description={t(OL.forbidden)} />;
  }
  return <Orders />;
}

function Orders() {
  const t = useT();
  const f = useFormat();
  const money = useMoney();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const navigate = useNavigate();
  const sourceText = useSourceText();
  const { q: settingsQ, settings } = useTicketSettings();
  const edition = ctx.edition!;
  const types = useQuery(allTypesQuery(org.id, edition.id));
  const search = readOrdersSearch(useSearch({ strict: false }) as Record<string, unknown>);
  const setSearch = (patch: Partial<OrdersSearch>) =>
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }),
      replace: true,
      resetScroll: false,
    } as never);
  const [text, setText] = useState(search.q ?? "");
  const typed = useDebounced(text.trim());
  // Only the typed text moves the address.
  const onTyped = useEffectEvent(() => {
    if ((typed || undefined) !== search.q) setSearch({ q: typed || undefined });
  });
  useEffect(() => onTyped(), [typed]);
  const params: Record<string, string> = { edition: edition.id, limit: "50" };
  if (search.q) params.q = search.q.slice(0, 100);
  if (search.state && (ORDER_LIST_STATES as readonly string[]).includes(search.state))
    params.state = search.state;
  if (search.session) params.session = search.session;
  if (search.type) params.type = search.type;
  const from = search.from ? dayStart(search.from, ctx.timeZone) : undefined;
  const to = search.to ? dayStart(search.to, ctx.timeZone, true) : undefined;
  if (from) params.from = from;
  if (to) params.to = to;
  if (search.test === "true" || search.test === "false") params.test = search.test;
  const list = useInfiniteQuery({
    queryKey: orderKeys.list(org.id, params),
    queryFn: ({ pageParam, signal }) =>
      api.orders.list({ ...params, ...(pageParam ? { cursor: pageParam } : {}) }, { signal }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const exporting = useWrite({
    run: async () =>
      saveResponse(
        await api.orders.export({ edition: edition.id }),
        `${ctx.event.slug}-orders-${new Date().toISOString().slice(0, 10)}.csv`,
      ),
  });
  const filtered = Boolean(
    search.q ||
    search.state ||
    search.session ||
    search.type ||
    search.from ||
    search.to ||
    search.test,
  );
  const header = (
    <PageHeader
      title={t(OR.title)}
      description={settings ? t(OL.intro) : undefined}
      primaryAction={
        settings && can("orders:issue") ? (
          <PrimaryActionButton asChild>
            <Link to={paths.newOrder}>
              <Plus aria-hidden="true" />
              <span>{t(OL.newOrder)}</span>
            </Link>
          </PrimaryActionButton>
        ) : null
      }
      actions={
        settings ? (
          <Button
            variant="outline"
            onClick={() => exporting.mutate()}
            disabled={exporting.isPending}
            aria-busy={exporting.isPending}
            title={t(OL.exportHelp)}
          >
            <Download aria-hidden="true" />
            {t(OL.export)}
          </Button>
        ) : null
      }
    />
  );
  if (settingsQ.isLoading) return <Loading shape="list" />;
  if (settingsQ.error) return <LoadError error={settingsQ.error} />;
  if (!settings) {
    return (
      <>
        {header}
        <NeedsSettings />
      </>
    );
  }
  const currency = settings.currency;
  const rows: Order[] = list.data?.pages.flatMap((p) => p.items) ?? [];
  const searching = list.isFetching && !list.isFetchingNextPage && list.isPlaceholderData;
  return (
    <>
      {header}
      <div className="flex min-w-0 flex-col">
        <FilterBar>
          <div className="flex flex-col gap-2">
            <label className="relative max-w-md min-w-48 flex-1">
              <span className="sr-only">{t(OL.search)}</span>
              <Search
                className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={t(OL.search)}
                className="ps-8"
                maxLength={100}
                aria-busy={searching}
              />
              {searching ? (
                <span className="pointer-events-none absolute end-8 top-1/2 -translate-y-1/2">
                  <Spinner label={t(OL.loading)} />
                </span>
              ) : null}
            </label>
            <div className="flex flex-wrap items-end gap-2" data-testid="order-filters">
              <Field label={t(OL.state)}>
                <Select
                  value={search.state ?? ""}
                  className="w-auto"
                  onChange={(e) => setSearch({ state: e.target.value || undefined })}
                >
                  <option value="">{t(OL.anyState)}</option>
                  {ORDER_LIST_STATES.map((s) => (
                    <option key={s} value={s}>
                      {t(STATE_WORDS[s])}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t(OL.type)}>
                <Select
                  value={search.type ?? ""}
                  className="w-auto max-w-56"
                  onChange={(e) => setSearch({ type: e.target.value || undefined })}
                >
                  <option value="">{t(OL.anyType)}</option>
                  {(types.data ?? []).map((x) => (
                    <option key={x.id} value={x.id}>
                      {pickText(x.name, ctx.locales) ?? x.id}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="w-64 max-w-full">
                <Field label={t(OL.session)}>
                  <RelationWidget
                    field={SESSION_FIELD}
                    value={search.session}
                    onChange={(v) => setSearch({ session: typeof v === "string" ? v : undefined })}
                    disabled={false}
                    locale={null}
                  />
                </Field>
              </div>
              <Field label={t(OL.from)}>
                <Input
                  type="date"
                  className="w-auto"
                  value={search.from ?? ""}
                  onChange={(e) => setSearch({ from: e.target.value || undefined })}
                />
              </Field>
              <Field label={t(OL.to)}>
                <Input
                  type="date"
                  className="w-auto"
                  value={search.to ?? ""}
                  onChange={(e) => setSearch({ to: e.target.value || undefined })}
                />
              </Field>
              <Field label={t(OL.test)}>
                <Select
                  value={search.test ?? ""}
                  className="w-auto"
                  onChange={(e) => setSearch({ test: e.target.value || undefined })}
                >
                  <option value="">{t(OL.testBoth)}</option>
                  <option value="false">{t(OL.testNo)}</option>
                  <option value="true">{t(OL.testOnly)}</option>
                </Select>
              </Field>
              {filtered ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setText("");
                    setSearch({
                      q: undefined,
                      state: undefined,
                      session: undefined,
                      type: undefined,
                      from: undefined,
                      to: undefined,
                      test: undefined,
                    });
                  }}
                >
                  {t(OL.clear)}
                </Button>
              ) : null}
            </div>
          </div>
        </FilterBar>
        {exporting.error ? <Alert tone="danger">{errorMessage(t, exporting.error)}</Alert> : null}
        {list.isLoading ? (
          <Loading shape="table" />
        ) : list.error ? (
          <LoadError error={list.error} retry={() => void list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Receipt aria-hidden="true" />}
            title={t(filtered ? OL.noMatch : OL.none)}
          />
        ) : (
          <>
            <Table>
              <THead>
                <Tr>
                  <Th>{t(OL.colCode)}</Th>
                  <Th>{t(OL.colBuyer)}</Th>
                  <Th>{t(OL.colState)}</Th>
                  <Th className="text-end">{t(OL.colTotal)}</Th>
                  <Th className="text-end">{t(OL.colTickets)}</Th>
                  <Th>{t(OL.colMade)}</Th>
                </Tr>
              </THead>
              <TBody>
                {rows.map((o) => (
                  <Tr
                    key={o.id}
                    className="cursor-pointer"
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest("a")) return;
                      void navigate({ to: paths.order(o.id) });
                    }}
                  >
                    <Td className="font-mono font-medium">
                      <Link to={paths.order(o.id)} className="hover:underline">
                        {o.code}
                      </Link>
                    </Td>
                    <Td className="max-w-64">
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">
                          {o.name ??
                            (o.anonymizedAt ? (
                              <span className="text-muted-foreground">{t(OR.erased)}</span>
                            ) : (
                              <span className="text-muted-foreground">{t(OR.noName)}</span>
                            ))}
                        </span>
                        {o.email ? (
                          <span className="truncate text-xs text-muted-foreground">{o.email}</span>
                        ) : null}
                      </span>
                    </Td>
                    <Td>
                      <span className="flex flex-wrap items-center gap-1">
                        <OrderStateBadge order={o} />
                        <OrderFlags order={o} />
                      </span>
                    </Td>
                    <Td className="text-end tabular-nums">
                      <span className="flex flex-col items-end">
                        <span>{money(o.total, o.currency || currency)}</span>
                        {o.refunded > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            {t(OL.refundedOf, { amount: money(o.refunded, o.currency) })}
                          </span>
                        ) : null}
                      </span>
                    </Td>
                    <Td className="text-end tabular-nums">{f.number(o.tickets)}</Td>
                    <Td className="text-sm whitespace-nowrap text-muted-foreground">
                      <span className="flex flex-col">
                        <span>{f.dateTime(o.createdAt, ctx.timeZone)}</span>
                        <span className="text-xs">{sourceText(o.source)}</span>
                      </span>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            {list.hasNextPage ? (
              <div className="flex justify-center py-4">
                <Button
                  variant="outline"
                  onClick={() => void list.fetchNextPage()}
                  disabled={list.isFetchingNextPage}
                  aria-busy={list.isFetchingNextPage}
                >
                  {list.isFetchingNextPage ? t(OL.loading) : t(OL.loadMore)}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
