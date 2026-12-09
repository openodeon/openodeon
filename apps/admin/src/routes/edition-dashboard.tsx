/**
 * An edition's overview as a dashboard, under the top bar that names the edition: the state of the
 * edition (its dates, how far it is, its days drawn as bricks, whether the website and the app are
 * published, how many sections hold drafts), then the content screens grouped as the sidebar groups
 * them and the forms, each saying whether it holds drafts. A venue's has its week between the two
 * (`VenueWeek`): the shows of the next seven days, its drafts and its scheduled publications.
 *
 * The list API counts nothing, so "has drafts" is one `status=draft&limit=1` request per entity with
 * a status, and for the banners one for their entries in the edition, under the list's query key so
 * a save in the list refreshes it. The published states are
 * the site's and the app's `diff` under the keys their headers and the rail use, so they share one
 * request.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Badge, cn } from "@openodeon/ui";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Globe, Smartphone, type LucideIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { siteStatusQuery } from "../site/queries.ts";
import { contentKeys } from "../content/queries.ts";
import { appStatusQuery } from "../app/queries.ts";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { VenueWeek } from "../calendar/this-week.tsx";
import { isVenue, useEventCtx } from "../content/context.tsx";
import {
  hasStatus,
  ownerParams,
  resourceApi,
  resourceByKey,
  type ResourceConfig,
} from "../content/resources.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import {
  NAV_AREA_META,
  NAV_GROUPS,
  NAV_GROUP_LABELS,
  navItems,
  navPermitted,
  type NavGroup,
  type NavItem,
} from "../shell/nav.ts";
// The keys of the site's and the app's headers, without loading the editors' modules.
import { PO, useProductsOn } from "../shell/product-setup.ts";
import { hasProduct, PR } from "../shell/products.tsx";
import { CardChevron, LINK_CARD } from "./link-card.tsx";

const DB = {
  status: msg("admin.edition.status.title", "Status"),
  sectionsWithDrafts: msg(
    "admin.edition.status.sections_with_drafts",
    "{count, plural, one {# section has drafts} other {# sections have drafts}}",
  ),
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
  content: msg("admin.edition.content", "Content"),
  hasDrafts: msg("admin.edition.has_drafts", "Has drafts"),
  upToDate: msg("admin.edition.up_to_date", "Up to date"),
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

function Dot({ tone }: { tone: Tone }) {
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

/** The most days an edition draws as bricks: a longer one says how far it is in words only. */
const MAX_BRICKS = 14;

/**
 * Where the edition is in time: before it, in it or after it, and its days one by one. Null for an
 * edition without dates (a venue's), or whose dates are not in order.
 */
function useWhen(startsOn: string | undefined, endsOn: string | undefined, timeZone: string) {
  const t = useT();
  const f = useFormat();
  return useMemo(() => {
    if (!startsOn || !endsOn) return null;
    const [start, end, today] = [utc(startsOn), utc(endsOn), utc(todayIn(timeZone))];
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    const count = Math.round((end - start) / DAY_MS) + 1;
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
          : t(DB.onNow, { day: Math.round((today - start) / DAY_MS) + 1, days: count });
    const part = (at: number, options: Intl.DateTimeFormatOptions) => {
      try {
        return new Intl.DateTimeFormat(f.locale, { ...options, timeZone: "UTC" }).format(at);
      } catch {
        return "";
      }
    };
    const days =
      count > MAX_BRICKS
        ? []
        : Array.from({ length: count }, (_, i) => {
            const at = start + i * DAY_MS;
            return {
              key: at,
              weekday: part(at, { weekday: "short" }),
              day: part(at, { day: "numeric" }),
              state: at < today ? "done" : at === today ? "today" : "ahead",
            } as const;
          });
    return { phase, label, days } as const;
  }, [startsOn, endsOn, timeZone, f.locale, t]);
}

/**
 * The edition's days as the bricks of the house: a day that is over is a brick in place (filled),
 * today's is in place and marked, a day ahead is a seat still open (outlined). A drawing: the words
 * beside it say the same.
 */
function DayBricks({ days }: { days: NonNullable<ReturnType<typeof useWhen>>["days"] }) {
  if (!days.length) return null;
  return (
    <ol aria-hidden="true" className="flex flex-wrap gap-1.5">
      {days.map((d) => (
        <li
          key={d.key}
          data-state={d.state}
          className={cn(
            "flex h-14 w-12 flex-col items-center justify-center gap-0.5 rounded-md border text-center",
            d.state === "ahead" && "border-border-strong bg-surface text-foreground",
            d.state === "done" && "border-primary bg-primary text-primary-foreground",
            d.state === "today" &&
              "border-primary bg-primary text-primary-foreground ring-2 ring-primary ring-offset-2 ring-offset-background",
          )}
        >
          <span className="text-[0.625rem] leading-none font-medium tracking-[0.08em] uppercase opacity-70">
            {d.weekday}
          </span>
          <span className="text-base leading-none font-semibold tabular-nums">{d.day}</span>
        </li>
      ))}
    </ol>
  );
}

