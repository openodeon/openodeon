/** The list and the form of every content resource, generated from the registry and the schema. */
import { msg } from "@openodeon/i18n";
import { festivalDay, isPublic } from "@openodeon/schema";
import { Badge, cn } from "@openodeon/ui";
import { CalendarDays, List } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { contentKeys, itemQuery } from "../content/queries.ts";
import { publishPermission, writePermission } from "../auth/permissions.ts";
import { useOrg } from "../auth/session.tsx";
import {
  editionDays,
  invalidateLookups,
  isVenue,
  itemLabel,
  pickText,
  sessionAside,
  sessionTitle,
  useEventCtx,
  useLookup,
} from "../content/context.tsx";
import { ActivityEditPage } from "../activities/editor.tsx";
import { DuplicateSession, useWhatIsOn, whatIsOnRow } from "../activities/session-what.tsx";
import { WO } from "../activities/strings.ts";
import { WithAuditLog } from "../audit/audit.tsx";
import { SessionCalendar } from "../calendar/calendar.tsx";
import { CAL } from "../calendar/strings.ts";
import { EntityEditor } from "../content/editor.tsx";
import {
  hasPosition,
  hasResource,
  hasStatus,
  hasTags,
  listPath,
  MANAGED_FIELDS,
  createParams,
  ownerBody,
  ownerParams,
  resourceApi,
  resourceByKey,
  resourceTabs,
  type Resource,
  type ResourceConfig,
} from "../content/resources.ts";
import { StatusActions, StatusBadge } from "../content/status.tsx";
import { describeEntity, type FieldDesc } from "../forms/describe.ts";
import type { CustomRow } from "../forms/schema-form.tsx";
import {
  sessionCancelledRow,
  sessionTicketsRow,
  sessionTimingRow,
} from "../forms/session-timing.tsx";
import { placeCoordinatesRow } from "../map/place-section.tsx";
import { useLabel } from "../forms/widget.ts";
import { useFormat } from "../i18n/format.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { C, Cell, SessionWhen, type CellContext } from "../lists/cells.tsx";
import { DataList, type Column, type Filter } from "../lists/data-list.tsx";
import { Segmented } from "../lists/segmented.tsx";
import { entriesOf, useMayDelete } from "../content/published-entries.ts";
import { useNow } from "../shell/now.ts";
import { Loading, LoadError, PageHeader, useDocumentTitle, type Crumb } from "../shell/page.tsx";
import { sells } from "../shell/products.tsx";
import { apiDocument } from "../tickets/files.ts";
import { NotFoundPage } from "./not-found.tsx";

// The session's tickets and buyers, and putting tickets on many sessions, with the ticketing
// screens' code.
const SessionTicketsCard = lazy(() =>
  import("../tickets/session-tickets.tsx").then((m) => ({ default: m.SessionTicketsCard })),
);
const SessionOrdersCard = lazy(() =>
  import("../tickets/session-orders.tsx").then((m) => ({ default: m.SessionOrdersCard })),
);
const BulkApplyButton = lazy(() =>
  import("../tickets/bulk-apply.tsx").then((m) => ({ default: m.BulkApplyButton })),
);
const BulkApplySelected = lazy(() =>
  import("../tickets/bulk-apply.tsx").then((m) => ({ default: m.BulkApplySelected })),
);

