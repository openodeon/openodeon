/**
 * A session's tickets, the part of the session's screen under its form (A3, A5, A8): whether it
 * sells tickets here, its price list, its capacity, what changes for it per session ticket type
 * (a price, not sold here, a sale window of its own), and its sub-pools. It is another stored item
 * than the session (`session-tickets`, written with `tickets:write`), so it has a save button of
 * its own and says so, as a form's private settings do; a role that writes tickets and not content
 * (the sales role) edits it under a session it cannot change.
 *
 * Without sales the part offers to start them, with the price list and the capacity, which starts
 * as the capacity of the session's place. The sessions list puts sales on many sessions at once
 * (`bulk-apply.tsx`).
 */
import { msg } from "@openodeon/i18n";
import { PLACE_CAPACITY_MAX } from "@openodeon/schema";
import type {
  AllocationResource,
  PriceListResource,
  SessionTicketsResource,
  TicketTypeResource,
} from "@openodeon/sdk";
import { Alert, Badge, Button, Field, Input, Select, Switch } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Pencil, Plus, Ticket, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { pickText, useEventCtx, useLookup } from "../content/context.tsx";
import { useRecordDraft } from "../forms/record-draft.ts";
import { fromZonedInput, toZonedInput } from "../forms/time.ts";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { useLatest } from "../shell/latest.ts";
import { LeaveGuard } from "../shell/leave-guard.tsx";
import { Loading, LoadError } from "../shell/page.tsx";
import { minorToInput } from "./money.ts";
import { useTicketPaths } from "./paths.ts";
import { PO, PoolDialog, RemovePool, usePoolName } from "./pools.tsx";
import {
  allTypesQuery,
  priceListsQuery,
  sessionPoolsQuery,
  sessionTicketsQuery,
  settingsQuery,
  ticketKeys,
} from "./queries.ts";
import { ActionDialog, MoneyInput, TK, useMoney, usePriceInvalid } from "./shared.tsx";
import { TT } from "./types.tsx";
import { readAgain } from "../content/saved.ts";

