/** An edition's overview, and what it holds of the event's participants, places and partners. */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Input,
  OptionList,
  SortableList,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";
import {
  CopyPlus,
  Handshake,
  ListOrdered,
  MapPin,
  Plus,
  Settings,
  Star,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { allEntriesQuery, contentKeys } from "../content/queries.ts";
import { useWrite } from "../api/write.ts";
import { errorCode } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import {
  editionDays,
  invalidateLookups,
  isVenue,
  itemLabel,
  pickText,
  useEventCtx,
  useLookup,
  type LookupTarget,
} from "../content/context.tsx";
import {
  resourceApi,
  resourceByKey,
  type Resource,
  type ResourceConfig,
} from "../content/resources.ts";
import { ST, StatusBadge } from "../content/status.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  useDocumentTitle,
} from "../shell/page.tsx";
import { ResourceTabs, useBasePath } from "./content.tsx";
import { EditionDashboard } from "./edition-dashboard.tsx";
import { NotFoundPage } from "./not-found.tsx";

const ED = {
  dates: msg("admin.edition.dates", "{start} to {end}"),
  dayStarts: msg("admin.edition.day_starts", "Festival days start at {time}"),
  settings: msg("admin.nav.edition_settings", "Edition settings"),
};

export function EditionOverviewPage() {
  const t = useT();
  const f = useFormat();
  const { locale } = useI18n();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const edition = ctx.edition!;
  const name = pickText(edition.name, [locale, ...ctx.locales]) ?? "";
  useDocumentTitle(name);
  const p = { org: org.slug, event: ctx.event.slug, edition: edition.id };
  const days = editionDays(edition);
  // A venue's settings are the event's: its one edition's are a tab of them.
  const settings = isVenue(ctx.event)
    ? `/o/${p.org}/e/${p.event}/settings`
    : `/o/${p.org}/e/${p.event}/ed/${p.edition}/settings`;
  // Translators land on the translation view: it is the screen they can use.
  if (can("translations:write") && !can("content:write"))
    return <Navigate to={`/o/${p.org}/e/${p.event}/ed/${p.edition}/translations`} replace />;
  return (
    <>
      <PageHeader
        title={name}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to={settings}>
              <Settings aria-hidden="true" />
              <span>{t(ED.settings)}</span>
            </Link>
          </Button>
        }
      />
      <EditionDashboard
        dates={
          <>
            {days ? (
              <>
                {t(ED.dates, {
                  start: f.date(days[0], "long"),
                  end: f.date(days[1], "long"),
                })}
                {" · "}
              </>
            ) : null}
            {t(ED.dayStarts, { time: edition.dayStartsAt ?? "00:00" })}
          </>
        }
      />
    </>
  );
}

/** Words every list of entries shares. */
const EN = {
  saveOrder: msg("admin.list.reorder.save", "Save the order"),
  orderSaved: msg("admin.list.reorder.saved", "Order saved."),
  reset: msg("admin.lineup.reset", "Undo the changes"),
  edit: msg("admin.lineup.edit", "Edit"),
  orderChanged: msg("admin.lineup.order_changed", "The order changed. Save it to keep it."),
  here: msg("admin.entries.here", "In this edition"),
  from: msg("admin.entries.from", "Add from another edition"),
  fromTitle: msg("admin.entries.from_title", "Add from another edition"),
  fromHelp: msg(
    "admin.entries.from_help",
    "Adds everything that edition holds and this one does not, after what is here, in the same order. Nothing is copied: both editions show the same items.",
  ),
  fromPick: msg("admin.entries.from_pick", "Find an edition"),
  fromNone: msg("admin.entries.from_none", "This event has no other edition."),
  fromCount: msg(
    "admin.entries.from_count",
    "{count, plural, =0 {Nothing to add} one {Add # item} other {Add # items}}",
  ),
  fromDone: msg(
    "admin.entries.from_done",
    "{count, plural, one {# item added.} other {# items added.}}",
  ),
  rank: msg("field.lineupEntry.rank.label", "Billing rank"),
  rankOf: msg("admin.lineup.rank_of", "Billing rank of {name}"),
  headliner: msg("admin.lineup.headliner", "Headliner"),
  rankSaved: msg("admin.lineup.rank_saved", "Rank saved."),
};

