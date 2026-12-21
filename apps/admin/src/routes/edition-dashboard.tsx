/**
 * An edition's overview, under the top bar that names the edition and says how far it is in time
 * (`EditionPhase`): what the edition is set to, with the way to change it (`EditionFacts`), whether
 * the website and the app are published, then the sections that hold drafts, each a link to them. A venue's has its week between the two (`VenueWeek`): the shows of
 * the next seven days, its drafts and its scheduled publications. The content screens themselves
 * are the sidebar's.
 *
 * The list API counts nothing, so "has drafts" is one `status=draft&limit=1` request per entity with
 * a status, and for the banners one for their entries in the edition, under the list's query key so
 * a save in the list refreshes it. The published states are
 * the site's and the app's `diff` under the keys their headers and the rail use, so they share one
 * request.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Badge, Button, cn } from "@openodeon/ui";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Globe, Pencil, Smartphone, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { siteStatusQuery } from "../site/queries.ts";
import { contentKeys } from "../content/queries.ts";
import { appStatusQuery } from "../app/queries.ts";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { VenueWeek } from "../calendar/this-week.tsx";
import { editionDays, isVenue, useEventCtx } from "../content/context.tsx";
import {
  hasStatus,
  ownerParams,
  resourceApi,
  resourceByKey,
  type ResourceConfig,
} from "../content/resources.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { navItems, navPermitted, type NavItem } from "../shell/nav.ts";
// The keys of the site's and the app's headers, without loading the editors' modules.
import { PO, useProductsOn } from "../shell/product-setup.ts";
import { hasProduct, PR } from "../shell/products.tsx";
import { EditionDialog } from "./events.tsx";
import { CardChevron } from "./link-card.tsx";

export const DB = {
  status: msg("admin.edition.status.title", "Status"),
  site: msg("admin.edition.status.site", "Website"),
  app: msg("admin.edition.status.app", "App"),
  live: msg("admin.edition.status.live", "Published, version {version}"),
  changes: msg("admin.edition.status.changes", "Changes not published yet"),
  never: msg("admin.edition.status.never", "Not published yet"),
  unknown: msg("admin.edition.status.unknown", "State not known right now"),
  appDefault: msg(
    "admin.app.header.default_help",
    "Until the first version is published, phones get the festival's default app.",
  ),
  drafts: msg("admin.edition.drafts", "Drafts"),
  facts: msg("admin.edition.facts", "Dates and times"),
  dates: msg("admin.edition.dates.label", "Dates"),
  range: msg("admin.edition.dates", "{start} to {end}"),
  dayCount: msg("admin.edition.day_count", "{count, plural, one {# day} other {# days}}"),
  timeZone: msg("field.edition.timeZone.label", "Time zone"),
  dayStartsAt: msg("field.edition.dayStartsAt.label", "Day starts at"),
  edit: msg("admin.edition.edit", "Edit"),
  upcoming: msg("admin.edition.when.upcoming", "Starts {when}"),
  onNow: msg("admin.edition.when.live", "On now: day {day} of {days}"),
  past: msg("admin.edition.when.past", "Ended {when}"),
};

/** Keeps a line's height while its text is not known yet. */
const HOLD = "\u00a0"; // i18n-ignore: a space, not text

type Tone = "success" | "warning" | "muted";

/** The dot, and the soft halo around it. */
const DOT: Record<Tone, [string, string]> = {
  success: ["bg-success", "bg-success/15"],
  warning: ["bg-warning", "bg-warning/15"],
  muted: ["bg-muted-foreground/50", "bg-transparent"],
};

export function Dot({ tone }: { tone: Tone }) {
  const [dot, halo] = DOT[tone];
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-4 shrink-0 items-center justify-center rounded-full", halo)}
    >
      <span className={cn("size-2 rounded-full", dot)} />
    </span>
  );
}

