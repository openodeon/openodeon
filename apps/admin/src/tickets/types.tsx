/**
 * An edition's ticket types: their list (with their price, what they are valid for, when they are
 * on sale and the edition's pools they draw from) and the form of one. A type is published like
 * content: a draft is never sold.
 *
 * The form is the generated one (`EntityEditor`) with two rows of its own: what the type is valid
 * for, with the festival days it lists, and its price, typed in the major unit of the edition's
 * currency and sent in its minor unit. A session-scope type takes its price from each session's
 * price list or override, so its own price is not asked. An edition-scope type has a third: the
 * sessions it books, which make it a pass or a pack (`booking-rules.tsx`). A type is an
 * admission: add-ons are not sold yet, so `kind` is not asked either.
 */
import { msg } from "@openodeon/i18n";
import { addDays, currencyExponent as decimals, TicketType } from "@openodeon/schema";
import type { TicketTypeResource } from "@openodeon/sdk";
import { Alert, Badge, Button, Field, Select } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Copy, Ticket } from "lucide-react";
import { useContext, useMemo, useState } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { WithAuditLog } from "../audit/audit.tsx";
import {
  editionDays,
  invalidateLookups,
  isVenue,
  pickText,
  useEventCtx,
} from "../content/context.tsx";
import { EntityEditor } from "../content/editor.tsx";
import { contentKeys } from "../content/queries.ts";
import type { Resource, ResourceApi } from "../content/resources.ts";
import { StatusActions, StatusBadge } from "../content/status.tsx";
import { describeEntity, type FieldDesc } from "../forms/describe.ts";
import { F, FieldRow, type CustomRow, type Values } from "../forms/schema-form.tsx";
import type { FormErrors } from "../forms/validate.ts";
import { EditLocale } from "../forms/widget.ts";
import { ChoicesWidget } from "../forms/widgets/basic.tsx";
import { errorMessage as errorText } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { DataList, type Column } from "../lists/data-list.tsx";
import { editionName } from "../shell/scope.ts";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { NotFoundPage } from "../routes/not-found.tsx";
import { bookingRow } from "./booking-rules.tsx";
import { useTicketPaths } from "./paths.ts";
import { allTypesQuery, editionPoolsQuery, ticketKeys, typeQuery } from "./queries.ts";
import {
  ActionDialog,
  MoneyInput,
  NeedsSettings,
  TK,
  TypeTabs,
  useMoney,
  usePriceInvalid,
  useTicketSettings,
} from "./shared.tsx";

