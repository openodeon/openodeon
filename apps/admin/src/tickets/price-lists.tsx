/**
 * An edition's price lists: named prices of its session ticket types ("Adult 12, Student 8"). A
 * session names one, and sells the types it prices at its prices; changing a price changes it for
 * every session that names the list. The list screen shows each list's prices; the form of one is
 * a row per session ticket type of the edition, its price typed in the edition's currency, an
 * empty price leaving the type out of the list.
 */
import { msg } from "@openodeon/i18n";
import type { PriceListResource, TicketTypeResource } from "@openodeon/sdk";
import { Alert, Button, Field, Input, Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Plus, Receipt, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { api, errorCode } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { WithAuditLog } from "../audit/audit.tsx";
import { invalidateLookups, pickText, useEventCtx } from "../content/context.tsx";
import { useRecordDraft } from "../forms/record-draft.ts";
import { F } from "../forms/schema-form.tsx";
import { FORM_ROWS_3XL, FormBar, SaveBar, SubmitButton } from "../forms/save-bar.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { LeaveGuard } from "../shell/leave-guard.tsx";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  StatePanel,
  useDocumentTitle,
} from "../shell/page.tsx";
import { useTicketPaths } from "./paths.ts";
import {
  allTypesQuery,
  priceListQuery,
  priceListsQuery,
  sessionsOfPriceListQuery,
  ticketKeys,
} from "./queries.ts";
import {
  ActionDialog,
  MoneyInput,
  NeedsSettings,
  TK,
  useMoney,
  usePriceInvalid,
  useTicketSettings,
} from "./shared.tsx";
import { TT } from "./types.tsx";

export const PLS = {
  intro: msg(
    "admin.tickets.price_lists.intro",
    "A price list prices session tickets, such as Adult 12 and Student 8. A session names one and sells the types it prices; changing a price here changes it for every session that names the list. Put a list on sessions from the sessions list, or in a session's Tickets part.",
  ),
  add: msg("admin.tickets.price_lists.add", "New price list"),
  one: msg("admin.tickets.price_lists.one", "Price list"),
  newOne: msg("admin.tickets.price_lists.new", "New price list"),
  empty: msg(
    "admin.tickets.price_lists.empty",
    "No price list yet. Create one to price the edition's session tickets.",
  ),
  name: msg("admin.tickets.price_lists.name", "Name"),
  nameHelp: msg("field.allocation.name.help", "For your team. Buyers do not see it."),
  prices: msg("admin.tickets.price_lists.prices", "Prices"),
  pricesHelp: msg(
    "admin.tickets.price_lists.prices_help",
    "In {currency}, tax included. A type without a price is not sold with this list.",
  ),
  type: msg("admin.tickets.price_lists.column.type", "Ticket type"),
  price: msg("admin.tickets.price_lists.column.price", "Price"),
  priceOf: msg("admin.tickets.price_lists.price_of", "Price of {type}"),
  notSold: msg("admin.tickets.price_lists.not_sold", "Not sold"),
  noSessionTypes: msg(
    "admin.tickets.price_lists.no_session_types",
    "The edition has no session ticket type yet. Create one valid for one session, such as Adult, then price it here.",
  ),
  newType: msg("admin.tickets.price_lists.new_type", "New ticket type"),
  unknownType: msg("admin.tickets.price_lists.unknown_type", "A type that is no longer sold"),
  draft: msg("admin.tickets.price_lists.draft", "Draft"),
  sessions: msg(
    "admin.tickets.price_lists.sessions",
    "{count, plural, =0 {No session names it.} one {# session names it.} other {# sessions name it.}}",
  ),
  save: msg("admin.editor.save", "Save"),
  create: msg("admin.editor.create", "Create"),
  saving: msg("admin.tickets.saving", "Saving…"),
  saved: msg("admin.tickets.price_lists.saved", "Price list saved."),
  created: msg("admin.tickets.price_lists.created", "Price list created."),
  unsaved: msg("admin.editor.unsaved", "You have unsaved changes."),
  discard: msg("admin.editor.discard", "Discard changes"),
  remove: msg("admin.tickets.price_lists.remove", "Delete"),
  removeTitle: msg("admin.tickets.price_lists.remove_title", "Delete the price list “{name}”?"),
  removeBody: msg(
    "admin.tickets.price_lists.remove_body",
    "Sessions that name it would sell nothing, so a list that sessions name cannot be deleted: give them another list first.",
  ),
  removed: msg("admin.tickets.price_lists.removed", "Price list deleted."),
  inUse: msg(
    "admin.tickets.price_lists.in_use",
    "Sessions still name this price list. Give them another one, then delete it.",
  ),
  conflict: msg(
    "admin.tickets.price_lists.conflict",
    "Someone else changed this price list after you opened it.",
  ),
  reload: msg("admin.editor.conflict.reload", "Reload their version"),
  overwrite: msg("admin.editor.conflict.overwrite", "Overwrite with mine"),
  nameRequired: msg("admin.form.error.required", "Fill in this field."),
};