/** What differs between the lists of entries: their words, and what an entry carries. */
interface EntriesKind {
  add: MessageDescriptor;
  addTitle: MessageDescriptor;
  addHelp: MessageDescriptor;
  create: MessageDescriptor;
  added: MessageDescriptor;
  empty: MessageDescriptor;
  editEntry: MessageDescriptor;
  icon: LucideIcon;
  /** The entry carries a billing rank, set in the list. */
  rank?: true;
  /** What an entry carries over from another edition's, besides the item. */
  carried?: readonly string[];
  /** Offers to add what another edition holds: places and partners come back, a lineup does not. */
  fromEdition?: true;
}

const KINDS: Record<string, EntriesKind> = {
  lineup: {
    add: msg("admin.lineup.add", "Add a participant"),
    addTitle: msg("admin.lineup.add_title", "Add to the lineup"),
    addHelp: msg(
      "admin.lineup.add_help",
      "Participants belong to the event and can be on the lineup of several editions.",
    ),
    create: msg("admin.lineup.create_participant", "Create a participant"),
    added: msg("admin.lineup.added", "Added to the lineup."),
    empty: msg("admin.lineup.empty", "Nobody on the lineup yet."),
    editEntry: msg("admin.lineup.edit_entry", "Edit the entry of {name}"),
    icon: ListOrdered,
    rank: true,
  },
  "place-entries": {
    add: msg("admin.place_entries.add", "Add a place"),
    addTitle: msg("admin.place_entries.add_title", "Add a place to this edition"),
    addHelp: msg(
      "admin.place_entries.add_help",
      "Pick a place of the event, or create one when it is not there yet.",
    ),
    create: msg("admin.place_entries.create", "Create a place"),
    added: msg("admin.place_entries.added", "Added to this edition."),
    empty: msg("admin.place_entries.empty", "This edition has no place yet."),
    editEntry: msg("admin.entries.edit_entry", "Edit how {name} is in this edition"),
    icon: MapPin,
    fromEdition: true,
  },
  "partner-entries": {
    add: msg("admin.partner_entries.add", "Add a partner"),
    addTitle: msg("admin.partner_entries.add_title", "Add a partner to this edition"),
    addHelp: msg(
      "admin.partner_entries.add_help",
      "Pick a partner of the event, or create one when it is not there yet.",
    ),
    create: msg("admin.partner_entries.create", "Create a partner"),
    added: msg("admin.partner_entries.added", "Added to this edition."),
    empty: msg("admin.partner_entries.empty", "This edition has no partner yet."),
    editEntry: msg("admin.entries.edit_entry", "Edit how {name} is in this edition"),
    icon: Handshake,
    carried: ["tagIds"],
    fromEdition: true,
  },
};

export function EntriesPage({ resourceKey }: { resourceKey: string }) {
  const r = resourceByKey(resourceKey);
  const kind = KINDS[resourceKey];
  if (!r?.entryOf || !kind) return <NotFoundPage />;
  return <Entries key={resourceKey} r={r} entryOf={r.entryOf} kind={kind} />;
}

/**
 * What an edition holds of the event's participants, places or partners: add one from the event's,
 * or all of another edition's, reorder them, and for a lineup set the billing rank.
 */