const CP = {
  when: msg("admin.content.column.when", "When"),
  buyers: msg("admin.content.sessions.buyers", "Buyers"),
  orders: msg("admin.content.sessions.orders", "Orders"),
  ordersOf: msg("admin.content.sessions.orders_of", "Orders for {name}"),
  door: msg("admin.content.sessions.door", "Door list"),
  doorOf: msg("admin.content.sessions.door_of", "Door list of {name} (opens in a new tab)"),
  emptyHint: msg("admin.content.empty_hint", "Create the first one with the New button."),
  unannounced: msg("admin.content.column.unannounced", "Not announced"),
  unannouncedHelp: msg(
    "admin.content.unannounced_help",
    "Published, but visitors do not see these on it: they are not published in this edition's activities, lineup or places.",
  ),
  announcedMissing: msg(
    "admin.content.filter.announced_missing",
    "Only sessions that name someone or somewhere not announced",
  ),
  day: msg("admin.content.filter.day", "Day"),
  allDays: msg("admin.content.filter.all_days", "All days"),
  dates: msg("admin.content.filter.dates", "Dates"),
  whenFilter: msg("admin.content.filter.when", "When"),
  upcoming: msg("admin.content.filter.upcoming", "Upcoming"),
  past: msg("admin.content.filter.past", "Past"),
  all: msg("admin.content.filter.all", "All"),
  from: msg("admin.content.filter.from", "From"),
  to: msg("admin.content.filter.to", "To"),
  season: msg("admin.content.filter.season", "Season"),
  allSeasons: msg("admin.content.filter.all_seasons", "All seasons"),
  place: msg("admin.calendar.filter.place", "Place"),
  allPlaces: msg("admin.calendar.filter.all_places", "All places"),
  category: msg("admin.calendar.filter.category", "Category"),
  allCategories: msg("admin.calendar.filter.all_categories", "All categories"),
  mediaHint: msg(
    "admin.content.media_hint",
    "Media are added by uploading, which comes with the media library. Here you edit their texts.",
  ),
};

export function useBasePath() {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return `/o/${org.slug}/e/${ctx.event.slug}/ed/${ctx.edition?.id ?? ""}`;
}

/** What a venue's forms and lists leave out: its one edition is the only one an item can name. */
export const VENUE_HIDDEN = ["editionId"];

/** The list's columns for a resource, a venue's without the edition. */
export function listColumns(r: ResourceConfig, venue = false): string[] {
  return venue ? r.columns.filter((c) => !VENUE_HIDDEN.includes(c)) : r.columns;
}

/** The fields the form shows for a resource, a venue's without the edition. */
export function formFields(r: ResourceConfig, venue = false): FieldDesc[] {
  const hidden = new Set([...MANAGED_FIELDS, ...(r.hidden ?? []), ...(venue ? VENUE_HIDDEN : [])]);
  const fields = describeEntity(r.entity.schema).filter((f) => !hidden.has(f.name));
  const first = r.formOrder ?? [];
  const rank = (f: FieldDesc) => (first.includes(f.name) ? first.indexOf(f.name) : first.length);
  // A stable sort: the fields the order does not name keep the schema's.
  return [...fields].sort((a, b) => rank(a) - rank(b));
}

/** The lookups a resource's list needs for its labels. */
function lookupTargets(r: ResourceConfig, fields: FieldDesc[]): string[] {
  const out = new Set<string>();
  for (const c of r.columns) {
    const f = fields.find((x) => x.name === c);
    if (f?.ref) out.add(f.ref);
  }
  // A session is named and pictured by what is on.
  if (r.key === "sessions") {
    out.add("activity");
    out.add("participant");
  }
  if (r.entryOf) out.add(r.entryOf.target);
  if (hasTags(r)) out.add("tag");
  // The pictures before the names, from the library's lookup: one request for the list, not one
  // per row (the list's items name their media by id only).
  if ((r.thumbnail && r.thumbnail !== "self") || r.key === "sessions") out.add("media");
  return [...out];
}

export function useLookups(targets: string[]) {
  // A fixed number of hooks: the page remounts per resource (key in the router).
  const a = useLookup(targets[0] as never);
  const b = useLookup(targets[1] as never);
  const c = useLookup(targets[2] as never);
  const d = useLookup(targets[3] as never);
  const e = useLookup(targets[4] as never);
  const g = useLookup(targets[5] as never);
  return useMemo(() => {
    const m: CellContext["lookups"] = {};
    [a, b, c, d, e, g].forEach((l, i) => {
      if (targets[i]) m[targets[i]!] = l.byId;
    });
    return m;
  }, [a, b, c, d, e, g, targets]);
}

/** The display name of an item of a resource. */
export function useTitle(r: ResourceConfig, lookups: CellContext["lookups"], locales: string[]) {
  return (item: Resource): string => {
    if (r.entryOf) {
      const { target, field } = r.entryOf;
      return itemLabel(target, lookups[target]?.get(String(item[field])), locales, "");
    }
    if (r.key === "sessions") {
      return sessionTitle(item, lookups.activity, lookups.participant, locales);
    }
    if (r.key === "media") return pickText(item.alt, locales) ?? String(item.contentType ?? "");
    return pickText(item[r.titleField], locales) ?? "";
  };
}