export function PriceListsScreen() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const money = useMoney();
  const { q, settings } = useTicketSettings();
  const edition = ctx.edition!;
  const lists = useQuery(priceListsQuery(org.id, edition.id));
  const types = useQuery(allTypesQuery(org.id, edition.id));
  useDocumentTitle(t(TK.priceLists));
  const canWrite = can("tickets:write");
  const header = (
    <PageHeader
      title={t(TK.priceLists)}
      description={settings ? t(PLS.intro) : undefined}
      primaryAction={
        canWrite && settings ? (
          <PrimaryActionButton asChild>
            <Link to={paths.priceList("new")}>
              <Plus aria-hidden="true" />
              <span>{t(PLS.add)}</span>
            </Link>
          </PrimaryActionButton>
        ) : null
      }
    />
  );
  if (q.isLoading || lists.isLoading || types.isLoading) return <Loading shape="table" />;
  const error = q.error ?? lists.error ?? types.error;
  if (error) return <LoadError error={error} retry={() => void lists.refetch()} />;
  if (!settings) {
    return (
      <>
        {header}
        <NeedsSettings />
      </>
    );
  }
  const typeName = (id: string) =>
    pickText(types.data?.find((x) => x.id === id)?.name, ctx.locales) ?? t(PLS.unknownType);
  return (
    <>
      {header}
      {!lists.data?.length ? (
        <StatePanel icon={<Receipt />} title={t(TK.priceLists)} description={t(PLS.empty)} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(PLS.name)}</Th>
              <Th>{t(PLS.prices)}</Th>
            </Tr>
          </THead>
          <TBody>
            {lists.data.map((l) => (
              <Tr key={l.id}>
                <Td className="font-medium">
                  <Link to={paths.priceList(l.id)} className="hover:underline">
                    {l.name}
                  </Link>
                </Td>
                <Td className="text-sm text-muted-foreground">
                  {l.prices
                    .map((r) => `${typeName(r.ticketTypeId)} ${money(r.price, settings.currency)}`)
                    .join(" · ")}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </>
  );
}

/** One price list: `listId` is "new" for a new one. */
export function PriceListScreen({ listId }: { listId: string }) {
  const id = listId === "new" ? null : listId;
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const { q: settingsQ, settings } = useTicketSettings();
  const q = useQuery(priceListQuery(org.id, id));
  const types = useQuery(allTypesQuery(org.id, ctx.edition!.id));
  const back = { to: paths.priceLists, label: t(TK.priceLists) };
  const heading = id ? q.data?.name || t(PLS.one) : t(PLS.newOne);
  useDocumentTitle(heading);
  if ((id && q.isLoading) || settingsQ.isLoading || types.isLoading)
    return <Loading shape="form" />;
  const error = (id ? q.error : null) ?? settingsQ.error ?? types.error;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t(PLS.one)} />
        <LoadError error={error} retry={() => void q.refetch()} />
      </>
    );
  }
  if (!settings) {
    return (
      <>
        <PageHeader back={back} title={heading} />
        <NeedsSettings />
      </>
    );
  }
  return (
    <>
      <PageHeader back={back} title={heading} />
      <WithAuditLog entityId={id}>
        <PriceListForm
          key={id ?? "new"}
          list={id ? (q.data ?? null) : null}
          types={types.data ?? []}
          currency={settings.currency}
        />
      </WithAuditLog>
    </>
  );
}

interface Draft {
  name: string;
  /** Each session type's price as the record holds it, absent when the list does not price it. */
  prices: Record<string, number>;
  /** The types whose typed price cannot be read. */
  invalid: string[];
}