/** What a product's `diff` says, in a line and a tone. */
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
    detail: q.data.unchanged
      ? { text: t(DB.upToDate), warning: false }
      : { text: t(DB.changes), warning: true },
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
        className={cn(LINK_CARD, "h-full items-start gap-4 p-5")}
        data-testid={`status-${product}`}
      >
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
        >
          <Icon className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="ui-label block">{t(label)}</span>
          <span className="mt-1.5 flex items-center gap-2 text-base font-semibold tracking-tight">
            <Dot tone={state?.tone ?? "muted"} />
            <span className="min-w-0">
              {state ? state.main : <span aria-hidden="true">{HOLD}</span>}
            </span>
          </span>
          {state?.detail ? (
            <span
              className={cn(
                "mt-0.5 block text-sm",
                state.detail.warning ? "text-warning" : "text-muted-foreground",
              )}
            >
              {state.detail.text}
            </span>
          ) : null}
        </span>
        <CardChevron className="mt-3" />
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

/** Whether a sidebar entry says if it holds drafts: a content resource with a status, or banners. */
const countsDrafts = (item: NavItem) => item.id === "promos" || draftResource(item) !== undefined;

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

function ContentCard({ item, drafts }: { item: NavItem; drafts: boolean | undefined }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const p = { org: org.slug, event: ctx.event.slug, edition: ctx.edition!.id };
  const r = draftResource(item);
  const Icon = item.icon;
  // The list of drafts, where the list can filter by status (the lineup is a screen of its own).
  const filtered = drafts === true && r && item.to(p).endsWith(`/c/${r.key}`);
  return (
    <li>
      <Link
        to={item.to(p)}
        {...(filtered ? { search: { status: "draft" } } : {})}
        className={cn(LINK_CARD, "h-full")}
      >
        <span
          aria-hidden="true"
          className="relative flex size-10 shrink-0 items-center justify-center rounded-md border bg-background text-foreground transition-colors group-hover:border-border-strong"
        >
          <Icon className="size-[1.125rem]" />
          {/* A section with drafts carries the dot the rail puts on a product with changes. */}
          {drafts ? (
            <span className="absolute -end-1 -top-1 size-2.5 rounded-full bg-warning ring-2 ring-surface" />
          ) : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{t(item.label)}</span>
          {countsDrafts(item) ? (
            <span
              className={cn(
                "mt-0.5 block text-xs",
                drafts ? "text-warning" : "text-muted-foreground",
              )}
            >
              {drafts === undefined ? (
                <span aria-hidden="true">{HOLD}</span>
              ) : drafts ? (
                t(DB.hasDrafts)
              ) : (
                t(DB.upToDate)
              )}
            </span>
          ) : null}
        </span>
        <CardChevron />
      </Link>
    </li>
  );
}

function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="ui-label">{title}</h2>
      {children}
    </section>
  );
}

const GRID = "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3";

/**
 * The dashboard under the overview's header (the edition's name and its settings, in the top bar):
 * the status, then the content by group.
 */
export function EditionDashboard({ dates }: { dates: ReactNode }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const edition = ctx.edition!;
  const p = { org: org.slug, event: ctx.event.slug, edition: edition.id };
  const when = useWhen(edition.startsOn, edition.endsOn, edition.timeZone ?? ctx.timeZone);
  const all = navItems();
  const content = all.filter((i) => i.area === "content" && navPermitted(i, can));
  const forms = all.filter((i) => i.area === "forms" && navPermitted(i, can));
  const drafts = useDrafts([...content, ...forms]);
  const withDrafts = [...drafts.values()].filter((d) => d === true).length;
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
  const ungrouped = content.filter((i) => !i.group);
  const groups = NAV_GROUPS.map((g) => ({
    group: g as NavGroup,
    items: content.filter((i) => i.group === g),
  })).filter((g) => g.items.length);
  return (
    <div className="flex flex-col gap-10">
      <section aria-label={t(DB.status)} className="flex flex-col gap-6">
        {/* The dates and where the edition is in time, beside its days. */}
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground tabular-nums">{dates}</p>
            {when || withDrafts > 0 ? (
              <p className="mt-3 flex flex-wrap items-center gap-2">
                {when ? (
                  <Badge
                    tone={when.phase === "live" ? "primary" : "neutral"}
                    data-phase={when.phase}
                  >
                    {when.label}
                  </Badge>
                ) : null}
                {withDrafts > 0 ? (
                  <Badge tone="warning" data-testid="sections-with-drafts">
                    {t(DB.sectionsWithDrafts, { count: withDrafts })}
                  </Badge>
                ) : null}
              </p>
            ) : null}
          </div>
          {when ? <DayBricks days={when.days} /> : null}
        </div>
        {products.length ? (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
        ) : null}
      </section>
      {isVenue(ctx.event) && can("content:read") ? (
        <VenueWeek base={`/o/${org.slug}/e/${ctx.event.slug}/ed/${edition.id}`} />
      ) : null}
      {ungrouped.length ? (
        <Section title={t(DB.content)}>
          <ul className={GRID}>
            {ungrouped.map((i) => (
              <ContentCard key={i.id} item={i} drafts={drafts.get(i.id)} />
            ))}
          </ul>
        </Section>
      ) : null}
      {groups.map(({ group, items }) => (
        <Section key={group} title={t(NAV_GROUP_LABELS[group])}>
          <ul className={GRID}>
            {items.map((i) => (
              <ContentCard key={i.id} item={i} drafts={drafts.get(i.id)} />
            ))}
          </ul>
        </Section>
      ))}
      {forms.length ? (
        <Section title={t(NAV_AREA_META.forms.label)}>
          <ul className={GRID}>
            {forms.map((i) => (
              <ContentCard key={i.id} item={i} drafts={drafts.get(i.id)} />
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