export const SX = {
  heading: msg("admin.tickets.session.heading", "Tickets"),
  apart: msg(
    "admin.tickets.session.apart",
    "Saved separately from the session, with its own button.",
  ),
  none: msg(
    "admin.tickets.session.none",
    "This session sells no tickets here. Until it does, it keeps the ticket links of its form.",
  ),
  needSettings: msg(
    "admin.tickets.session.need_settings",
    "The edition has no ticket settings yet: choose its currency and payment account first.",
  ),
  openSettings: msg("admin.tickets.needs_settings.open", "Open the settings"),
  start: msg("admin.tickets.session.start", "Sell tickets for this session"),
  started: msg("admin.tickets.session.started", "This session sells tickets now."),
  priceList: msg("field.sessionTickets.priceListId.label", "Price list"),
  priceListHelp: msg(
    "admin.tickets.session.price_list_help",
    "The session sells the types the list prices, at its prices.",
  ),
  noList: msg("admin.tickets.session.no_list", "No price list"),
  capacity: msg("field.sessionTickets.capacity.label", "Capacity"),
  capacityHelp: msg(
    "field.sessionTickets.capacity.help",
    "How many tickets it sells, every type together. Leave empty for no limit.",
  ),
  capacityPlace: msg("admin.tickets.session.capacity_place", "{place} holds {capacity}."),
  capacityInvalid: msg("admin.tickets.pools.size_invalid", "Enter a whole number from 0 to {max}."),
  types: msg("admin.tickets.session.types", "Ticket types for this session"),
  typesHelp: msg(
    "admin.tickets.session.types_help",
    "The list's price applies unless a price is given here. A sale window here replaces the type's.",
  ),
  noSessionTypes: msg(
    "admin.tickets.session.no_session_types",
    "The edition has no session ticket type yet.",
  ),
  soldHere: msg("admin.tickets.session.sold_here", "Sold for this session"),
  soldOf: msg("admin.tickets.session.sold_of", "Sell {type} for this session"),
  priceOf: msg("admin.tickets.session.price_of", "Price of {type} for this session"),
  listPrice: msg("admin.tickets.session.list_price", "List: {price}"),
  notInList: msg("admin.tickets.session.not_in_list", "Not in the list: give a price to sell it"),
  saleFrom: msg("field.ticket.saleFrom.label", "On sale from"),
  saleUntil: msg("field.ticket.saleUntil.label", "On sale until"),
  saleFromOf: msg("admin.tickets.session.sale_from_of", "{type} on sale from"),
  saleUntilOf: msg("admin.tickets.session.sale_until_of", "{type} on sale until"),
  windowBad: msg("admin.tickets.session.window_bad", "The end of the sale comes after its start."),
  sells: msg("admin.tickets.session.sells", "Sells: {list}"),
  sellsNothing: msg(
    "admin.tickets.session.sells_nothing",
    "Sells nothing yet: choose a price list or give a type a price.",
  ),
  draft: msg("admin.tickets.price_lists.draft", "Draft"),
  save: msg("admin.tickets.session.save", "Save the tickets"),
  saving: msg("admin.tickets.saving", "Saving…"),
  saved: msg("admin.tickets.session.saved", "Tickets of the session saved."),
  unsaved: msg("admin.tickets.session.unsaved", "The tickets have unsaved changes."),
  stop: msg("admin.tickets.session.stop", "Stop selling here"),
  stopTitle: msg("admin.tickets.session.stop_title", "Stop selling tickets for this session?"),
  stopBody: msg(
    "admin.tickets.session.stop_body",
    "Its price list, capacity and changes are removed, and it shows its own ticket links again. Tickets already sold stay valid.",
  ),
  stopped: msg("admin.tickets.session.stopped", "This session no longer sells tickets here."),
  changed: msg(
    "admin.tickets.session.changed",
    "Someone else changed the tickets of this session meanwhile. Their version is shown now: make your change again.",
  ),
  subPools: msg("admin.tickets.session.sub_pools", "Sub-pools"),
  subPoolsHelp: msg(
    "admin.tickets.session.sub_pools_help",
    "A part of the capacity for some types, such as 40 seats for pass holders. Types listed in a sub-pool draw from it and from the capacity.",
  ),
  addSubPool: msg("admin.tickets.session.add_sub_pool", "Add a sub-pool"),
  readOnly: msg(
    "admin.tickets.read_only",
    "Your role can see the ticket catalog but not change it.",
  ),
};

/** The tickets of the session `sessionId`, at the place `placeId` when it has one. */
export function SessionTicketsCard({
  sessionId,
  placeId,
}: {
  sessionId: string;
  placeId: string | undefined;
}) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const edition = ctx.edition!;
  const settings = useQuery(settingsQuery(org.id, edition.id));
  const sales = useQuery(sessionTicketsQuery(org.id, edition.id, sessionId));
  const types = useQuery(allTypesQuery(org.id, edition.id));
  const lists = useQuery(priceListsQuery(org.id, edition.id));
  const loading = settings.isLoading || sales.isLoading || types.isLoading || lists.isLoading;
  const error = settings.error ?? sales.error ?? types.error ?? lists.error;
  return (
    <section
      aria-labelledby="session-tickets-heading"
      className="flex w-full max-w-3xl flex-col rounded-lg border bg-muted/50"
      data-testid="session-tickets"
    >
      <div className="flex items-start gap-2.5 border-b px-4 py-3 sm:px-5">
        <Ticket className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="session-tickets-heading" className="text-sm font-semibold">
            {t(SX.heading)}
          </h2>
          <p className="text-[0.8125rem] text-pretty text-muted-foreground">{t(SX.apart)}</p>
        </div>
      </div>
      <div className="p-4 sm:p-5">
        {loading ? (
          <Loading shape="form" />
        ) : error ? (
          <LoadError error={error} retry={() => void sales.refetch()} />
        ) : !settings.data ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">{t(SX.needSettings)}</p>
            <Button asChild size="sm" variant="outline">
              <Link to={paths.settings}>{t(SX.openSettings)}</Link>
            </Button>
          </div>
        ) : sales.data ? (
          <SalesForm
            key={sales.data.id}
            sales={sales.data}
            sessionId={sessionId}
            currency={settings.data.currency}
            types={types.data ?? []}
            lists={lists.data ?? []}
          />
        ) : (
          <StartSales sessionId={sessionId} placeId={placeId} lists={lists.data ?? []} />
        )}
      </div>
    </section>
  );
}

