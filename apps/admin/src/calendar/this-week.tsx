/**
 * A venue's week on its dashboard: the shows of the next seven festival days with their state and
 * ticket sales, how many shows to come are drafts, and when the scheduled ones go public, each a
 * way into the sessions' table or calendar. From one request: every show still to come.
 */
import { msg } from "@openodeon/i18n";
import { addDays, DAY_STARTS_AT_DEFAULT, festivalDay } from "@openodeon/schema";
import { Badge, cn, Skeleton } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import type { ReactNode } from "react";
import { useOrg } from "../auth/session.tsx";
import { itemLabel, useEventCtx, useLookup, useSessionTitle } from "../content/context.tsx";
import { upcomingSessionsQuery } from "../content/queries.ts";
import type { Resource } from "../content/resources.ts";
import { publicationState, ST, StateDot } from "../content/status.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { CardChevron, LINK_CARD } from "../routes/link-card.tsx";
import { useNow } from "../shell/now.ts";
import { byDay } from "./model.ts";

const TW = {
  title: msg("admin.venue.week.title", "This week"),
  empty: msg("admin.venue.week.empty", "No show in the next seven days."),
  calendar: msg("admin.venue.week.calendar", "Open the calendar"),
  drafts: msg("admin.venue.week.drafts", "Drafts to publish"),
  draftCount: msg(
    "admin.venue.week.draft_count",
    "{count, plural, =0 {No draft show} one {# draft show} other {# draft shows}}",
  ),
  scheduled: msg("admin.venue.week.scheduled", "Scheduled publications"),
  scheduledAt: msg(
    "admin.venue.week.scheduled_at",
    "{count, plural, one {# show on {when}} other {# shows on {when}}}",
  ),
  noneScheduled: msg("admin.venue.week.none_scheduled", "None scheduled"),
  scheduledMore: msg(
    "admin.venue.week.scheduled_more",
    "{count, plural, one {and # more date} other {and # more dates}}",
  ),
};

const AVAILABILITY = {
  onSale: msg("enum.SessionAvailability.onSale", "On sale"),
  comingSoon: msg("enum.SessionAvailability.comingSoon", "Coming soon"),
  fewLeft: msg("enum.SessionAvailability.fewLeft", "Few tickets left"),
  soldOut: msg("enum.SessionAvailability.soldOut", "Sold out"),
};