const DAY_MS = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** Today's calendar date where the edition takes place, as `YYYY-MM-DD`. */
function todayIn(timeZone: string): string {
  try {
    // i18n-ignore: `en-CA` writes a date as YYYY-MM-DD
    return new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * Where the edition is in time: before it, in it or after it. Null for an edition without dates (a
 * venue's), or whose dates are not in order.
 */
function useWhen(startsOn: string | undefined, endsOn: string | undefined, timeZone: string) {
  const t = useT();
  const f = useFormat();
  return useMemo(() => {
    if (!startsOn || !endsOn) return null;
    const [start, end, today] = [utc(startsOn), utc(endsOn), utc(todayIn(timeZone))];
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    const relative = (days: number) => {
      try {
        return new Intl.RelativeTimeFormat(f.locale, { numeric: "auto" }).format(days, "day");
      } catch {
        return String(days);
      }
    };
    const phase = today < start ? "upcoming" : today > end ? "past" : "live";
    const label =
      phase === "upcoming"
        ? t(DB.upcoming, { when: relative(Math.round((start - today) / DAY_MS)) })
        : phase === "past"
          ? t(DB.past, { when: relative(Math.round((end - today) / DAY_MS)) })
          : t(DB.onNow, {
              day: Math.round((today - start) / DAY_MS) + 1,
              days: Math.round((end - start) / DAY_MS) + 1,
            });
    return { phase, label } as const;
  }, [startsOn, endsOn, timeZone, f.locale, t]);
}

/** How far an edition is, as a badge. Nothing for an edition without dates. */
export function PhaseBadge({
  edition,
}: {
  edition: { startsOn?: string; endsOn?: string; timeZone?: string };
}) {
  const ctx = useEventCtx();
  const when = useWhen(edition.startsOn, edition.endsOn, edition.timeZone ?? ctx.timeZone);
  if (!when) return null;
  return (
    <Badge tone={when.phase === "live" ? "primary" : "neutral"} data-phase={when.phase}>
      {when.label}
    </Badge>
  );
}

/** How far the edition in the address is, beside its name in the top bar. */
export function EditionPhase() {
  return <PhaseBadge edition={useEventCtx().edition!} />;
}

/**
 * What the edition is set to (its dates, its time zone, when its days start), and for who may
 * change it the way to its settings, in a dialog. Not for a venue: its edition has no dates, and
 * its two settings are in the event's.
 */
function EditionFacts() {
  const t = useT();
  const f = useFormat();
  const { can } = useOrg();
  const ctx = useEventCtx();
  const edition = ctx.edition!;
  const [editing, setEditing] = useState(false);
  const days = editionDays(edition);
  const facts = [
    ...(days
      ? [
          {
            label: DB.dates,
            value: t(DB.range, { start: f.date(days[0], "long"), end: f.date(days[1], "long") }),
            detail: t(DB.dayCount, {
              count: Math.round((utc(days[1]) - utc(days[0])) / DAY_MS) + 1,
            }),
          },
        ]
      : []),
    { label: DB.timeZone, value: edition.timeZone ?? ctx.timeZone },
    { label: DB.dayStartsAt, value: edition.dayStartsAt ?? "00:00" },
  ];
  return (
    <section
      aria-label={t(DB.facts)}
      className="flex flex-wrap items-start gap-x-8 gap-y-5 rounded-lg border bg-surface px-6 py-5 text-surface-foreground"
      data-testid="edition-facts"
    >
      <dl className="flex min-w-0 flex-1 flex-wrap gap-x-10 gap-y-5">
        {facts.map((x) => (
          <div key={x.label.id} className="min-w-0">
            <dt className="ui-label">{t(x.label)}</dt>
            <dd className="mt-1.5 text-base font-semibold tracking-tight tabular-nums">
              {x.value}
            </dd>
            {"detail" in x ? (
              <dd className="mt-0.5 text-sm text-muted-foreground">{x.detail}</dd>
            ) : null}
          </div>
        ))}
      </dl>
      {can("settings:manage") ? (
        <>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil aria-hidden="true" />
            <span>{t(DB.edit)}</span>
          </Button>
          <EditionDialog open={editing} onOpenChange={setEditing} />
        </>
      ) : null}
    </section>
  );
}

/** What a product's `diff` says, in a line and a tone, and a second line when something is to do. */
interface ProductState {
  tone: Tone;
  main: string;
  detail?: { text: string; warning: boolean };
}

function useProductState(product: "site" | "app"): ProductState | null {
  const t = useT();
  const { org } = useOrg();
  const { event } = useEventCtx();
  const included = hasProduct(event, product);
  // The queries of the site's and the app's headers: their screens read the same cache.
  const site = useQuery({
    ...siteStatusQuery(org.id, event.id),
    enabled: included && product === "site",
  });
  const app = useQuery({
    ...appStatusQuery(org.id, event.id),
    enabled: included && product === "app",
  });
  const q = product === "site" ? site : app;
  const on = useProductsOn(event.id, {
    site: product === "site" && included,
    app: product === "app" && included,
  });
  // A product the event does not have: its row leads to the page that says where to get it.
  if (!included) return { tone: "muted", main: t(PR.locked) };
  // A product nobody turned on yet: its row leads to the screen that does.
  if (on[product] === false) return { tone: "muted", main: t(PO.off) };
  if (q.isPending || on.pending[product]) return null;
  if (q.error) return { tone: "muted", main: t(DB.unknown) };
  const live = q.data.from;
  if (live === null)
    return {
      tone: "warning",
      main: t(DB.never),
      ...(product === "app" ? { detail: { text: t(DB.appDefault), warning: false } } : {}),
    };
  return {
    tone: q.data.unchanged ? "success" : "warning",
    main: t(DB.live, { version: live }),
    ...(q.data.unchanged ? {} : { detail: { text: t(DB.changes), warning: true } }),
  };
}

function ProductRow({
  product,
  icon: Icon,
  label,
  to,
}: {
  product: "site" | "app";
  icon: LucideIcon;
  label: MessageDescriptor;
  to: string;
}) {
  const t = useT();
  const state = useProductState(product);
  return (
    <li>
      <Link
        to={to}
        className={cn(
          "group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 motion-reduce:transition-none",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
        )}
        data-testid={`status-${product}`}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
          <span className="w-20 shrink-0 text-sm font-medium">{t(label)}</span>
          <span className="flex min-w-0 items-center gap-2 text-sm">
            <Dot tone={state?.tone ?? "muted"} />
            <span className="min-w-0">
              {state ? state.main : <span aria-hidden="true">{HOLD}</span>}
            </span>
          </span>
          {state?.detail ? (
            <span
              className={cn(
                "text-sm",
                state.detail.warning ? "text-warning" : "text-muted-foreground",
              )}
            >
              {state.detail.text}
            </span>
          ) : null}
        </span>
        <CardChevron />
      </Link>
    </li>
  );
}

/** The content resource a sidebar entry stands for, when it has a publication status. */
function draftResource(item: NavItem): ResourceConfig | undefined {
  if (!item.id.startsWith("content:")) return undefined;
  const r = resourceByKey(item.id.slice("content:".length));
  return r && hasStatus(r) && r.key !== "pages" ? r : undefined;
}

/** Which of the entries hold drafts: true, false, or undefined while not known (or failed). */
function useDrafts(items: readonly NavItem[]): Map<string, boolean | undefined> {
  const { org } = useOrg();
  const ctx = useEventCtx();
  const ids = { eventId: ctx.event.id, editionId: ctx.edition!.id };
  const withStatus = items.flatMap((item) => {
    // A banner is a draft in the edition while its entry is.
    if (item.id === "promos") {
      return [
        {
          item,
          key: contentKeys.hasDrafts(org.id, "promo-entries", ids.editionId),
          list: () =>
            api.promoEntries.list({ edition: ids.editionId, status: "draft", limit: 1 } as never),
        },
      ];
    }
    const r = draftResource(item);
    if (!r) return [];
    const scopeId =
      r.scope === "edition" ? ids.editionId : r.scope === "event" ? ids.eventId : org.id;
    return [
      {
        item,
        key: contentKeys.hasDrafts(org.id, r.key, scopeId),
        list: () =>
          resourceApi(r.group).list({ ...ownerParams(r, ids), status: "draft", limit: 1 }),
      },
    ];
  });
  const results = useQueries({
    queries: withStatus.map(({ key, list }) => ({
      // Under the list's key: a save, a publish or a delete in the list refreshes it.
      queryKey: key,
      queryFn: async () => ((await list()) as { items: unknown[] }).items.length > 0,
      staleTime: 30_000,
    })),
  });
  return new Map(withStatus.map(({ item }, i) => [item.id, results[i]?.data]));
}

/** A section that holds drafts: a link to them. */
function DraftsLink({ item }: { item: NavItem }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const p = { org: org.slug, event: ctx.event.slug, edition: ctx.edition!.id };
  const r = draftResource(item);
  const Icon = item.icon;
  // The list of drafts, where the list can filter by status (the lineup is a screen of its own).
  const filtered = r && item.to(p).endsWith(`/c/${r.key}`);
  return (
    <li>
      <Link
        to={item.to(p)}
        {...(filtered ? { search: { status: "draft" } } : {})}
        className={cn(
          "flex items-center gap-2 rounded-md border bg-surface px-3 py-1.5 text-sm font-medium text-surface-foreground",
          "transition-colors hover:border-foreground motion-reduce:transition-none",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
        )}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {t(item.label)}
      </Link>
    </li>
  );
}

/** The overview under its header: the edition's facts, the products' state, a venue's week, the sections with drafts. */
export function EditionDashboard() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const edition = ctx.edition!;
  const p = { org: org.slug, event: ctx.event.slug, edition: edition.id };
  const all = navItems();
  const sections = all.filter(
    (i) => (i.area === "content" || i.area === "forms") && navPermitted(i, can),
  );
  const drafts = useDrafts(sections);
  const withDrafts = sections.filter((i) => drafts.get(i.id) === true);
  // Each product's row leads to its versions, where its live version and its history are.
  const products = (
    [
      { product: "site", id: "site-versions", icon: Globe, label: DB.site },
      { product: "app", id: "app-versions", icon: Smartphone, label: DB.app },
    ] as const
  ).flatMap((x) => {
    const item = all.find((i) => i.id === x.id);
    return item && navPermitted(item, can) ? [{ ...x, item }] : [];
  });
  return (
    <div className="flex flex-col gap-10">
      {isVenue(ctx.event) ? null : <EditionFacts />}
      {products.length ? (
        <section aria-label={t(DB.status)}>
          <ul className="divide-y overflow-hidden rounded-lg border bg-surface text-surface-foreground">
            {products.map((x) => (
              <ProductRow
                key={x.product}
                product={x.product}
                icon={x.icon}
                label={x.label}
                to={x.item.to(p)}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {isVenue(ctx.event) && can("content:read") ? (
        <VenueWeek base={`/o/${org.slug}/e/${ctx.event.slug}/ed/${edition.id}`} />
      ) : null}
      {withDrafts.length ? (
        <section className="flex flex-col gap-3" data-testid="sections-with-drafts">
          <h2 className="ui-label">{t(DB.drafts)}</h2>
          <ul className="flex flex-wrap gap-2">
            {withDrafts.map((i) => (
              <DraftsLink key={i.id} item={i} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