/** The capacity typed: a number of tickets, `undefined` for none, `null` for no number. */
const capacityOf = (s: string): number | null | undefined => {
  const v = s.trim();
  if (v === "") return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= PLACE_CAPACITY_MAX ? n : null;
};

/** What the session's place holds, said under the capacity. */
function usePlaceCapacity(placeId: string | undefined) {
  const ctx = useEventCtx();
  const places = useLookup(placeId ? "place" : undefined);
  const place = placeId ? places.byId.get(placeId) : undefined;
  return {
    name: pickText(place?.name, ctx.locales) ?? "",
    capacity: typeof place?.capacity === "number" ? place.capacity : undefined,
    isLoading: places.isLoading,
  };
}

function StartSales({
  sessionId,
  placeId,
  lists,
}: {
  sessionId: string;
  placeId: string | undefined;
  lists: readonly PriceListResource[];
}) {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const place = usePlaceCapacity(placeId);
  const [priceListId, setPriceListId] = useState(lists.length === 1 ? lists[0]!.id : "");
  const [capacity, setCapacity] = useState<string | null>(null);
  // The place's capacity, once known, until something else is typed.
  const shown = capacity ?? (place.capacity === undefined ? "" : String(place.capacity));
  const bad = capacityOf(shown) === null;
  const start = useWrite({
    run: () =>
      api.sessionTickets.create({
        editionId: ctx.edition!.id,
        sessionId,
        ...(priceListId ? { priceListId } : {}),
        ...(capacityOf(shown) !== undefined ? { capacity: capacityOf(shown)! } : {}),
      } as never),
    done: t(SX.started),
    invalidates: [ticketKeys.sessionTicketLists(org.id), ticketKeys.poolLists(org.id)],
    // A session that sells carries it.
    after: () => readAgain(qc, org.id, ["sessions"]),
    failure: "inline",
  });
  const canWrite = can("tickets:write");
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) start.mutate();
      }}
    >
      <p className="text-sm text-muted-foreground">{t(SX.none)}</p>
      {canWrite ? (
        <>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field label={t(SX.priceList)} help={t(SX.priceListHelp)}>
              <Select value={priceListId} onChange={(e) => setPriceListId(e.target.value)}>
                <option value="">{t(SX.noList)}</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t(SX.capacity)}
              help={
                bad
                  ? undefined
                  : [
                      t(SX.capacityHelp),
                      place.capacity !== undefined
                        ? t(SX.capacityPlace, {
                            place: place.name,
                            capacity: f.number(place.capacity),
                          })
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" ")
              }
              error={bad ? t(SX.capacityInvalid, { max: PLACE_CAPACITY_MAX }) : undefined}
            >
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                className="w-40"
                value={shown}
                placeholder={t(TK.unlimited)}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </Field>
          </div>
          {start.error ? <Alert tone="danger">{errorMessage(t, start.error)}</Alert> : null}
          <div>
            <Button type="submit" disabled={start.isPending || bad} aria-busy={start.isPending}>
              <Plus aria-hidden="true" />
              {t(SX.start)}
            </Button>
          </div>
        </>
      ) : null}
    </form>
  );
}

interface Override {
  price?: number;
  disabled?: boolean;
  saleFrom?: string;
  saleUntil?: string;
}

interface Draft {
  priceListId: string;
  capacity: string;
  overrides: Record<string, Override>;
  /** Types whose typed price cannot be read. */
  invalid: string[];
}

const toDraft = (s: SessionTicketsResource): Draft => ({
  priceListId: s.priceListId ?? "",
  capacity: s.capacity === undefined ? "" : String(s.capacity),
  overrides: Object.fromEntries(
    (s.overrides ?? []).map(({ ticketTypeId, ...o }) => [ticketTypeId, o]),
  ),
  invalid: [],
});