/**
 * The lists of one screen as tabs: sessions and their categories, what an edition holds and all
 * of the event's. Nothing for a lone list.
 */
export function ResourceTabs({ current, aside }: { current: ResourceConfig; aside?: ReactNode }) {
  const t = useT();
  const base = useBasePath();
  const ctx = useEventCtx();
  const tabs = resourceTabs(current, isVenue(ctx.event));
  if (tabs.length < 2) return aside ? <div className="mb-4 flex justify-end">{aside}</div> : null;
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b">
      <nav aria-label={t(tabs[0]!.many)}>
        <ul className="-mb-px flex flex-wrap gap-1">
          {tabs.map((tab) => (
            <li key={tab.key}>
              <Link
                to={listPath(base, tab)}
                aria-current={tab.key === current.key ? "page" : undefined}
                className={cn(
                  "inline-flex h-9 items-center border-b-2 px-3 text-sm font-medium transition-colors",
                  tab.key === current.key
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
                )}
              >
                {t(tab.tabLabel ?? tab.many)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {/* What the screen's view is (the sessions' table or calendar), beside its tabs. */}
      {aside ? <div className="pb-1.5">{aside}</div> : null}
    </div>
  );
}

/**
 * The path from the section to a resource's list: the list, after the screen it is a tab of when
 * it is one (the categories, under the sessions).
 */
function listTrail(r: ResourceConfig, base: string, t: ReturnType<typeof useT>): Crumb[] {
  const owner = resourceTabs(r)[0]!;
  return [owner, ...(owner === r ? [] : [r])].map((x) => ({
    to: listPath(base, x),
    // Under a screen of the same name, a tab is told apart by its own label.
    label: t(x === owner ? x.many : (x.tabLabel ?? x.many)),
  }));
}

/**
 * What a published session names that visitors do not see on it: its participants and its place
 * are shown while their entry in the edition is published, and a session written as a draft puts
 * them there as drafts.
 */
function useUnannounced(enabled: boolean, locales: string[]) {
  const lineup = useLookup(enabled ? "lineup" : undefined);
  const activityEntries = useLookup(enabled ? "activity-entries" : undefined);
  const placeEntries = useLookup(enabled ? "place-entries" : undefined);
  const participants = useLookup(enabled ? "participant" : undefined);
  const activities = useLookup(enabled ? "activity" : undefined);
  const places = useLookup(enabled ? "place" : undefined);
  const now = useNow();
  return useMemo(() => {
    const shown = (entries: Resource[], field: string) =>
      new Set(
        entries
          .filter((e) => isPublic(e as Parameters<typeof isPublic>[0], now))
          .map((e) => String(e[field])),
      );
    const onLineup = shown(lineup.items, "participantId");
    const announced = shown(activityEntries.items, "activityId");
    const inEdition = shown(placeEntries.items, "placeId");
    return (session: Resource): string[] => {
      if (!enabled || lineup.isLoading || placeEntries.isLoading || activityEntries.isLoading)
        return [];
      if (!isPublic(session as Parameters<typeof isPublic>[0], now)) return [];
      const acts = ((session.activityIds as string[] | undefined) ?? [])
        .filter((id) => !announced.has(id))
        .map((id) => itemLabel("activity", activities.byId.get(id), locales, ""));
      const people = ((session.participants as { participantId: string }[] | undefined) ?? [])
        .map((p) => p.participantId)
        .filter((id) => !onLineup.has(id))
        .map((id) => itemLabel("participant", participants.byId.get(id), locales, ""));
      const place =
        typeof session.placeId === "string" && !inEdition.has(session.placeId)
          ? [itemLabel("place", places.byId.get(session.placeId), locales, "")]
          : [];
      return [...acts, ...people, ...place].filter(Boolean);
    };
  }, [
    enabled,
    lineup,
    activityEntries,
    placeEntries,
    participants.byId,
    activities.byId,
    places.byId,
    locales,
    now,
  ]);
}

/**
 * How many sessions of the edition fall in a season: those whose festival day is from its first
 * to its last day, the rule of a query's `seasonId`.
 */
function useSeasonCounts(enabled: boolean): (season: Resource) => number | undefined {
  const ctx = useEventCtx();
  const sessions = useLookup(enabled ? "session" : undefined);
  const zone = ctx.edition?.timeZone ?? ctx.timeZone;
  const starts = ctx.edition?.dayStartsAt ?? "00:00";
  const days = useMemo(
    () =>
      sessions.items.flatMap((s) => {
        const start = typeof s.startsAt === "string" ? Date.parse(s.startsAt) : Number.NaN;
        if (!Number.isNaN(start)) return [festivalDay(start, zone, starts)];
        return typeof s.day === "string" ? [s.day] : [];
      }),
    [sessions.items, zone, starts],
  );
  return (season) => {
    if (sessions.isLoading) return undefined;
    const [from, to] = [String(season.startsOn), String(season.endsOn)];
    return days.filter((d) => from <= d && d <= to).length;
  };
}

/** Where the browser keeps whether the sessions open as their table or their calendar. */
const VIEW_KEY = "odeon.sessions.view";

/**
 * The sessions as a table or a calendar: the address's `view` when it has one, else the one this
 * browser used last.
 */
function useSessionsView(): ["list" | "calendar", (v: "list" | "calendar") => void] {
  const navigate = useNavigate();
  const asked = (useLocation().search as Record<string, unknown>).view;
  const [remembered] = useState<"list" | "calendar">(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "calendar" ? "calendar" : "list";
    } catch {
      return "list";
    }
  });
  const view = asked === "calendar" || asked === "list" ? asked : remembered;
  const choose = (v: "list" | "calendar") => {
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Not kept (storage off): the address still says it.
    }
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({ ...prev, view: v }),
      replace: true,
      resetScroll: false,
    } as never);
  };
  return [view, choose];
}