export const TT = {
  one: msg("admin.tickets.types.one", "Ticket type"),
  newOne: msg("admin.tickets.types.new", "New ticket type"),
  empty: msg(
    "admin.tickets.types.empty",
    "This edition sells no ticket type yet. Create one with New ticket type: a pass for the whole edition, a day ticket, or a ticket such as Adult that sessions sell at the price of their price list.",
  ),
  validFor: msg("admin.tickets.types.column.valid_for", "Valid for"),
  price: msg("admin.tickets.types.column.price", "Price"),
  onSale: msg("admin.tickets.types.column.on_sale", "On sale"),
  pools: msg("admin.tickets.types.column.pools", "Draws from"),
  scopeEdition: msg("admin.tickets.types.scope.edition", "The whole edition"),
  scopeDays: msg("admin.tickets.types.scope.days", "{count, plural, one {# day} other {# days}}"),
  scopeSession: msg("admin.tickets.types.scope.session", "One session"),
  perSession: msg("admin.tickets.types.price.per_session", "Per session"),
  perSessionHelp: msg(
    "admin.tickets.types.price.per_session_help",
    "A session ticket costs what the session's price list, or a change for that session, says. Name it in a price list to sell it.",
  ),
  always: msg("admin.tickets.types.sale.always", "While published"),
  untilSession: msg("admin.tickets.types.sale.until_session", "Until each session ends"),
  from: msg("admin.tickets.types.sale.from", "From {start}"),
  until: msg("admin.tickets.types.sale.until", "Until {end}"),
  between: msg("admin.tickets.types.sale.between", "{start} to {end}"),
  hidden: msg("admin.tickets.types.badge.hidden", "Hidden"),
  needsCode: msg("admin.tickets.types.badge.needs_code", "Needs a code"),
  personalized: msg("admin.tickets.types.badge.personalized", "Named"),
  booksSessions: msg("admin.tickets.types.badge.books_sessions", "Books sessions"),
  daysHelp: msg(
    "admin.tickets.types.days.help",
    "The festival days it lets its holder in, at most 32 days apart.",
  ),
  noDays: msg(
    "admin.tickets.types.days.none",
    "This edition has no dates, so a ticket cannot list days. Give the edition its dates, or choose another validity.",
  ),
  scopeHelp: msg(
    "admin.tickets.types.scope.help",
    "A pass lets its holder into the whole edition. A day ticket lists festival days. A session ticket is sold for each session whose price list names it.",
  ),
  // Copy from another edition (A10).
  copy: msg("admin.tickets.copy.action", "Copy from another edition"),
  copyTitle: msg("admin.tickets.copy.title", "Copy the tickets of another edition"),
  copyBody: msg(
    "admin.tickets.copy.body",
    "Copies its ticket types (as drafts, to publish once checked), price lists, the edition's pools and its ticket settings, with sales closed. Days and sale dates move by the days between the two editions' first days. Sessions' prices and capacities are not copied: put them on this edition's sessions from the sessions list.",
  ),
  copyFrom: msg("admin.tickets.copy.from", "Copy from"),
  copyConfirm: msg("admin.tickets.copy.confirm", "Copy"),
  copied: msg(
    "admin.tickets.copy.done",
    "{types, plural, one {# ticket type} other {# ticket types}}, {lists, plural, one {# price list} other {# price lists}} and {pools, plural, one {# pool} other {# pools}} copied.",
  ),
  cancel: msg("admin.tickets.cancel", "Cancel"),
};

/**
 * The fields the type's form asks, in order: not its status and order (their own controls), its
 * kind (add-ons are not sold yet) or its number (the server's).
 */
const TYPE_FIELDS = [
  "name",
  "scope",
  "days",
  "price",
  "taxRate",
  "saleFrom",
  "saleUntil",
  "description",
  "minPerOrder",
  "maxPerOrder",
  "personalized",
  "hidden",
  "requiresCode",
  "checkInText",
  "booking",
];

const typeFields = (): FieldDesc[] => {
  const fields = describeEntity(TicketType.schema as never);
  return TYPE_FIELDS.flatMap((n) => fields.filter((f) => f.name === n));
};

/** What a type is valid for, in a few words. */
export function useScopeText(): (type: Pick<TicketTypeResource, "scope" | "days">) => string {
  const t = useT();
  return (type) =>
    type.scope === "edition"
      ? t(TT.scopeEdition)
      : type.scope === "days"
        ? t(TT.scopeDays, { count: type.days?.length ?? 0 })
        : t(TT.scopeSession);
}

/** When a type is on sale, from its window. */
function SaleWindow({
  type,
}: {
  type: Pick<TicketTypeResource, "scope" | "saleFrom" | "saleUntil">;
}) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  const text =
    type.saleFrom && type.saleUntil
      ? t(TT.between, { start: at(type.saleFrom), end: at(type.saleUntil) })
      : type.saleFrom
        ? t(TT.from, { start: at(type.saleFrom) })
        : type.saleUntil
          ? t(TT.until, { end: at(type.saleUntil) })
          : type.scope === "session"
            ? t(TT.untilSession)
            : t(TT.always);
  return <span className="text-sm text-muted-foreground">{text}</span>;
}