function Entries({
  r,
  entryOf,
  kind,
}: {
  r: ResourceConfig;
  entryOf: NonNullable<ResourceConfig["entryOf"]>;
  kind: EntriesKind;
}) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const editionId = ctx.edition!.id;
  useDocumentTitle(t(r.many));
  const ops = resourceApi(r.group);
  const entries = useQuery(allEntriesQuery(org.id, r.key, ops, editionId));
  const library = useLookup(entryOf.target as LookupTarget);
  const [order, setOrder] = useState<Resource[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [carrying, setCarrying] = useState(false);
  useEffect(() => setOrder(null), [entries.data]);
  const rows = order ?? entries.data ?? [];
  const itemOf = (e: Resource) => String(e[entryOf.field]);
  const name = (e: Resource) =>
    itemLabel(entryOf.target, library.byId.get(itemOf(e)), ctx.locales, itemOf(e).slice(0, 8));
  const here = useMemo(
    () => new Set((entries.data ?? []).map((e) => String(e[entryOf.field]))),
    [entries.data, entryOf.field],
  );
  const canWrite = can("content:write");
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: contentKeys.list(org.id, r.key) });
    await invalidateLookups(qc, org.id);
  };
  const stale = [contentKeys.list(org.id, r.key), contentKeys.lookups(org.id)];
  // A failure shows in the dialog, next to the list it concerns.
  const add = useWrite({
    run: async (id: string) => {
      await ops.create({ editionId, [entryOf.field]: id });
      setAdding(false);
    },
    done: t(kind.added),
    invalidates: stale,
    failure: "inline",
  });
  const saveOrder = useWrite({
    run: (next: Resource[]) =>
      ops.reorder!({ items: next.map((e, i) => ({ id: e.id, position: i })) }),
    done: t(EN.orderSaved),
    invalidates: stale,
  });
  const saving = saveOrder.isPending;
  const setRank = async (e: Resource, rank: number | null) => {
    if ((e.rank ?? null) === rank) return;
    try {
      await ops.update(e.id, { rank }, { ifMatch: e.updatedAt });
      toast({ title: t(EN.rankSaved), tone: "success" });
      await refresh();
    } catch (err) {
      toast({
        title: errorCode(err) === "version_mismatch" ? t(ST.changed) : errorMessage(t, err),
        tone: "danger",
      });
      await refresh();
    }
  };
  const options = (library.items ?? [])
    .map((p) => ({
      value: p.id,
      label: itemLabel(entryOf.target, p, ctx.locales, p.id),
      hint: here.has(p.id) ? t(EN.here) : undefined,
      disabled: here.has(p.id),
    }))
    // What can be added first; what is in the edition already after, in the same order.
    .sort((a, b) => Number(a.disabled) - Number(b.disabled));
  return (
    <>
      <PageHeader
        title={t(r.many)}
        actions={
          canWrite && kind.fromEdition && !isVenue(ctx.event) ? (
            <Button variant="outline" size="sm" onClick={() => setCarrying(true)}>
              <CopyPlus aria-hidden="true" />
              <span>{t(EN.from)}</span>
            </Button>
          ) : null
        }
        primaryAction={
          canWrite ? (
            <PrimaryActionButton onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              <span>{t(kind.add)}</span>
            </PrimaryActionButton>
          ) : null
        }
      />
      <ResourceTabs current={r} />
      {entries.isLoading ? (
        <Loading shape="list" />
      ) : entries.error ? (
        <LoadError error={entries.error} retry={() => entries.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<kind.icon />} title={t(kind.empty)} />
      ) : (
        <div className="flex flex-col gap-3">
          {order ? (
            <Alert
              tone="warning"
              action={
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => order && saveOrder.mutate(order)}
                    disabled={saving}
                  >
                    {t(EN.saveOrder)}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setOrder(null)}
                    disabled={saving}
                  >
                    {t(EN.reset)}
                  </Button>
                </span>
              }
            >
              {t(EN.orderChanged)}
            </Alert>
          ) : null}
          <SortableList
            items={rows}
            getId={(e) => e.id}
            itemLabel={name}
            disabled={!canWrite || saving}
            onReorder={setOrder}
            renderItem={({ item, index, handle, moveButtons }) => (
              <div className="flex flex-wrap items-center gap-3 rounded-md border bg-surface px-3 py-2">
                {handle}
                <span className="w-6 text-end font-mono text-xs text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
                <span className="flex min-w-40 flex-1 items-center gap-2">
                  <Link
                    to={`${base}/c/${entryOf.resource}/${itemOf(item)}`}
                    className="truncate font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    {name(item)}
                  </Link>
                  {kind.rank && item.rank === 1 ? (
                    <Badge tone="primary">
                      <Star aria-hidden="true" />
                      {t(EN.headliner)}
                    </Badge>
                  ) : null}
                </span>
                {kind.rank ? (
                  <label className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground">{t(EN.rank)}</span>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1}
                      defaultValue={typeof item.rank === "number" ? item.rank : ""}
                      disabled={!canWrite}
                      aria-label={t(EN.rankOf, { name: name(item) })}
                      className="h-8 w-20"
                      onBlur={(ev) => {
                        const v = ev.target.value.trim();
                        const n = v === "" ? null : Math.max(1, Math.round(Number(v)));
                        if (v === "" || Number.isFinite(n)) void setRank(item, n);
                      }}
                    />
                  </label>
                ) : null}
                {/* As wide in every row, whatever the status: the rows stay in columns. */}
                <span className="flex sm:w-28">
                  <StatusBadge item={item} timeZone={ctx.timeZone} />
                </span>
                {moveButtons}
                <Button asChild variant="ghost" size="sm">
                  <Link
                    to={`${base}/c/${r.key}/${item.id}`}
                    aria-label={t(kind.editEntry, { name: name(item) })}
                  >
                    {t(EN.edit)}
                  </Link>
                </Button>
              </div>
            )}
          />
        </div>
      )}
      <Dialog
        open={adding}
        onOpenChange={(o) => {
          setAdding(o);
          if (!o) add.reset();
        }}
        title={t(kind.addTitle)}
        description={t(kind.addHelp)}
        footer={
          <Button asChild variant="outline">
            <Link to={`${base}/c/${entryOf.resource}/new`}>{t(kind.create)}</Link>
          </Button>
        }
      >
        {add.error ? <Alert tone="danger">{errorMessage(t, add.error)}</Alert> : null}
        <Card className="p-1">
          <OptionList
            options={options}
            selected={[]}
            loading={library.isLoading}
            searchPlaceholder={t(kind.add)}
            onPick={(id) => add.mutate(id)}
          />
        </Card>
      </Dialog>
      {kind.fromEdition ? (
        <FromEdition
          open={carrying}
          onOpenChange={setCarrying}
          r={r}
          entryOf={entryOf}
          carried={kind.carried ?? []}
          here={here}
          onDone={refresh}
        />
      ) : null}
    </>
  );
}