/** More days than this are not listed one by one: the sessions are filtered by dates. */
const MAX_LISTED_DAYS = 31;

/** Each day of an edition with dates, to filter its sessions by; null for a programme without. */
function daysToFilterBy(
  edition: Parameters<typeof editionDays>[0] | null | undefined,
): string[] | null {
  const bounds = edition ? editionDays(edition) : null;
  if (!bounds) return null;
  const days: string[] = [];
  const last = Date.parse(`${bounds[1]}T00:00:00Z`);
  for (let at = Date.parse(`${bounds[0]}T00:00:00Z`); at <= last; at += 86_400_000) {
    if (days.length === MAX_LISTED_DAYS) return null;
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days.length ? days : null;
}

export function ContentListPage({ resourceKey }: { resourceKey: string }) {
  const r = resourceByKey(resourceKey);
  const ctx = useEventCtx();
  if (!r || !hasResource(r, isVenue(ctx.event))) return <NotFoundPage />;
  return <ContentList r={r} />;
}

function ContentList({ r }: { r: ResourceConfig }) {
  const t = useT();
  const { locale } = useI18n();
  const f = useFormat();
  const label = useLabel();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  useDocumentTitle(t(r.many));
  const fields = useMemo(() => describeEntity(r.entity.schema), [r]);
  const targets = useMemo(() => lookupTargets(r, fields), [r, fields]);
  const lookups = useLookups(targets);
  const title = useTitle(r, lookups, ctx.locales);
  const cellCtx: CellContext = { locales: ctx.locales, timeZone: ctx.timeZone, lookups };
  const unannounced = useUnannounced(r.key === "sessions", ctx.locales);
  const seasonCount = useSeasonCounts(r.key === "seasons");
  const venue = isVenue(ctx.event);
  const seasons = useLookup(venue && r.key === "sessions" ? "season" : undefined);
  // Every session of the edition, for "2 of 5" in the "What is on" column.
  const allSessions = useLookup(r.key === "sessions" ? "session" : undefined);
  const whatIsOn = useWhatIsOn(allSessions.items);
  const places = useLookup(r.key === "sessions" ? "place" : undefined);
  const categories = useLookup(r.key === "sessions" ? "category" : undefined);
  const [view, setView] = useSessionsView();
  const param = (name: string) => (v: string) => (v ? { [name]: v } : {});
  // An edition with dates is filtered by one of its days; a programme without, by any dates.
  const days = daysToFilterBy(ctx.edition);
  const dayLabel = (day: string) =>
    new Intl.DateTimeFormat(f.locale, {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`));
  const mayDelete = useMayDelete(entriesOf(r.key));
  const columns: Column[] = listColumns(r, venue).map((name) => {
    const field = fields.find((x) => x.name === name);
    if (r.key === "sessions" && name === "startsAt") {
      return {
        id: name,
        header: t(CP.when),
        cell: (item) => <SessionWhen item={item} timeZone={ctx.timeZone} />,
        summary: true,
      };
    }
    if (name === "size" && field)
      return {
        id: name,
        header: label(field.label),
        cell: (item) => f.bytes(Number(item.size ?? 0)),
      };
    return {
      id: name,
      header: field ? label(field.label) : name,
      cell: (item) => <Cell field={field} item={item} ctx={cellCtx} />,
      // Sessions with one name are told apart by when and where they are.
      summary: r.key === "sessions" && name === "placeId",
    };
  });
  if (r.key === "sessions") {
    columns.unshift({
      id: "what",
      header: t(WO.column),
      cell: (item) => <span className="whitespace-nowrap">{whatIsOn(item)}</span>,
    });
  }
  // Who reads orders goes from a session to its orders and its printable door list.
  if (r.key === "sessions" && sells(ctx.event) && can("orders:read")) {
    columns.push({
      id: "buyers",
      header: t(CP.buyers),
      cell: (item) => (
        <span className="flex flex-col gap-0.5 text-sm whitespace-nowrap">
          <Link
            to={`${base}/tickets/orders`}
            search={{ session: item.id } as never}
            aria-label={t(CP.ordersOf, { name: title(item) })}
            className="underline-offset-4 hover:underline"
          >
            {t(CP.orders)}
          </Link>
          <a
            href={apiDocument("/orders/door-list", {
              session: item.id,
              format: "html",
              locale,
            })}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t(CP.doorOf, { name: title(item) })}
            className="underline-offset-4 hover:underline"
          >
            {t(CP.door)}
          </a>
        </span>
      ),
    });
  }
  if (r.key === "seasons") {
    const sessions = resourceByKey("sessions")!;
    columns.push({
      id: "sessions",
      header: t(sessions.many),
      cell: (item) => {
        const n = seasonCount(item);
        return n === undefined ? null : f.number(n);
      },
      summary: true,
    });
  }
  if (r.key === "sessions") {
    columns.push({
      id: "unannounced",
      header: t(CP.unannounced),
      cell: (item) => {
        const names = unannounced(item);
        return names.length ? (
          <Badge tone="warning" title={t(CP.unannouncedHelp)}>
            {f.list(names)}
          </Badge>
        ) : null;
      },
    });
  }
  const filters: Filter[] =
    r.key === "sessions"
      ? [
          // A venue's programme runs on: it opens on what is still to come.
          ...(venue
            ? [
                {
                  id: "when",
                  label: t(CP.whenFilter),
                  kind: "segmented" as const,
                  options: [
                    { value: "", label: t(CP.upcoming) },
                    { value: "past", label: t(CP.past) },
                    { value: "all", label: t(CP.all) },
                  ],
                  server: (v: string): Record<string, string> =>
                    v === "all" ? {} : { when: v || "upcoming" },
                },
                {
                  id: "season",
                  label: t(CP.season),
                  options: [
                    { value: "", label: t(CP.allSeasons) },
                    ...seasons.items.map((x) => ({
                      value: x.id,
                      label: itemLabel("season", x, ctx.locales),
                    })),
                  ],
                  server: param("season"),
                },
              ]
            : []),
          ...(days
            ? [
                {
                  id: "day",
                  label: t(CP.day),
                  options: [
                    { value: "", label: t(CP.allDays) },
                    ...days.map((d) => ({ value: d, label: dayLabel(d) })),
                  ],
                  server: (v: string): Record<string, string> => (v ? { from: v, to: v } : {}),
                },
              ]
            : [
                {
                  id: "from",
                  label: t(CP.from),
                  kind: "date" as const,
                  group: t(CP.dates),
                  options: [],
                  server: param("from"),
                },
                {
                  id: "to",
                  label: t(CP.to),
                  kind: "date" as const,
                  group: t(CP.dates),
                  options: [],
                  server: param("to"),
                },
              ]),
          {
            id: "place",
            label: t(CP.place),
            options: [
              { value: "", label: t(CP.allPlaces) },
              ...[...places.items]
                .map((x) => ({ value: x.id, label: itemLabel("place", x, ctx.locales) }))
                .sort((a, b) => a.label.localeCompare(b.label)),
            ],
            server: param("place"),
          },
          {
            id: "category",
            label: t(CP.category),
            options: [
              { value: "", label: t(CP.allCategories) },
              ...categories.items.map((x) => ({
                value: x.id,
                label: itemLabel("category", x, ctx.locales),
              })),
            ],
            server: param("category"),
          },
          {
            id: "timing",
            label: t(C.timing),
            options: [
              { value: "", label: t(C.timingAll) },
              { value: "timed", label: t(C.timingTimed) },
              { value: "day", label: t(C.timingDay) },
              { value: "none", label: t(C.timingNone) },
            ],
            server: param("timing"),
          },
          {
            id: "announced",
            label: t(CP.unannounced),
            kind: "toggle",
            hint: t(CP.announcedMissing),
            options: [
              { value: "", label: "" },
              { value: "missing", label: "" },
            ],
            test: (item) => unannounced(item).length > 0,
          },
        ]
      : [];
  const tags = lookups.tag
    ? [...lookups.tag.values()].map((x) => ({ id: x.id, label: itemLabel("tag", x, ctx.locales) }))
    : undefined;
  const write = writePermission(r.key);
  const publish = publishPermission(r.key);
  const thumbnail = r.thumbnail;
  const scopeId =
    r.scope === "edition" ? ctx.edition?.id : r.scope === "event" ? ctx.event.id : org.id;
  const sessions = r.key === "sessions";
  // A filter whose choices are not loaded yet would drop the address's value for it.
  const choicesLoading =
    sessions && (places.isLoading || categories.isLoading || seasons.isLoading);
  const newLink = r.creatable === false ? undefined : `${base}/c/${r.key}/new`;
  // Who writes the edition's tickets puts them on sessions from here, while the event sells them.
  const putsTickets = sessions && sells(ctx.event) && can("tickets:write");
  /** What a session's title leaves out: its other activities, the participants it is with. */
  const sessionSubtitle = (item: Resource): string | null => {
    const aside = sessionAside(
      item,
      title(item),
      lookups.activity,
      lookups.participant,
      ctx.locales,
      f.list,
    );
    const said = [
      aside.label ?? "",
      aside.activities.length ? f.list(aside.activities) : "",
      aside.withNames.length ? t(WO.withNames, { names: f.list(aside.withNames) }) : "",
    ].filter(Boolean);
    return said.length ? said.join(" · ") : null;
  };

  return (
    <>
      {/* A tab with a list of its own is a step under the screen it is a tab of. */}
      <PageHeader
        back={listTrail(r, base, t).slice(0, -1)}
        title={t(r.many)}
        description={r.key === "media" ? t(CP.mediaHint) : undefined}
        actions={
          putsTickets && view === "list" ? (
            <Suspense fallback={null}>
              <BulkApplyButton />
            </Suspense>
          ) : null
        }
      />
      <ResourceTabs
        current={r}
        aside={
          sessions ? (
            <Segmented
              label={t(CAL.view)}
              value={view}
              onChange={setView}
              options={[
                { value: "list", label: t(CAL.list), mark: <List className="size-4" /> },
                {
                  value: "calendar",
                  label: t(CAL.calendar),
                  mark: <CalendarDays className="size-4" />,
                },
              ]}
            />
          ) : undefined
        }
      />
      {sessions && view === "calendar" ? (
        <SessionCalendar
          title={title}
          itemLink={(item) => `${base}/c/${r.key}/${item.id}`}
          newLink={`${base}/c/${r.key}/new`}
          canWrite={can(write)}
        />
      ) : choicesLoading ? (
        <Loading shape="list" />
      ) : (
        <DataList
          queryKey={contentKeys.list(org.id, r.key, scopeId)}
          ops={resourceApi(r.group)}
          params={ownerParams(r, { eventId: ctx.event.id, editionId: ctx.edition?.id ?? "" })}
          sorts={r.sorts}
          newestFirst={r.newestFirst}
          hasStatus={hasStatus(r)}
          hasPosition={hasPosition(r)}
          tags={hasTags(r) ? tags : undefined}
          title={title}
          subtitle={sessions ? (item) => sessionSubtitle(item) : undefined}
          itemLink={(item) => `${base}/c/${r.key}/${item.id}`}
          columns={columns}
          filters={filters}
          newLink={newLink}
          mayDelete={(item) => mayDelete(item.id)}
          canWrite={can(write)}
          canPublish={can(publish)}
          selectionActions={
            putsTickets
              ? (picked, clear) => (
                  <Suspense fallback={null}>
                    <BulkApplySelected ids={picked.map((i) => i.id)} clear={clear} />
                  </Suspense>
                )
              : undefined
          }
          timeZone={ctx.timeZone}
          emptyHint={r.creatable === false ? undefined : t(CP.emptyHint)}
          icon={r.icon}
          thumbnail={
            sessions
              ? (item) => {
                  const id = sessionPicture(item, lookups);
                  return id ? lookups.media?.get(id) : undefined;
                }
              : thumbnail === "self"
                ? (item) => item
                : thumbnail
                  ? (item) =>
                      typeof item[thumbnail] === "string"
                        ? lookups.media?.get(item[thumbnail] as string)
                        : undefined
                  : undefined
          }
        />
      )}
    </>
  );
}

/** A session's picture: its first activity's, else its first headliner's (`presentSession`). */
function sessionPicture(item: Resource, lookups: CellContext["lookups"]): string | undefined {
  const first = (item.activityIds as string[] | undefined)?.[0];
  const image = first ? lookups.activity?.get(first)?.imageId : undefined;
  if (typeof image === "string") return image;
  const parts =
    (item.participants as { participantId: string; billing: string }[] | undefined) ?? [];
  const headliners = parts.filter((p) => p.billing === "headliner");
  const lead = (headliners.length ? headliners : parts)[0];
  const picture = lead ? lookups.participant?.get(lead.participantId)?.imageId : undefined;
  return typeof picture === "string" ? picture : undefined;
}

export function ContentEditPage({ resourceKey, id }: { resourceKey: string; id: string }) {
  const r = resourceByKey(resourceKey);
  const ctx = useEventCtx();
  if (!r || !hasResource(r, isVenue(ctx.event))) return <NotFoundPage />;
  if (r.key === "activities")
    return <ActivityEditPage key={`activities:${id}`} id={id === "new" ? null : id} />;
  return <ContentEdit key={`${resourceKey}:${id}`} r={r} id={id === "new" ? null : id} />;
}

/**
 * What a new session starts with, from its page's address: the day or the time clicked in the
 * calendar, and the place it was showing (`?startsAt=…&endsAt=…&placeId=…`, `?day=…`).
 */
function prefilled(search: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/;
  for (const [k, shape] of [
    ["startsAt", instant],
    ["endsAt", instant],
    ["day", /^\d{4}-\d{2}-\d{2}$/],
    ["placeId", /^[0-9a-f-]{36}$/i],
  ] as const) {
    const v = search[k];
    if (typeof v === "string" && shape.test(v)) out[k] = v;
  }
  return out;
}

function ContentEdit({ r, id }: { r: ResourceConfig; id: string | null }) {
  const t = useT();
  const search = useLocation().search as Record<string, unknown>;
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ops = resourceApi(r.group);
  const venue = isVenue(ctx.event);
  const fields = useMemo(() => formFields(r, venue), [r, venue]);
  const targets = useMemo(() => lookupTargets(r, describeEntity(r.entity.schema)), [r]);
  const lookups = useLookups(targets);
  const title = useTitle(r, lookups, ctx.locales);
  const q = useQuery(itemQuery(org.id, r.key, ops, id));
  const mayDelete = useMayDelete(entriesOf(r.key));
  const name = q.data ? title(q.data) : "";
  const heading = id ? name || t(r.one) : t(r.newOne ?? r.one);
  const back = listTrail(r, base, t);
  useDocumentTitle(heading);
  if (id && q.isLoading) return <Loading shape="form" />;
  if (id && q.error)
    return (
      <>
        <PageHeader back={back} title={t(r.one)} />
        <LoadError error={q.error} retry={() => q.refetch()} />
      </>
    );
  const write = writePermission(r.key);
  const publish = publishPermission(r.key);
  const ids = { eventId: ctx.event.id, editionId: ctx.edition?.id ?? "" };
  const refresh = async (saved?: Resource | null) => {
    // Under the item's own id: a new item's key ends in null, and the next "New" would open it.
    if (saved) qc.setQueryData(contentKeys.item(org.id, r.key, saved.id), saved);
    else await qc.invalidateQueries({ queryKey: contentKeys.item(org.id, r.key, id) });
    await qc.invalidateQueries({ queryKey: contentKeys.list(org.id, r.key) });
    await invalidateLookups(qc, org.id);
  };
  const custom: Record<string, CustomRow> | undefined =
    r.key === "sessions"
      ? {
          activityIds: whatIsOnRow(fields, ctx.locales),
          startsAt: sessionTimingRow(fields, ctx.locales, ctx.defaultLocale, id),
          cancelledAt: sessionCancelledRow(ctx.timeZone),
          priceMin: sessionTicketsRow(fields, ctx.locales, t),
        }
      : r.key === "places"
        ? { latitude: placeCoordinatesRow(fields, ctx.locales, ctx.defaultLocale, id) }
        : undefined;
  const item = id ? q.data : undefined;
  return (
    <>
      <PageHeader
        back={back}
        title={heading}
        badge={item && hasStatus(r) ? <StatusBadge item={item} timeZone={ctx.timeZone} /> : null}
      />
      <WithAuditLog entityId={id}>
        <div className="flex flex-col gap-8">
          <EntityEditor
            entityName={r.entity.name}
            schemaVersion={(r.entity as unknown as { schemaVersion: number }).schemaVersion}
            schema={r.entity.schema}
            fields={fields}
            resource={item}
            base={ownerBody(r, ids)}
            prefill={r.key === "sessions" && id === null ? prefilled(search) : undefined}
            locales={ctx.locales}
            defaultLocale={ctx.defaultLocale}
            canWrite={can(write)}
            canTranslate={can("translations:write")}
            custom={custom}
            create={(values) =>
              ops.create({ ...values, ...ownerBody(r, ids) }, createParams(r, ids))
            }
            update={(itemId, patch, ifMatch) => ops.update(itemId, patch, { ifMatch })}
            reload={(itemId) => ops.get(itemId)}
            onSaved={async (saved, created) => {
              await refresh(saved);
              if (created) await navigate({ to: `${base}/c/${r.key}/${saved.id}`, replace: true });
            }}
            actions={
              item ? (
                <>
                  {r.key === "sessions" && can(write) ? (
                    <DuplicateSession session={item} base={base} onDone={() => refresh(null)} />
                  ) : null}
                  <StatusActions
                    item={item}
                    name={name || t(r.one)}
                    ops={ops}
                    hasStatus={hasStatus(r)}
                    canPublish={can(publish)}
                    canDelete={
                      can(write) &&
                      (item.status !== "published" || can(publish)) &&
                      mayDelete(item.id)
                    }
                    canRestore={can(write)}
                    referenced={[
                      "places",
                      "partners",
                      "categories",
                      "tags",
                      "participants",
                      "activities",
                    ].includes(r.key)}
                    timeZone={ctx.timeZone}
                    onDone={async (next, action) => {
                      if (action === "delete") {
                        await refresh(null);
                        await navigate({ to: listPath(base, r) });
                      } else await refresh(next);
                    }}
                  />
                </>
              ) : null
            }
          />
          {r.key === "sessions" && item && sells(ctx.event) && can("tickets:write") ? (
            <Suspense fallback={null}>
              <SessionTicketsCard
                sessionId={item.id}
                placeId={typeof item.placeId === "string" ? item.placeId : undefined}
              />
            </Suspense>
          ) : null}
          {r.key === "sessions" && item && sells(ctx.event) && can("orders:read") ? (
            <Suspense fallback={null}>
              <SessionOrdersCard sessionId={item.id} />
            </Suspense>
          ) : null}
        </div>
      </WithAuditLog>
    </>
  );
}