export function TicketTypesScreen() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const money = useMoney();
  const scopeText = useScopeText();
  const { q, settings } = useTicketSettings();
  const edition = ctx.edition!;
  const pools = useQuery(editionPoolsQuery(org.id, edition.id));
  const types = useQuery(allTypesQuery(org.id, edition.id));
  useDocumentTitle(t(TK.types));
  const canWrite = can("tickets:write");
  const poolNames = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of pools.data ?? []) {
      for (const id of p.ticketTypeIds ?? []) {
        m.set(id, [...(m.get(id) ?? []), p.name ?? `${p.size ?? "∞"}`]); // i18n-ignore: a pool without a name is named by its size
      }
    }
    return m;
  }, [pools.data]);
  if (q.isLoading) return <Loading shape="list" />;
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const header = (
    <PageHeader
      title={t(TK.types)}
      actions={
        canWrite && types.data?.length === 0 && ctx.editions.length > 1 && !isVenue(ctx.event) ? (
          <CopyFromEdition />
        ) : null
      }
    />
  );
  if (!settings) {
    return (
      <>
        {header}
        <NeedsSettings />
      </>
    );
  }
  const currency = settings.currency;
  const columns: Column[] = [
    {
      id: "scope",
      header: t(TT.validFor),
      cell: (r) => scopeText(r as unknown as TicketTypeResource),
      summary: true,
    },
    {
      id: "price",
      header: t(TT.price),
      className: "text-end",
      summary: true,
      cell: (r) =>
        r.scope === "session" ? (
          <span className="text-muted-foreground">{t(TT.perSession)}</span>
        ) : (
          <span className="tabular-nums">{money(Number(r.price ?? 0), currency)}</span>
        ),
    },
    {
      id: "sale",
      header: t(TT.onSale),
      cell: (r) => <SaleWindow type={r as unknown as TicketTypeResource} />,
    },
    {
      id: "pools",
      header: t(TT.pools),
      cell: (r) => poolNames.get(r.id)?.join(", ") ?? "",
    },
    {
      id: "flags",
      header: "",
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          {r.hidden ? <Badge tone="neutral">{t(TT.hidden)}</Badge> : null}
          {r.requiresCode ? <Badge tone="neutral">{t(TT.needsCode)}</Badge> : null}
          {r.personalized ? <Badge tone="neutral">{t(TT.personalized)}</Badge> : null}
          {r.booking ? <Badge tone="info">{t(TT.booksSessions)}</Badge> : null}
        </span>
      ),
    },
  ];
  return (
    <>
      {header}
      <TypeTabs current="types" />
      <DataList
        queryKey={ticketKeys.types(org.id, edition.id)}
        ops={api.ticketTypes as unknown as ResourceApi}
        params={{ edition: edition.id }}
        sorts={["position", "name", "createdAt", "updatedAt"]}
        hasStatus
        hasPosition
        title={(r) => pickText(r.name, ctx.locales) ?? ""}
        itemLink={(r) => paths.type(r.id)}
        columns={columns}
        newLink={paths.type("new")}
        canWrite={canWrite}
        canPublish={canWrite}
        timeZone={ctx.timeZone}
        emptyHint={t(TT.empty)}
        icon={Ticket}
      />
    </>
  );
}

/** "Copy from another edition": the catalog of an edition of the event into this one, still empty. */
function CopyFromEdition() {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const { locale } = useI18n();
  const others = ctx.editions.filter((e) => e.id !== ctx.edition!.id);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(others[0]?.id ?? "");
  const copy = useWrite({
    run: () => api.tickets.copy({ from, to: ctx.edition!.id }),
    done: (r) => t(TT.copied, { types: r.ticketTypes, lists: r.priceLists, pools: r.allocations }),
    invalidates: [
      ticketKeys.typeLists(org.id),
      ticketKeys.poolLists(org.id),
      ticketKeys.priceListLists(org.id),
      ticketKeys.settings(org.id, ctx.edition!.id),
      contentKeys.lookups(org.id),
    ],
    after: () => {
      setOpen(false);
      return invalidateLookups(qc, org.id);
    },
    failure: "inline",
  });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Copy aria-hidden="true" />
        {t(TT.copy)}
      </Button>
      <ActionDialog
        open={open}
        onClose={() => {
          setOpen(false);
          copy.reset();
        }}
        title={t(TT.copyTitle)}
        description={t(TT.copyBody)}
        actionLabel={t(TT.copyConfirm)}
        cancelLabel={t(TT.cancel)}
        busy={copy.isPending}
        disabled={!from}
        onAction={() => copy.mutate()}
      >
        <Field label={t(TT.copyFrom)}>
          <Select value={from} onChange={(e) => setFrom(e.target.value)}>
            {others.map((e) => (
              <option key={e.id} value={e.id}>
                {editionName(e, [locale, ctx.defaultLocale])}
              </option>
            ))}
          </Select>
        </Field>
        {copy.error ? <Alert tone="danger">{errorText(t, copy.error)}</Alert> : null}
      </ActionDialog>
    </>
  );
}