/**
 * Adds to this edition what another one holds and this one does not: one entry each, for the same
 * items, after what is here and in the other edition's order.
 */
function FromEdition({
  open,
  onOpenChange,
  r,
  entryOf,
  carried,
  here,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  r: ResourceConfig;
  entryOf: NonNullable<ResourceConfig["entryOf"]>;
  carried: readonly string[];
  here: ReadonlySet<string>;
  onDone: () => Promise<void>;
}) {
  const t = useT();
  const toast = useToast();
  const { org } = useOrg();
  const { locale } = useI18n();
  const ctx = useEventCtx();
  const ops = resourceApi(r.group);
  const editions = useLookup("edition");
  const others = editions.items.filter((e) => e.id !== ctx.edition!.id);
  const [from, setFrom] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const theirs = useQuery({
    ...allEntriesQuery(org.id, r.key, ops, from),
    enabled: open && from !== null,
  });
  const missing = (theirs.data ?? []).filter((e) => !here.has(String(e[entryOf.field])));
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setFrom(null);
      setError(null);
    }
  };
  const run = async () => {
    setBusy(true);
    setError(null);
    let added = 0;
    try {
      // One at a time, so the entries take their positions in the other edition's order.
      for (const e of missing) {
        await ops.create({
          editionId: ctx.edition!.id,
          [entryOf.field]: e[entryOf.field],
          ...Object.fromEntries(carried.filter((f) => e[f] !== undefined).map((f) => [f, e[f]])),
        });
        added += 1;
      }
      toast({ title: t(EN.fromDone, { count: added }), tone: "success" });
      close(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      if (added) await onDone();
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={t(EN.fromTitle)}
      description={t(EN.fromHelp)}
      footer={
        <Button
          onClick={() => void run()}
          disabled={busy || from === null || theirs.isLoading || missing.length === 0}
        >
          {t(EN.fromCount, { count: from === null || theirs.isLoading ? 0 : missing.length })}
        </Button>
      }
    >
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      {!editions.isLoading && others.length === 0 ? (
        <Alert tone="info">{t(EN.fromNone)}</Alert>
      ) : (
        <Card className="p-1">
          <OptionList
            options={others.map((e) => ({
              value: e.id,
              label: pickText(e.name, [locale, ...ctx.locales]) ?? e.id,
            }))}
            selected={from ? [from] : []}
            loading={editions.isLoading}
            searchPlaceholder={t(EN.fromPick)}
            onPick={setFrom}
          />
        </Card>
      )}
    </Dialog>
  );
}
