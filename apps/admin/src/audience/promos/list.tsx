/**
 * The banners: what the edition open runs (its `PromoEntry` rows, each with its promo's image,
 * partner, slots, dates and status, and its views, clicks and click rate for roles that read
 * insights), and every banner of the event as a second tab (`?tab=all`), where one this edition
 * does not run is added to it. A banner belongs to the event and an entry puts it in an edition,
 * as partners do.
 */
import { msg } from "@openodeon/i18n";
import type { PromoEntryResource, PromoResource } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  Card,
  cn,
  Dialog,
  OptionList,
  Tooltip,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { CalendarPlus, GalleryThumbnails, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { invalidateLookups, itemLabel, useEventCtx, useLookup } from "../../content/context.tsx";
import { useMayDelete, type EntriesOf } from "../../content/published-entries.ts";
import type { Resource, ResourceApi } from "../../content/resources.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { insightsQuery } from "../../insights/queries.ts";
import { useNow } from "../../shell/now.ts";
import { promoKeys } from "./queries.ts";
import { IN } from "../../insights/strings.ts";
import { DataList, type Column } from "../../lists/data-list.tsx";
import { previewSource } from "../../media/variants.ts";
import { PageHeader, PrimaryActionButton, useDocumentTitle } from "../../shell/page.tsx";
import { useAudiencePaths } from "../paths.ts";
import { placementsOf, promoRange, useSlotLabel } from "./model.ts";

export const PL = {
  title: msg("admin.promos.title", "Banners"),
  tabHere: msg("admin.entries.tab", "This edition"),
  tabAll: msg("admin.promos.tab.all", "All banners"),
  add: msg("admin.promos.add", "Add a banner"),
  addTitle: msg("admin.promos.add_title", "Add a banner to this edition"),
  addHelp: msg(
    "admin.promos.add_help",
    "Pick a banner of the event, or create one when it is not there yet.",
  ),
  create: msg("admin.promos.create", "Create a banner"),
  added: msg("admin.promos.added", "Added to this edition."),
  here: msg("admin.entries.here", "In this edition"),
  addHere: msg("admin.promos.add_here", "Add to this edition"),
  addHereOf: msg("admin.promos.add_here_of", "Add {name} to this edition"),
  image: msg("admin.promos.column.image", "Image"),
  partner: msg("admin.promos.column.partner", "Partner"),
  slots: msg("admin.promos.column.slots", "Shows"),
  dates: msg("admin.promos.column.dates", "Dates"),
  edition: msg("admin.promos.column.edition", "This edition"),
  always: msg("admin.promos.dates.always", "While published"),
  from: msg("admin.promos.dates.from", "From {start}"),
  until: msg("admin.promos.dates.until", "Until {end}"),
  between: msg("admin.promos.dates.between", "{start} to {end}"),
  ended: msg("admin.promos.dates.ended", "Ended"),
  notYet: msg("admin.promos.dates.not_yet", "Not started"),
  nowhere: msg("admin.promos.slots.nowhere", "Nowhere"),
  weight: msg("admin.promos.slots.weight", "{slot}, weight {weight}"),
  views: msg("admin.promos.column.views", "Views"),
  clicks: msg("admin.insights.col.clicks", "Clicks"),
  rate: msg("admin.insights.col.click_rate", "Click rate"),
  numbersOver: msg(
    "admin.promos.numbers_over",
    "Views and clicks from {start} to {end}, on the website and in the app.",
  ),
  empty: msg(
    "admin.promos.empty",
    "This edition runs no banner yet. Add one with Add a banner: pick a banner of the event or create one, with its image, its link and where it shows.",
  ),
  emptyAll: msg(
    "admin.promos.empty_all",
    "The event has no banner yet. Create one with the New button: an image of 1200 × 360 pixels, a link, and the places it shows in.",
  ),
};

/** The entries of a promo, which a role that cannot publish leaves alone when they are published. */
export const PROMO_ENTRIES: EntriesOf = {
  key: "promo-entries",
  ops: api.promoEntries as unknown as ResourceApi,
  field: "promoId",
};

/** The banner's image, wide, at its own proportions, or a muted box while there is none. */
function PromoThumb({ media }: { media: Resource | undefined }) {
  const src = media ? previewSource(media, 120) : null;
  const ratio =
    typeof media?.width === "number" && typeof media?.height === "number"
      ? `${media.width} / ${media.height}`
      : "10 / 3";
  return (
    <span
      className="flex w-28 shrink-0 items-center justify-center overflow-hidden rounded-sm border bg-muted"
      style={{ aspectRatio: ratio }}
    >
      {src ? (
        <img src={src} alt="" className="size-full object-cover" loading="lazy" decoding="async" />
      ) : (
        <GalleryThumbnails className="size-4 text-muted-foreground" aria-hidden="true" />
      )}
    </span>
  );
}

export function PromosScreen() {
  const t = useT();
  const search = useSearch({ strict: false }) as { tab?: string };
  const tab = search.tab === "all" ? "all" : "here";
  useDocumentTitle(t(PL.title));
  return (
    <>
      <PageHeader title={t(PL.title)} primaryAction={tab === "here" ? <AddPromo /> : null} />
      <PromoTabs current={tab} />
      {tab === "all" ? <AllPromos key="all" /> : <EditionPromos key="here" />}
    </>
  );
}

/** "This edition" and "All banners", as the lists of partners are. */
function PromoTabs({ current }: { current: "here" | "all" }) {
  const t = useT();
  const paths = useAudiencePaths();
  const tabs = [
    { id: "here" as const, label: t(PL.tabHere), search: {} },
    { id: "all" as const, label: t(PL.tabAll), search: { tab: "all" } },
  ];
  return (
    <nav aria-label={t(PL.title)} className="mb-4 border-b">
      <ul className="-mb-px flex flex-wrap gap-1">
        {tabs.map((tab) => (
          <li key={tab.id}>
            <Link
              to={paths.promos}
              search={tab.search}
              aria-current={tab.id === current ? "page" : undefined}
              className={cn(
                "inline-flex h-9 items-center border-b-2 px-3 text-sm font-medium transition-colors",
                tab.id === current
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
              )}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Today in the edition's time zone, `YYYY-MM-DD`. */
function today(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
}

/** The edition's banners: its entries, named and pictured by their promo. */
function EditionPromos() {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAudiencePaths();
  const slotLabel = useSlotLabel();
  const promos = useLookup("promo");
  const partners = useLookup("partner");
  const media = useLookup("media");
  const edition = ctx.edition!;
  const readNumbers = can("insights:read");
  const range = promoRange(edition, today(ctx.timeZone));
  const at = { eventId: ctx.event.id, editionId: edition.id };
  const numbers = useQuery({
    ...insightsQuery(org.id, at, "promos", range),
    enabled: readNumbers,
  });
  const counts = useMemo(
    () => new Map((numbers.data?.promos?.promos ?? []).map((p) => [p.id, p.total])),
    [numbers.data],
  );
  const promoOf = (e: Resource) =>
    promos.byId.get(String(e.promoId)) as unknown as PromoResource | undefined;
  const imageOf = (e: Resource) => {
    const id = promoOf(e)?.imageId[ctx.defaultLocale];
    return id ? media.byId.get(id) : undefined;
  };
  const columns: Column[] = [
    {
      id: "image",
      header: t(PL.image),
      cell: (e) => <PromoThumb media={imageOf(e)} />,
      summary: true,
    },
    {
      id: "partner",
      header: t(PL.partner),
      cell: (e) => {
        const p = promoOf(e)?.partnerId;
        return p ? itemLabel("partner", partners.byId.get(p), ctx.locales, "") : null;
      },
    },
    {
      id: "slots",
      header: t(PL.slots),
      cell: (e) => {
        const placed = placementsOf(e.placements);
        if (!placed.length) return <Badge tone="warning">{t(PL.nowhere)}</Badge>;
        return (
          <span className="flex max-w-72 flex-wrap gap-1">
            {placed.map((p) => (
              <Badge key={p.slot} tone="neutral">
                {(p.weight ?? 1) > 1
                  ? t(PL.weight, { slot: slotLabel(p.slot), weight: f.number(p.weight!) })
                  : slotLabel(p.slot)}
              </Badge>
            ))}
          </span>
        );
      },
      summary: true,
    },
    {
      id: "dates",
      header: t(PL.dates),
      cell: (e) => <PromoDates entry={e as unknown as PromoEntryResource} />,
    },
  ];
  if (readNumbers) {
    const n = (e: Resource) => counts.get(String(e.promoId));
    const num = (v: number | undefined) =>
      numbers.isLoading ? "" : <span className="tabular-nums">{f.number(v ?? 0)}</span>;
    columns.push(
      {
        id: "views",
        header: t(PL.views),
        cell: (e) => num(n(e)?.impressions),
        className: "text-end",
      },
      { id: "clicks", header: t(PL.clicks), cell: (e) => num(n(e)?.clicks), className: "text-end" },
      {
        id: "rate",
        header: t(PL.rate),
        className: "text-end",
        cell: (e) => {
          const r = n(e)?.clickRate;
          if (numbers.isLoading) return "";
          return (
            <span className="tabular-nums">
              {r === null || r === undefined ? t(IN.noValue) : f.percent(r)}
            </span>
          );
        },
      },
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <DataList
        queryKey={promoKeys.entries(org.id, edition.id)}
        ops={api.promoEntries as unknown as ResourceApi}
        params={{ edition: edition.id }}
        sorts={["createdAt", "updatedAt"]}
        newestFirst
        hasStatus
        hasPosition={false}
        title={(e) => itemLabel("promo", promoOf(e) as unknown as Resource, ctx.locales, "")}
        itemLink={(e) => paths.promo(String(e.promoId))}
        columns={columns}
        canWrite={can("content:write")}
        canPublish={can("content:publish")}
        deletable={false}
        timeZone={ctx.timeZone}
        emptyHint={t(PL.empty)}
        icon={GalleryThumbnails}
      />
      {readNumbers ? (
        <p className="text-xs text-muted-foreground">
          {t(PL.numbersOver, { start: f.date(range.from), end: f.date(range.to) })}
        </p>
      ) : null}
    </div>
  );
}

/** When an entry shows: always while published, from, until, or between two times. */
function PromoDates({ entry }: { entry: Pick<PromoEntryResource, "startsAt" | "endsAt"> }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  const now = useNow();
  const text =
    entry.startsAt && entry.endsAt
      ? t(PL.between, { start: at(entry.startsAt), end: at(entry.endsAt) })
      : entry.startsAt
        ? t(PL.from, { start: at(entry.startsAt) })
        : entry.endsAt
          ? t(PL.until, { end: at(entry.endsAt) })
          : t(PL.always);
  const ended = entry.endsAt && Date.parse(entry.endsAt) <= now;
  const notYet = entry.startsAt && Date.parse(entry.startsAt) > now;
  return (
    <span className="flex flex-col gap-1 text-sm">
      <span className="text-muted-foreground">{text}</span>
      {ended ? <Badge tone="neutral">{t(PL.ended)}</Badge> : null}
      {notYet ? <Badge tone="neutral">{t(PL.notYet)}</Badge> : null}
    </span>
  );
}

/** Puts a banner of the event in this edition, then opens it to choose where it shows. */
function useAddToEdition() {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const paths = useAudiencePaths();
  return async (promoId: string) => {
    await api.promoEntries.create({
      editionId: ctx.edition!.id,
      promoId,
      placements: [{ slot: "block", weight: 1 }],
    });
    toast({ title: t(PL.added), tone: "success" });
    await qc.invalidateQueries({ queryKey: promoKeys.entryLists(org.id) });
    await invalidateLookups(qc, org.id);
    await navigate({ to: paths.promo(promoId) });
  };
}

/** "Add a banner": one of the event's that this edition does not run, or a new one. */
function AddPromo() {
  const t = useT();
  const { can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAudiencePaths();
  const promos = useLookup("promo");
  const entries = useLookup("promo-entries");
  const add = useAddToEdition();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const here = useMemo(() => new Set(entries.items.map((e) => String(e.promoId))), [entries.items]);
  if (!can("content:write")) return null;
  const others = promos.items.filter((p) => !here.has(p.id));
  // Nothing of the event to add: the button creates one directly.
  if (!promos.isLoading && !entries.isLoading && others.length === 0) {
    return (
      <PrimaryActionButton asChild>
        <Link to={paths.promo("new")}>
          <Plus aria-hidden="true" />
          <span>{t(PL.add)}</span>
        </Link>
      </PrimaryActionButton>
    );
  }
  const options = promos.items
    .map((p) => ({
      value: p.id,
      label: itemLabel("promo", p, ctx.locales, p.id),
      hint: here.has(p.id) ? t(PL.here) : undefined,
      disabled: here.has(p.id),
    }))
    .sort((a, b) => Number(a.disabled) - Number(b.disabled));
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      title={t(PL.addTitle)}
      description={t(PL.addHelp)}
      trigger={
        <PrimaryActionButton>
          <Plus aria-hidden="true" />
          <span>{t(PL.add)}</span>
        </PrimaryActionButton>
      }
      footer={
        <Button asChild variant="outline">
          <Link to={paths.promo("new")}>{t(PL.create)}</Link>
        </Button>
      }
    >
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      <Card className="p-1">
        <OptionList
          options={options}
          selected={[]}
          loading={promos.isLoading || entries.isLoading}
          searchPlaceholder={t(PL.add)}
          onPick={(id) => {
            setError(null);
            add(id).catch(setError);
          }}
        />
      </Card>
    </Dialog>
  );
}

/** Every banner of the event, with whether this edition runs it. */
function AllPromos() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAudiencePaths();
  const partners = useLookup("partner");
  const media = useLookup("media");
  const entries = useLookup("promo-entries");
  const add = useAddToEdition();
  const toast = useToast();
  const here = useMemo(() => new Set(entries.items.map((e) => String(e.promoId))), [entries.items]);
  const canWrite = can("content:write");
  const mayDelete = useMayDelete(PROMO_ENTRIES);
  const columns: Column[] = [
    {
      id: "image",
      header: t(PL.image),
      cell: (p) => {
        const id = (p.imageId as Record<string, string> | undefined)?.[ctx.defaultLocale];
        return <PromoThumb media={id ? media.byId.get(id) : undefined} />;
      },
      summary: true,
    },
    {
      id: "partner",
      header: t(PL.partner),
      cell: (p) =>
        typeof p.partnerId === "string"
          ? itemLabel("partner", partners.byId.get(p.partnerId), ctx.locales, "")
          : null,
    },
    {
      id: "edition",
      header: t(PL.edition),
      summary: true,
      cell: (p) => {
        const name = itemLabel("promo", p, ctx.locales, "");
        if (entries.isLoading) return null;
        if (here.has(p.id)) return <Badge tone="success">{t(PL.here)}</Badge>;
        return canWrite ? (
          <Tooltip content={t(PL.addHereOf, { name })}>
            <Button
              size="sm"
              variant="outline"
              aria-label={t(PL.addHereOf, { name })}
              onClick={(ev) => {
                // The row opens the banner; this button adds it first.
                ev.stopPropagation();
                add(p.id).catch((err: unknown) =>
                  toast({ title: errorMessage(t, err), tone: "danger" }),
                );
              }}
            >
              <CalendarPlus aria-hidden="true" />
              {t(PL.addHere)}
            </Button>
          </Tooltip>
        ) : null;
      },
    },
  ];
  return (
    <DataList
      queryKey={promoKeys.list(org.id, ctx.event.id)}
      ops={api.promos as unknown as ResourceApi}
      params={{ event: ctx.event.id }}
      sorts={["name", "createdAt", "updatedAt"]}
      hasStatus={false}
      hasPosition={false}
      title={(p) => String(p.name ?? "")}
      itemLink={(p) => paths.promo(p.id)}
      columns={columns}
      newLink={paths.promo("new")}
      canWrite={canWrite}
      mayDelete={(p) => mayDelete(p.id)}
      canPublish={can("content:publish")}
      timeZone={ctx.timeZone}
      emptyHint={t(PL.emptyAll)}
      icon={GalleryThumbnails}
    />
  );
}