/** The days of the week to come, and the publications it waits for, under the dashboard's head. */
export function VenueWeek({ base }: { base: string }) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const edition = ctx.edition!;
  const rules = {
    timeZone: edition.timeZone ?? ctx.timeZone,
    dayStartsAt: edition.dayStartsAt ?? DAY_STARTS_AT_DEFAULT,
  };
  // Under the list's key: a save, a move or a publication refreshes it.
  const q = useQuery(upcomingSessionsQuery(org.id, edition.id));
  const places = useLookup("place");
  const title = useSessionTitle();
  const name = (s: Resource) => title(s) || s.id;
  const list = `${base}/c/sessions`;
  const now = useNow();
  const today = festivalDay(now, rules.timeZone, rules.dayStartsAt);
  const items = q.data ?? [];
  const days = byDay(items, rules);
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i)).filter((d) => days.has(d));
  const drafts = items.filter((s) => publicationState(s, now) === "draft").length;
  const scheduled = new Map<string, number>();
  for (const s of items) {
    if (publicationState(s, now) !== "scheduled") continue;
    const at = String(s.publishedAt);
    scheduled.set(at, (scheduled.get(at) ?? 0) + 1);
  }
  const dates = [...scheduled].sort(([a], [b]) => a.localeCompare(b));
  const dayFormat = (day: string) => {
    try {
      return new Intl.DateTimeFormat(f.locale, {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }).format(new Date(`${day}T00:00:00Z`));
    } catch {
      return day;
    }
  };
  return (
    <section aria-labelledby="venue-week" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="venue-week" className="ui-label">
          {t(TW.title)}
        </h2>
        <Link
          to={list}
          search={{ view: "calendar" }}
          className="inline-flex items-center gap-1.5 rounded-sm text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          <CalendarDays aria-hidden="true" className="size-4" />
          {t(TW.calendar)}
        </Link>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="rounded-lg border bg-surface">
          {q.isLoading ? (
            <div className="flex flex-col gap-2 p-4" aria-hidden="true">
              {[0, 1, 2].map((k) => (
                <Skeleton key={k} className="h-5 w-full" />
              ))}
            </div>
          ) : week.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t(TW.empty)}</p>
          ) : (
            <ol className="divide-y">
              {week.map((day) => (
                <li key={day} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:gap-4">
                  <span
                    className={cn(
                      "w-24 shrink-0 pt-0.5 text-sm font-medium first-letter:uppercase",
                      day === today && "text-foreground",
                    )}
                  >
                    {dayFormat(day)}
                  </span>
                  <ul className="flex min-w-0 flex-1 flex-col gap-1.5">
                    {days.get(day)!.map((p) => {
                      const s = p.item;
                      const state = publicationState(s, now);
                      const availability =
                        AVAILABILITY[s.availability as keyof typeof AVAILABILITY];
                      return (
                        <li
                          key={s.id}
                          className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
                        >
                          <span className="w-16 shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">
                            {p.start !== undefined
                              ? f.time(new Date(p.start).toISOString(), rules.timeZone)
                              : null}
                          </span>
                          <Link
                            to={`${list}/${s.id}`}
                            className={cn(
                              "min-w-0 truncate font-medium underline-offset-4 hover:underline",
                              typeof s.cancelledAt === "string" && "line-through",
                            )}
                          >
                            {name(s)}
                          </Link>
                          {typeof s.placeId === "string" ? (
                            <span className="truncate text-muted-foreground">
                              {itemLabel("place", places.byId.get(s.placeId), ctx.locales)}
                            </span>
                          ) : null}
                          <span className="ms-auto flex items-center gap-2">
                            {availability ? (
                              <Badge tone={s.availability === "soldOut" ? "warning" : "neutral"}>
                                {t(availability)}
                              </Badge>
                            ) : null}
                            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <StateDot state={state} />
                              {t(state === "scheduled" ? ST.scheduledShort : ST[state])}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <Stat
            to={list}
            search={{ status: "draft", view: "list" }}
            label={t(TW.drafts)}
            warning={drafts > 0}
          >
            {q.isLoading ? null : t(TW.draftCount, { count: drafts })}
          </Stat>
          <Stat
            to={list}
            search={{ status: "scheduled", view: "list" }}
            label={t(TW.scheduled)}
            warning={false}
          >
            {q.isLoading ? null : dates.length === 0 ? (
              t(TW.noneScheduled)
            ) : (
              <span className="flex flex-col gap-0.5">
                {dates.slice(0, 3).map(([at, count]) => (
                  <span key={at}>
                    {t(TW.scheduledAt, { count, when: f.dateTime(at, rules.timeZone) })}
                  </span>
                ))}
                {dates.length > 3 ? (
                  <span className="text-muted-foreground">
                    {t(TW.scheduledMore, { count: dates.length - 3 })}
                  </span>
                ) : null}
              </span>
            )}
          </Stat>
        </div>
      </div>
    </section>
  );
}

function Stat({
  to,
  search,
  label,
  warning,
  children,
}: {
  to: string;
  search: Record<string, string>;
  label: string;
  warning: boolean;
  children: ReactNode;
}) {
  return (
    <Link to={to} search={search} className={cn(LINK_CARD, "items-start")}>
      <div className="min-w-0 flex-1">
        <span className="ui-label block">{label}</span>
        <div
          className={cn("mt-1.5 text-sm font-medium", warning ? "text-warning" : "text-foreground")}
        >
          {children ?? <Skeleton className="h-5 w-32" />}
        </div>
      </div>
      <CardChevron className="mt-3" />
    </Link>
  );
}