const overridesOf = (d: Draft) =>
  Object.entries(d.overrides)
    .map(([ticketTypeId, o]) => ({
      ticketTypeId,
      ...(o.price !== undefined ? { price: o.price } : {}),
      ...(o.disabled ? { disabled: true } : {}),
      ...(o.saleFrom ? { saleFrom: o.saleFrom } : {}),
      ...(o.saleUntil ? { saleUntil: o.saleUntil } : {}),
    }))
    .filter((o) => Object.keys(o).length > 1)
    .sort((a, b) => a.ticketTypeId.localeCompare(b.ticketTypeId));

const toBody = (d: Draft) => {
  const overrides = overridesOf(d);
  return {
    priceListId: d.priceListId || null,
    capacity: capacityOf(d.capacity) ?? null,
    overrides: overrides.length ? overrides : null,
  };
};

const toPatch = (from: Draft, d: Draft): Record<string, unknown> => {
  const a = toBody(from);
  const b = toBody(d);
  return Object.fromEntries(
    Object.entries(b).filter(
      ([k, v]) => JSON.stringify(v) !== JSON.stringify(a[k as keyof typeof a]),
    ),
  );
};

function SalesForm({
  sales,
  sessionId,
  currency,
  types,
  lists,
}: {
  sales: SessionTicketsResource;
  sessionId: string;
  currency: string;
  types: readonly TicketTypeResource[];
  lists: readonly PriceListResource[];
}) {
  const t = useT();
  const f = useFormat();
  const money = useMoney();
  const priceInvalid = usePriceInvalid();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const query = sessionTicketsQuery(org.id, ctx.edition!.id, sessionId);
  const [theirs, setTheirs] = useState(false);
  const d = useRecordDraft(sales, {
    toDraft,
    toPatch,
    send: (patch, base) =>
      api.sessionTickets.update(base.id, patch as never, { ifMatch: base.updatedAt }),
    read: () => qc.fetchQuery({ ...query, staleTime: 0 }).then((s) => s!),
    done: t(SX.saved),
    invalidates: [ticketKeys.sessionTicketLists(org.id), ticketKeys.poolLists(org.id)],
    after: (saved) => qc.setQueryData(query.queryKey, saved),
    failure: "inline",
  });
  const { draft, setDraft, dirty } = d;
  const canWrite = can("tickets:write");
  const sessionTypes = useMemo(() => types.filter((x) => x.scope === "session"), [types]);
  const list = lists.find((l) => l.id === draft.priceListId);
  const listPrice = (typeId: string) => list?.prices.find((r) => r.ticketTypeId === typeId)?.price;
  const capacityBad = capacityOf(draft.capacity) === null;
  const windowBad = (o: Override | undefined) =>
    Boolean(o?.saleFrom && o.saleUntil && Date.parse(o.saleUntil) <= Date.parse(o.saleFrom));
  const anyWindowBad = Object.values(draft.overrides).some(windowBad);
  const setOverride = (typeId: string, change: (o: Override) => Override) =>
    setDraft((x) => ({
      ...x,
      overrides: { ...x.overrides, [typeId]: change(x.overrides[typeId] ?? {}) },
    }));
  // What the session sells, as the server derives it: listed or priced here, not disabled.
  const sold = sessionTypes.flatMap((type) => {
    const o = draft.overrides[type.id];
    if (o?.disabled) return [];
    const price = o?.price ?? listPrice(type.id);
    return price === undefined
      ? []
      : [`${pickText(type.name, ctx.locales) ?? ""} ${money(price, currency)}`];
  });
  const zone = ctx.timeZone;
  const unsaved = useLatest(dirty);
  const [stopping, setStopping] = useState(false);
  const stop = useWrite({
    run: () => api.sessionTickets.delete(d.base.id, { ifMatch: d.base.updatedAt }),
    done: t(SX.stopped),
    invalidates: [ticketKeys.sessionTicketLists(org.id), ticketKeys.poolLists(org.id)],
    failure: "inline",
  });
  const save = async () => {
    setTheirs(false);
    if ((await d.save()).status !== "conflict") return;
    if ((await d.resolve("theirs")).status === "saved") setTheirs(true);
  };
  const ids = useId();
  return (
    <div className="flex flex-col gap-6">
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (canWrite && dirty && !capacityBad && !anyWindowBad && !draft.invalid.length)
            void save();
        }}
      >
        {!canWrite ? <Alert tone="info">{t(SX.readOnly)}</Alert> : null}
        {theirs ? <Alert tone="warning">{t(SX.changed)}</Alert> : null}
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field label={t(SX.priceList)} help={t(SX.priceListHelp)}>
            <Select
              value={draft.priceListId}
              disabled={!canWrite}
              onChange={(e) => setDraft((x) => ({ ...x, priceListId: e.target.value }))}
            >
              <option value="">{t(SX.noList)}</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t(SX.capacity)}
            help={capacityBad ? undefined : t(SX.capacityHelp)}
            error={capacityBad ? t(SX.capacityInvalid, { max: PLACE_CAPACITY_MAX }) : undefined}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              className="w-40"
              value={draft.capacity}
              disabled={!canWrite}
              placeholder={t(TK.unlimited)}
              onChange={(e) => setDraft((x) => ({ ...x, capacity: e.target.value }))}
            />
          </Field>
        </div>
        <p className="text-sm" data-testid="session-sells">
          {sold.length ? t(SX.sells, { list: f.list(sold) }) : t(SX.sellsNothing)}
        </p>
        <Field label={t(SX.types)} help={t(SX.typesHelp)} group>
          {sessionTypes.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t(SX.noSessionTypes)}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {sessionTypes.map((type) => {
                const name = pickText(type.name, ctx.locales) ?? "";
                const o = draft.overrides[type.id];
                const listed = listPrice(type.id);
                const bad = draft.invalid.includes(type.id);
                const id = `${ids}-${type.id}`;
                return (
                  <li
                    key={type.id}
                    className="flex flex-col gap-3 rounded-md border bg-surface p-3"
                  >
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <span className="flex min-w-40 flex-1 items-center gap-2 text-sm font-medium">
                        {name}
                        {type.status === "draft" ? (
                          <Badge tone="neutral">{t(SX.draft)}</Badge>
                        ) : null}
                      </span>
                      <label className="flex items-center gap-2 text-sm" htmlFor={`${id}-sold`}>
                        <Switch
                          id={`${id}-sold`}
                          aria-label={t(SX.soldOf, { type: name })}
                          checked={!o?.disabled}
                          disabled={!canWrite}
                          onCheckedChange={(on) =>
                            setOverride(type.id, (x) => ({ ...x, disabled: on ? undefined : true }))
                          }
                        />
                        {t(SX.soldHere)}
                      </label>
                      <span className="flex flex-col items-end gap-1">
                        <MoneyInput
                          value={o?.price}
                          currency={currency}
                          label={t(SX.priceOf, { type: name })}
                          placeholder={listed === undefined ? "" : minorToInput(listed, currency)}
                          invalid={bad}
                          disabled={!canWrite || o?.disabled}
                          onChange={(minor) => {
                            setOverride(type.id, (x) => ({
                              ...x,
                              price: typeof minor === "number" ? minor : undefined,
                            }));
                            setDraft((x) => ({
                              ...x,
                              invalid:
                                minor === null
                                  ? [...x.invalid.filter((i) => i !== type.id), type.id]
                                  : x.invalid.filter((i) => i !== type.id),
                            }));
                          }}
                        />
                        <span className="text-xs text-muted-foreground">
                          {listed === undefined
                            ? t(SX.notInList)
                            : t(SX.listPrice, { price: money(listed, currency) })}
                        </span>
                      </span>
                    </div>
                    {bad ? (
                      <p role="alert" className="text-xs text-destructive">
                        {priceInvalid(currency)}
                      </p>
                    ) : null}
                    {!o?.disabled ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {(["saleFrom", "saleUntil"] as const).map((k) => (
                          <label key={k} className="flex flex-col gap-1 text-[0.8125rem]">
                            <span className="text-muted-foreground">
                              {t(k === "saleFrom" ? SX.saleFrom : SX.saleUntil)}
                            </span>
                            <Input
                              type="datetime-local"
                              aria-label={t(k === "saleFrom" ? SX.saleFromOf : SX.saleUntilOf, {
                                type: name,
                              })}
                              aria-invalid={k === "saleUntil" && windowBad(o) ? true : undefined}
                              disabled={!canWrite}
                              value={o?.[k] ? toZonedInput(o[k]!, zone) : ""}
                              onChange={(e) =>
                                setOverride(type.id, (x) => ({
                                  ...x,
                                  [k]: e.target.value
                                    ? (fromZonedInput(e.target.value, zone) ?? undefined)
                                    : undefined,
                                }))
                              }
                            />
                          </label>
                        ))}
                        {windowBad(o) ? (
                          <p role="alert" className="text-xs text-destructive sm:col-span-2">
                            {t(SX.windowBad)}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Field>
        {d.error ? <Alert tone="danger">{errorMessage(t, d.error)}</Alert> : null}
        {canWrite ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-4">
            <Button
              type="submit"
              disabled={
                !dirty || d.saving || capacityBad || anyWindowBad || draft.invalid.length > 0
              }
              aria-busy={d.saving}
            >
              {d.saving ? t(SX.saving) : t(SX.save)}
            </Button>
            {dirty ? (
              <p className="text-sm text-muted-foreground" role="status">
                {t(SX.unsaved)}
              </p>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              className="ms-auto"
              onClick={() => setStopping(true)}
            >
              {t(SX.stop)}
            </Button>
          </div>
        ) : null}
        <LeaveGuard unsaved={() => unsaved.current} />
      </form>
      <SubPools sessionId={sessionId} types={sessionTypes} canWrite={canWrite} />
      <ActionDialog
        open={stopping}
        onClose={() => {
          setStopping(false);
          stop.reset();
        }}
        title={t(SX.stopTitle)}
        description={t(SX.stopBody)}
        actionLabel={t(SX.stop)}
        cancelLabel={t(TT.cancel)}
        destructive
        busy={stop.isPending}
        onAction={() => stop.mutate()}
      >
        {stop.error ? <Alert tone="danger">{errorMessage(t, stop.error)}</Alert> : null}
      </ActionDialog>
    </div>
  );
}

/** The session's pools other than its capacity: a share of it kept for some types (A8). */
function SubPools({
  sessionId,
  types,
  canWrite,
}: {
  sessionId: string;
  types: readonly TicketTypeResource[];
  canWrite: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const poolName = usePoolName();
  const pools = useQuery(sessionPoolsQuery(org.id, ctx.edition!.id, sessionId));
  const [editing, setEditing] = useState<AllocationResource | "new" | null>(null);
  const [removing, setRemoving] = useState<AllocationResource | null>(null);
  const sub = (pools.data ?? []).filter((p) => !p.allTypes);
  const typeName = (id: string) =>
    pickText(types.find((x) => x.id === id)?.name, ctx.locales) ?? "";
  const keys = [ticketKeys.poolLists(org.id)];
  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="text-sm font-semibold">{t(SX.subPools)}</h3>
          <p className="text-[0.8125rem] text-muted-foreground">{t(SX.subPoolsHelp)}</p>
        </div>
        {canWrite ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing("new")}>
            <Plus aria-hidden="true" />
            {t(SX.addSubPool)}
          </Button>
        ) : null}
      </div>
      {pools.isLoading ? (
        <Loading shape="text" count={2} />
      ) : sub.length ? (
        <ul className="flex flex-col gap-1.5">
          {sub.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center gap-2 rounded-md border bg-surface py-1.5 ps-3 pe-1.5 text-sm"
            >
              <span className="font-medium">{poolName(p)}</span>
              <span className="tabular-nums text-muted-foreground">
                {p.size === undefined ? t(PO.noLimit) : f.number(p.size)}
              </span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {(p.ticketTypeIds ?? []).map(typeName).filter(Boolean).join(", ")}
              </span>
              {canWrite ? (
                <>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t(PO.editOf, { name: poolName(p) })}
                    onClick={() => setEditing(p)}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t(PO.removeOf, { name: poolName(p) })}
                    onClick={() => setRemoving(p)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <PoolDialog
        pool={editing}
        onClose={() => setEditing(null)}
        types={types}
        sessionId={sessionId}
        invalidates={keys}
      />
      <RemovePool pool={removing} onClose={() => setRemoving(null)} invalidates={keys} />
    </div>
  );
}
