/**
 * Pools (`allocations`): how many tickets may be sold. The edition's own pools are a tab of the
 * ticket types, which they count: types listed in one pool share it, so an early-bird pass and a
 * full-price pass in a pool of 5,000 never sell more than 5,000 together, each in its own sale
 * window. A session's pools other than its capacity are its sub-pools, edited in the session's
 * Tickets part (`session-tickets.tsx`) with the same dialog (`PoolDialog`).
 *
 * A pool's dialog holds its draft (`useRecordDraft`): a new one is created by its first save.
 */
import { msg } from "@openodeon/i18n";
import { PLACE_CAPACITY_MAX } from "@openodeon/schema";
import type { AllocationResource, TicketTypeResource } from "@openodeon/sdk";
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useQuery, type QueryKey } from "@tanstack/react-query";
import { Boxes, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { pickText, useEventCtx } from "../content/context.tsx";
import { useRecordDraft } from "../forms/record-draft.ts";
import { ChoicesWidget } from "../forms/widgets/basic.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  StatePanel,
  useDocumentTitle,
} from "../shell/page.tsx";
import { useTicketPaths } from "./paths.ts";
import { allTypesQuery, editionPoolsQuery, ticketKeys } from "./queries.ts";
import { TK, TypeTabs } from "./shared.tsx";
import { TT } from "./types.tsx";

export const PO = {
  intro: msg(
    "admin.tickets.pools.intro",
    "A pool is how many tickets may be sold. The types it lists share it: an early-bird and a full-price pass in one pool of 5,000 never sell more than 5,000 together, each on sale in its own window. A type sells only while every pool it draws from has room. A session's capacity is set on the session.",
  ),
  add: msg("admin.tickets.pools.add", "New pool"),
  newTitle: msg("admin.tickets.pools.new_title", "New pool"),
  editTitle: msg("admin.tickets.pools.edit_title", "Pool"),
  empty: msg(
    "admin.tickets.pools.empty",
    "No pool yet: the edition's passes and day tickets sell without a limit. Add a pool to cap how many of them are sold.",
  ),
  name: msg("admin.tickets.pools.name", "Name"),
  nameHelp: msg("field.allocation.name.help", "For your team. Buyers do not see it."),
  size: msg("admin.tickets.pools.size", "Size"),
  sizeHelp: msg(
    "admin.tickets.pools.size_help",
    "How many tickets of its types may be sold together. Leave empty for no limit. Lowering it below what is sold stops sales at once.",
  ),
  sizeInvalid: msg("admin.tickets.pools.size_invalid", "Enter a whole number from 0 to {max}."),
  types: msg("admin.tickets.pools.types", "Ticket types"),
  typesHelp: msg(
    "admin.tickets.pools.types_help",
    "The types that draw from this pool. Several types in one pool are tiers of one stock.",
  ),
  sessionTypesHelp: msg(
    "admin.tickets.pools.session_types_help",
    "The session ticket types that draw from this pool as well as from the session's capacity, such as 40 seats kept for pass holders.",
  ),
  noTypes: msg("admin.tickets.pools.no_types", "No ticket type to list yet."),
  unnamed: msg("admin.tickets.pools.unnamed", "Pool without a name"),
  noLimit: msg("admin.tickets.unlimited", "No limit"),
  save: msg("admin.tickets.pools.save", "Save the pool"),
  saving: msg("admin.tickets.saving", "Saving…"),
  saved: msg("admin.tickets.pools.saved", "Pool saved."),
  remove: msg("admin.tickets.pools.remove", "Delete"),
  removeOf: msg("admin.tickets.pools.remove_of", "Delete {name}"),
  editOf: msg("admin.tickets.pools.edit_of", "Edit {name}"),
  removeTitle: msg("admin.tickets.pools.remove_title", "Delete the pool “{name}”?"),
  removeBody: msg(
    "admin.tickets.pools.remove_body",
    "Its types stop counting against it: they sell without this limit.",
  ),
  removed: msg("admin.tickets.pools.removed", "Pool deleted."),
  changed: msg(
    "admin.tickets.pools.changed",
    "Someone else changed this pool meanwhile. Their version is shown now: make your change again.",
  ),
  columnTypes: msg("admin.tickets.pools.column.types", "Types"),
};

/** A pool's name for lists: its own, or that it has none. */
export function usePoolName(): (p: Pick<AllocationResource, "name">) => string {
  const t = useT();
  return (p) => p.name || t(PO.unnamed);
}