/** The festival days of the edition, first to last; empty for an edition without dates. */
function useEditionDays(): string[] {
  const ctx = useEventCtx();
  return useMemo(() => {
    const days = ctx.edition ? editionDays(ctx.edition) : null;
    if (!days) return [];
    const out: string[] = [];
    for (let d = days[0]; d <= days[1] && out.length < 400; d = addDays(d, 1)) out.push(d);
    return out;
  }, [ctx.edition]);
}

/** What the type is valid for, and the days a day ticket lists. */
function scopeRow(fields: FieldDesc[], locales: string[]): CustomRow {
  const scope = fields.find((f) => f.name === "scope")!;
  const days = fields.find((f) => f.name === "days")!;
  return {
    covers: ["scope", "days"],
    render: (args) => <ScopeFields scope={scope} days={days} locales={locales} {...args} />,
  };
}

function ScopeFields({
  scope,
  days,
  locales,
  values,
  set,
  errors,
  disabled,
}: {
  scope: FieldDesc;
  days: FieldDesc;
  locales: string[];
  values: Values;
  set: (name: string, value: unknown) => void;
  errors: FormErrors;
  disabled: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const locale = useContext(EditLocale) ?? locales[0] ?? "";
  const all = useEditionDays();
  const picked = Array.isArray(values.days) ? (values.days as string[]) : [];
  const dayField: FieldDesc = {
    ...days,
    help: { text: t(TT.daysHelp) },
    // A day already listed and outside the edition's dates now stays a choice, to take it out.
    options: [...new Set([...all, ...picked])].sort().map((d) => ({
      value: d,
      label: { text: f.date(d) },
    })),
  };
  return (
    <div className="flex flex-col gap-5">
      <FieldRow
        field={{ ...scope, help: { text: t(TT.scopeHelp) } }}
        value={values.scope}
        onChange={(v) => {
          set("scope", v);
          if (v !== "days" && values.days !== undefined) set("days", undefined);
          // Only a pass for the whole edition books sessions.
          if (v !== "edition" && values.booking !== undefined) set("booking", undefined);
          // A session ticket's own price is not used: it has one for the record.
          if (v === "session" && values.price === undefined) set("price", 0);
        }}
        error={errors.scope}
        locales={locales}
        locale={locale}
        disabled={disabled}
      />
      {values.scope === "days" ? (
        all.length === 0 && picked.length === 0 ? (
          <Alert tone="warning">{t(TT.noDays)}</Alert>
        ) : (
          <FieldRow
            field={dayField}
            value={values.days}
            onChange={(v) => set("days", Array.isArray(v) && v.length ? [...v].sort() : undefined)}
            error={errors.days}
            locales={locales}
            locale={locale}
            disabled={disabled}
            widget={ChoicesWidget}
          />
        )
      ) : null}
    </div>
  );
}

/** The price in the edition's currency, or for a session ticket, where its price comes from. */
function priceRow(field: FieldDesc, currency: string): CustomRow {
  return {
    covers: ["price"],
    validate: (values): FormErrors =>
      values.__priceInvalid === true && values.scope !== "session"
        ? {
            price: { message: TK.priceInvalid, values: { currency, decimals: decimals(currency) } },
          }
        : {},
    render: ({ values, set, errors, disabled }) => (
      <PriceField
        field={field}
        currency={currency}
        values={values}
        set={set}
        error={errors.price}
        disabled={disabled}
      />
    ),
  };
}

function PriceField({
  field,
  currency,
  values,
  set,
  error,
  disabled,
}: {
  field: FieldDesc;
  currency: string;
  values: Values;
  set: (name: string, value: unknown) => void;
  error: FormErrors[string] | undefined;
  disabled: boolean;
}) {
  const t = useT();
  const invalid = usePriceInvalid();
  if (values.scope === "session") {
    return (
      <Field label={t(TT.price)} help={t(TT.perSessionHelp)}>
        <p className="text-sm text-muted-foreground">{t(TT.perSession)}</p>
      </Field>
    );
  }
  return (
    <Field
      label={t(TT.price)}
      help={error ? undefined : t(TK.priceHelp, { currency })}
      error={error ? invalid(currency) : undefined}
      requiredLabel={field.required ? t(F.required) : undefined}
    >
      <MoneyInput
        value={typeof values.price === "number" ? values.price : undefined}
        currency={currency}
        disabled={disabled}
        onChange={(minor) => {
          set("__priceInvalid", minor === null);
          set("price", minor === null ? undefined : minor);
        }}
      />
    </Field>
  );
}

/** One ticket type: `typeId` is "new" for a new one. */
export function TicketTypeScreen({ typeId }: { typeId: string }) {
  const id = typeId === "new" ? null : typeId;
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const paths = useTicketPaths();
  const { q: settingsQ, settings } = useTicketSettings();
  const q = useQuery(typeQuery(org.id, id));
  const fields = useMemo(() => typeFields(), []);
  const item = id ? (q.data as Resource | undefined) : undefined;
  const name = item ? (pickText(item.name, ctx.locales) ?? "") : "";
  const heading = id ? name || t(TT.one) : t(TT.newOne);
  const back = { to: paths.types, label: t(TK.types) };
  useDocumentTitle(heading);
  if ((id && q.isLoading) || settingsQ.isLoading) return <Loading shape="form" />;
  if (id && q.error) {
    return (
      <>
        <PageHeader back={back} title={t(TT.one)} />
        <LoadError error={q.error} retry={() => void q.refetch()} />
      </>
    );
  }
  if (settingsQ.error) return <LoadError error={settingsQ.error} />;
  if (!settings) {
    return (
      <>
        <PageHeader back={back} title={heading} />
        <NeedsSettings />
      </>
    );
  }
  if (id && !item) return <NotFoundPage />;
  const canWrite = can("tickets:write");
  const ops = api.ticketTypes as unknown as ResourceApi;
  const refresh = async (saved: Resource | null) => {
    if (saved) qc.setQueryData(ticketKeys.type(org.id, saved.id), saved as never);
    await qc.invalidateQueries({ queryKey: ticketKeys.typeLists(org.id) });
    await invalidateLookups(qc, org.id);
  };
  const custom = {
    scope: scopeRow(fields, ctx.locales),
    price: priceRow(
      fields.find((f) => f.name === "price")!,
      settings.currency,
    ),
    booking: bookingRow,
  };
  return (
    <>
      <PageHeader
        back={back}
        title={heading}
        badge={item ? <StatusBadge item={item} timeZone={ctx.timeZone} /> : null}
      />
      <WithAuditLog entityId={id}>
        <EntityEditor
          entityName={TicketType.name}
          schemaVersion={TicketType.schemaVersion}
          schema={TicketType.schema}
          fields={fields}
          resource={item}
          base={{ editionId: ctx.edition!.id, kind: "admission" }}
          locales={ctx.locales}
          defaultLocale={ctx.defaultLocale}
          canWrite={canWrite}
          canTranslate={can("translations:write")}
          custom={custom}
          create={(values) =>
            ops.create({ ...values, editionId: ctx.edition!.id, kind: "admission" })
          }
          update={(itemId, patch, ifMatch) => ops.update(itemId, patch, { ifMatch })}
          reload={(itemId) => ops.get(itemId)}
          onSaved={async (saved, created) => {
            await refresh(saved);
            if (created) await navigate({ to: paths.type(saved.id), replace: true });
          }}
          actions={
            item ? (
              <StatusActions
                item={item}
                name={name || t(TT.one)}
                ops={ops}
                hasStatus
                canPublish={canWrite}
                canDelete={canWrite}
                canRestore={canWrite}
                timeZone={ctx.timeZone}
                onDone={async (next, action) => {
                  if (action === "delete") {
                    await refresh(null);
                    await navigate({ to: paths.types });
                  } else await refresh(next);
                }}
              />
            ) : null
          }
        />
      </WithAuditLog>
    </>
  );
}