const toDraft = (l: PriceListResource | null): Draft => ({
  name: l?.name ?? "",
  prices: Object.fromEntries((l?.prices ?? []).map((r) => [r.ticketTypeId, r.price])),
  invalid: [],
});

function PriceListForm({
  list,
  types,
  currency,
}: {
  list: PriceListResource | null;
  types: readonly TicketTypeResource[];
  currency: string;
}) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const paths = useTicketPaths();
  const priceInvalid = usePriceInvalid();
  const canWrite = can("tickets:write");
  const sessionTypes = useMemo(() => types.filter((x) => x.scope === "session"), [types]);
  /** The rows in the order of the types, and those the list prices of types no longer sold. */
  const order = useMemo(() => {
    const known = sessionTypes.map((x) => x.id);
    const others = (list?.prices ?? [])
      .map((r) => r.ticketTypeId)
      .filter((x) => !known.includes(x));
    return [...known, ...others];
  }, [sessionTypes, list]);
  const rowsOf = (d: Draft) =>
    order.flatMap((typeId) =>
      d.prices[typeId] === undefined ? [] : [{ ticketTypeId: typeId, price: d.prices[typeId]! }],
    );
  const d = useRecordDraft(list, {
    toDraft,
    toPatch: (from, draft) => {
      const body = { name: draft.name.trim(), prices: rowsOf(draft) };
      if (!list) return JSON.stringify(toDraft(null)) === JSON.stringify(draft) ? {} : body;
      const patch: Record<string, unknown> = {};
      if (body.name !== from.name.trim()) patch.name = body.name;
      if (JSON.stringify(body.prices) !== JSON.stringify(rowsOf(from))) patch.prices = body.prices;
      return patch;
    },
    send: (patch, base) =>
      base
        ? api.priceLists.update(base.id, patch as never, { ifMatch: base.updatedAt })
        : api.priceLists.create({ ...(patch as object), editionId: ctx.edition!.id } as never),
    read: () => api.priceLists.get(list!.id),
    done: (_saved, was) => t(was ? PLS.saved : PLS.created),
    invalidates: [ticketKeys.priceListLists(org.id), ticketKeys.sessionTicketLists(org.id)],
    after: async (saved, was) => {
      qc.setQueryData(ticketKeys.priceList(org.id, saved!.id), saved);
      await invalidateLookups(qc, org.id);
      if (!was) await navigate({ to: paths.priceList(saved!.id), replace: true });
    },
    failure: "inline",
  });
  const { draft, setDraft, dirty } = d;
  const [submitted, setSubmitted] = useState(false);
  const nameMissing = draft.name.trim() === "";
  const sessions = useQuery({
    ...sessionsOfPriceListQuery(org.id, ctx.edition!.id, list?.id ?? ""),
    enabled: Boolean(list),
  });
  const [removing, setRemoving] = useState(false);
  const remove = useWrite({
    run: () => api.priceLists.delete(list!.id, { ifMatch: d.base!.updatedAt }),
    done: t(PLS.removed),
    invalidates: [ticketKeys.priceListLists(org.id)],
    after: async () => {
      await invalidateLookups(qc, org.id);
      await navigate({ to: paths.priceLists });
    },
    failure: "inline",
  });
  const typeOf = (id: string) => types.find((x) => x.id === id);
  return (
    <form
      noValidate
      className={`flex flex-col gap-6 ${FORM_ROWS_3XL}`}
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(true);
        if (nameMissing || draft.invalid.length) return;
        void d.save();
      }}
    >
      {list && canWrite ? (
        <FormBar>
          <p className="text-sm text-muted-foreground">
            {sessions.data ? t(PLS.sessions, { count: sessions.data.length }) : null}
          </p>
          <Button type="button" variant="ghost" onClick={() => setRemoving(true)}>
            <Trash2 aria-hidden="true" />
            {t(PLS.remove)}
          </Button>
        </FormBar>
      ) : null}
      {!canWrite ? <Alert tone="info">{t(TK.readOnly)}</Alert> : null}
      {d.conflict ? (
        <Alert
          tone="warning"
          action={
            <span className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void d.resolve("theirs")}>
                {t(PLS.reload)}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void d.resolve("mine")}>
                {t(PLS.overwrite)}
              </Button>
            </span>
          }
        >
          {t(PLS.conflict)}
        </Alert>
      ) : null}
      <div className="flex flex-col gap-6 rounded-lg border bg-surface p-4 sm:p-6">
        <Field
          label={t(PLS.name)}
          help={t(PLS.nameHelp)}
          error={submitted && nameMissing ? t(PLS.nameRequired) : undefined}
          requiredLabel={t(F.required)}
        >
          <Input
            value={draft.name}
            maxLength={120}
            disabled={!canWrite}
            onChange={(e) => setDraft((x) => ({ ...x, name: e.target.value }))}
          />
        </Field>
        <Field label={t(PLS.prices)} help={t(PLS.pricesHelp, { currency })} group>
          {order.length === 0 ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-sm text-muted-foreground">{t(PLS.noSessionTypes)}</p>
              {canWrite ? (
                <Button asChild size="sm" variant="outline">
                  <Link to={paths.type("new")}>{t(PLS.newType)}</Link>
                </Button>
              ) : null}
            </div>
          ) : (
            <Table>
              <THead>
                <Tr>
                  <Th>{t(PLS.type)}</Th>
                  <Th className="text-end">{t(PLS.price)}</Th>
                </Tr>
              </THead>
              <TBody>
                {order.map((typeId) => {
                  const type = typeOf(typeId);
                  const name = type ? (pickText(type.name, ctx.locales) ?? "") : t(PLS.unknownType);
                  const bad = draft.invalid.includes(typeId);
                  return (
                    <Tr key={typeId}>
                      <Td>
                        <span className="flex flex-wrap items-center gap-2">
                          {name}
                          {type?.status === "draft" ? (
                            <span className="text-xs text-muted-foreground">({t(PLS.draft)})</span>
                          ) : null}
                        </span>
                        {bad ? (
                          <p role="alert" className="mt-1 text-xs text-destructive">
                            {priceInvalid(currency)}
                          </p>
                        ) : null}
                      </Td>
                      <Td className="text-end">
                        <MoneyInput
                          value={draft.prices[typeId]}
                          currency={currency}
                          label={t(PLS.priceOf, { type: name })}
                          placeholder={t(PLS.notSold)}
                          invalid={bad}
                          disabled={!canWrite}
                          onChange={(minor) =>
                            setDraft((x) => {
                              const prices = { ...x.prices };
                              if (typeof minor === "number") prices[typeId] = minor;
                              else delete prices[typeId];
                              const invalid = x.invalid.filter((i) => i !== typeId);
                              return {
                                ...x,
                                prices,
                                invalid: minor === null ? [...invalid, typeId] : invalid,
                              };
                            })
                          }
                        />
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
        </Field>
      </div>
      {d.error ? <Alert tone="danger">{errorMessage(t, d.error)}</Alert> : null}
      <LeaveGuard unsaved={() => dirty && !d.saving} />
      {canWrite ? (
        <SaveBar
          dirty={dirty && !!list}
          unsaved={t(PLS.unsaved)}
          discard={t(PLS.discard)}
          onDiscard={() => d.discard()}
        >
          <SubmitButton pending={d.saving} creating={!list} disabled={d.saving || !dirty}>
            {d.saving ? t(PLS.saving) : list ? t(PLS.save) : t(PLS.create)}
          </SubmitButton>
        </SaveBar>
      ) : null}
      {list ? (
        <ActionDialog
          open={removing}
          onClose={() => {
            setRemoving(false);
            remove.reset();
          }}
          title={t(PLS.removeTitle, { name: list.name })}
          description={t(PLS.removeBody)}
          actionLabel={t(PLS.remove)}
          cancelLabel={t(TT.cancel)}
          destructive
          busy={remove.isPending}
          onAction={() => remove.mutate()}
        >
          {sessions.data?.length ? (
            <p className="text-sm text-muted-foreground">
              {t(PLS.sessions, { count: sessions.data.length })}
            </p>
          ) : null}
          {remove.error ? (
            <Alert tone="danger">
              {errorCode(remove.error) === "in_use" ? t(PLS.inUse) : errorMessage(t, remove.error)}
            </Alert>
          ) : null}
        </ActionDialog>
      ) : null}
    </form>
  );
}