export function PoolsScreen() {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const poolName = usePoolName();
  const edition = ctx.edition!;
  const pools = useQuery(editionPoolsQuery(org.id, edition.id));
  const types = useQuery(allTypesQuery(org.id, edition.id));
  const [editing, setEditing] = useState<AllocationResource | "new" | null>(null);
  const [removing, setRemoving] = useState<AllocationResource | null>(null);
  const canWrite = can("tickets:write");
  useDocumentTitle(t(TK.pools));
  const typeName = (id: string) =>
    pickText(types.data?.find((x) => x.id === id)?.name, ctx.locales) ?? "";
  return (
    <>
      <PageHeader
        back={{ to: paths.types, label: t(TK.types) }}
        title={t(TK.pools)}
        description={t(PO.intro)}
        primaryAction={
          canWrite ? (
            <PrimaryActionButton onClick={() => setEditing("new")}>
              <Plus aria-hidden="true" />
              <span>{t(PO.add)}</span>
            </PrimaryActionButton>
          ) : null
        }
      />
      <TypeTabs current="pools" />
      {pools.isLoading || types.isLoading ? (
        <Loading shape="table" />
      ) : pools.error ? (
        <LoadError error={pools.error} retry={() => void pools.refetch()} />
      ) : !pools.data?.length ? (
        <StatePanel icon={<Boxes />} title={t(TK.pools)} description={t(PO.empty)} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(PO.name)}</Th>
              <Th className="text-end">{t(PO.size)}</Th>
              <Th>{t(PO.columnTypes)}</Th>
              {canWrite ? <Th className="w-0" /> : null}
            </Tr>
          </THead>
          <TBody>
            {pools.data.map((p) => (
              <Tr key={p.id}>
                <Td className="font-medium">{poolName(p)}</Td>
                <Td className="text-end tabular-nums">
                  {p.size === undefined ? t(PO.noLimit) : f.number(p.size)}
                </Td>
                <Td className="text-sm text-muted-foreground">
                  {(p.ticketTypeIds ?? []).map(typeName).filter(Boolean).join(", ")}
                </Td>
                {canWrite ? (
                  <Td>
                    <span className="flex justify-end gap-1">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t(PO.editOf, { name: poolName(p) })}
                        onClick={() => setEditing(p)}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t(PO.removeOf, { name: poolName(p) })}
                        onClick={() => setRemoving(p)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </span>
                  </Td>
                ) : null}
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <PoolDialog
        pool={editing}
        onClose={() => setEditing(null)}
        types={types.data ?? []}
        invalidates={[ticketKeys.poolLists(org.id)]}
      />
      <RemovePool
        pool={removing}
        onClose={() => setRemoving(null)}
        invalidates={[ticketKeys.poolLists(org.id)]}
      />
    </>
  );
}

/** Asks, then deletes a pool. */
export function RemovePool({
  pool,
  onClose,
  invalidates,
}: {
  pool: AllocationResource | null;
  onClose: () => void;
  invalidates: readonly QueryKey[];
}) {
  const t = useT();
  const poolName = usePoolName();
  const remove = useWrite({
    run: (p: AllocationResource) => api.allocations.delete(p.id, { ifMatch: p.updatedAt }),
    done: t(PO.removed),
    invalidates,
  });
  return (
    <ConfirmDialog
      open={pool !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t(PO.removeTitle, { name: pool ? poolName(pool) : "" })}
      description={t(PO.removeBody)}
      confirmLabel={t(PO.remove)}
      cancelLabel={t(TT.cancel)}
      destructive
      onConfirm={() => (pool ? remove.attempt(pool) : undefined)}
    />
  );
}

interface PoolDraft {
  name: string;
  size: string;
  ticketTypeIds: string[];
}

/** The record a new pool's draft starts from: one object, so the draft sees no newer one. */
const NEW_POOL: Partial<AllocationResource> = {};

const toDraft = (p: Partial<AllocationResource>): PoolDraft => ({
  name: p.name ?? "",
  size: p.size === undefined ? "" : String(p.size),
  ticketTypeIds: p.ticketTypeIds ?? [],
});

const sizeOf = (s: string): number | null | undefined => {
  const v = s.trim();
  if (v === "") return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= PLACE_CAPACITY_MAX ? n : null;
};

const toBody = (d: PoolDraft) => ({
  name: d.name.trim() || null,
  size: sizeOf(d.size) ?? null,
  ticketTypeIds: d.ticketTypeIds.length ? d.ticketTypeIds : null,
});

/**
 * A pool's dialog: its name, size and types. `pool` is the one to edit, "new" for a new one of
 * the edition or of `sessionId`, null when closed. `types` are those a pool may list.
 */
export function PoolDialog({
  pool,
  onClose,
  types,
  sessionId,
  invalidates,
}: {
  pool: AllocationResource | "new" | null;
  onClose: () => void;
  types: readonly TicketTypeResource[];
  sessionId?: string;
  invalidates: readonly QueryKey[];
}) {
  const t = useT();
  return (
    <Dialog
      open={pool !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t(pool === "new" ? PO.newTitle : PO.editTitle)}
    >
      {pool !== null ? (
        <PoolForm
          key={pool === "new" ? "new" : pool.id}
          pool={pool === "new" ? null : pool}
          types={types}
          sessionId={sessionId}
          invalidates={invalidates}
          onDone={onClose}
        />
      ) : null}
    </Dialog>
  );
}

function PoolForm({
  pool,
  types,
  sessionId,
  invalidates,
  onDone,
}: {
  pool: AllocationResource | null;
  types: readonly TicketTypeResource[];
  sessionId: string | undefined;
  invalidates: readonly QueryKey[];
  onDone: () => void;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const [theirs, setTheirs] = useState(false);
  const d = useRecordDraft<Partial<AllocationResource>, PoolDraft, Record<string, unknown>>(
    pool ?? NEW_POOL,
    {
      toDraft,
      toPatch: (from, draft) => {
        const a = toBody(from);
        const b = toBody(draft);
        if (!pool) {
          return Object.fromEntries(Object.entries(b).filter(([, v]) => v !== null));
        }
        return Object.fromEntries(
          Object.entries(b).filter(
            ([k, v]) => JSON.stringify(v) !== JSON.stringify(a[k as keyof typeof a]),
          ),
        );
      },
      send: (patch, base) =>
        base.id
          ? api.allocations.update(base.id, patch as never, { ifMatch: base.updatedAt! })
          : api.allocations.create({
              ...(patch as object),
              editionId: ctx.edition!.id,
              ...(sessionId ? { sessionId } : {}),
            } as never),
      read: () => api.allocations.get(pool!.id),
      done: t(PO.saved),
      invalidates,
      after: () => onDone(),
      failure: "inline",
    },
  );
  const sizeBad = sizeOf(d.draft.size) === null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sizeBad || (pool && !d.dirty)) return;
    setTheirs(false);
    const r = await d.save();
    if (r.status === "conflict" && (await d.resolve("theirs")).status === "saved") setTheirs(true);
  };
  const options = types.map((x) => ({
    value: x.id,
    label: { text: pickText(x.name, ctx.locales) ?? x.id },
  }));
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      {theirs ? <Alert tone="warning">{t(PO.changed)}</Alert> : null}
      <Field label={t(PO.name)} help={t(PO.nameHelp)}>
        <Input
          value={d.draft.name}
          maxLength={120}
          onChange={(e) => d.setDraft((x) => ({ ...x, name: e.target.value }))}
        />
      </Field>
      <Field
        label={t(PO.size)}
        help={sizeBad ? undefined : t(PO.sizeHelp)}
        error={sizeBad ? t(PO.sizeInvalid, { max: PLACE_CAPACITY_MAX }) : undefined}
      >
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          className="w-40"
          value={d.draft.size}
          placeholder={t(PO.noLimit)}
          onChange={(e) => d.setDraft((x) => ({ ...x, size: e.target.value }))}
        />
      </Field>
      <Field label={t(PO.types)} help={t(sessionId ? PO.sessionTypesHelp : PO.typesHelp)} group>
        {options.length ? (
          <ChoicesWidget
            field={{
              name: "ticketTypeIds",
              kind: "enum",
              label: { text: t(PO.types) },
              translatable: false,
              required: false,
              multiple: true,
              options,
            }}
            value={d.draft.ticketTypeIds}
            onChange={(v) =>
              d.setDraft((x) => ({ ...x, ticketTypeIds: Array.isArray(v) ? (v as string[]) : [] }))
            }
            disabled={false}
            locale={null}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t(PO.noTypes)}</p>
        )}
      </Field>
      {d.error ? <Alert tone="danger">{errorMessage(t, d.error)}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone} disabled={d.saving}>
          {t(TT.cancel)}
        </Button>
        <Button type="submit" disabled={d.saving || sizeBad || (!!pool && !d.dirty)}>
          {d.saving ? t(PO.saving) : t(PO.save)}
        </Button>
      </div>
    </form>
  );
}
