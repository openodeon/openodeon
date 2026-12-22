/**
 * `insights.get`: one section of an event's insights over a range of local days.
 *
 * Installs, their splits and favorites come from `devices` and `device_favorites`, as they are now.
 * Everything else comes from the counters (`stat_hours`), stored by UTC hour and read in local
 * days and hours of one time zone: the edition's the query names, else the current edition's. An
 * hour counts in the local day and hour it starts in. A counter whose ref id names no live entity
 * of the event (a deleted session, a screen removed from the app document) is left out: the
 * server never checks a ref id when it counts.
 *
 * Needs `insights:read`.
 */
import type { Db, Tx } from "@openodeon/db";
import {
  isUuidShaped,
  PROMO_SLOTS,
  STAT_BROWSERS,
  STAT_DEVICES,
  STAT_NONE,
  STAT_OSES,
  type PromoSlot,
  type StatBrowser,
  type StatDevice,
  type StatOs,
} from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import type { CallerContext } from "../access/context.ts";
import { defaultApp } from "../app/default.ts";
import { invalid, ServiceError } from "../errors.ts";
import { pickText, sessionTitles } from "../resources/session-title.ts";
import { runRead } from "../write/path.ts";
import {
  INSIGHTS_CONTENT_KINDS,
  insightsQuerySchema,
  type Insights,
  type InsightsContent,
  type InsightsOverview,
  type InsightsPartnerCounts,
  type InsightsPartners,
  type InsightsPromoCounts,
  type InsightsPromos,
  type InsightsPush,
  type InsightsQuery,
  type InsightsWebsite,
} from "./schemas.ts";

interface EventInfo {
  id: string;
  perpetual: boolean;
  timeZone: string;
  defaultLocale: string;
  enabledLocales: string[];
}

interface Range {
  event: EventInfo;
  from: string;
  to: string;
  days: string[];
}

/**
 * Reads one section. `400 invalid_query` with `field`, `404 event_not_found`, `partner_not_found`
 * or `promo_not_found`.
 */
export async function readInsights(
  db: Db,
  ctx: CallerContext,
  query: InsightsQuery,
): Promise<Insights> {
  const parsed = insightsQuerySchema.safeParse(query);
  if (!parsed.success) throw invalid(parsed.error, "invalid_query");
  const q = parsed.data;
  return runRead(
    db,
    ctx,
    async (tx) => {
      const event = (
        await tx.execute(sql`
          SELECT e.id, ${
            q.edition
              ? sql`(SELECT ed.time_zone FROM editions ed
                  WHERE ed.id = ${q.edition} AND ed.event_id = e.id AND ed.deleted_at IS NULL)`
              : sql`odeon_event_time_zone(e.id)`
          } AS time_zone, e.perpetual, e.default_locale, e.enabled_locales FROM events e
          WHERE e.id = ${q.event} AND e.deleted_at IS NULL`)
      ).rows[0] as
        | {
            id: string;
            perpetual: boolean;
            time_zone: string | null;
            default_locale: string;
            enabled_locales: string[];
          }
        | undefined;
      if (!event) throw new ServiceError("event_not_found", 404, { field: "event" });
      if (!event.time_zone) throw new ServiceError("edition_not_found", 404, { field: "edition" });
      const r: Range = {
        event: {
          id: event.id,
          perpetual: event.perpetual,
          timeZone: event.time_zone,
          defaultLocale: event.default_locale,
          enabledLocales: event.enabled_locales,
        },
        from: q.from,
        to: q.to,
        days: daysOf(q.from, q.to),
      };
      const out: Insights = {
        event: event.id,
        section: q.section,
        from: q.from,
        to: q.to,
        timeZone: event.time_zone,
      };
      switch (q.section) {
        case "overview":
          out.overview = await overview(tx, r);
          break;
        case "content":
          out.content = await content(tx, r);
          break;
        case "partners":
          out.partners = await partners(tx, r, q.partner);
          break;
        case "promos":
          out.promos = await promos(tx, r, q.edition, q.promo);
          break;
        case "push":
          out.push = await push(tx, r);
          break;
        case "website":
          out.website = await website(tx, r);
          break;
      }
      return out;
    },
    "insights:read",
  );
}

function daysOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (
    let t = Date.parse(`${from}T00:00:00Z`);
    t <= Date.parse(`${to}T00:00:00Z`);
    t += 86_400_000
  ) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

type Row = Record<string, unknown>;
const rowsOf = async (tx: Tx, q: SQL) => (await tx.execute(q)).rows as Row[];

/** Installs now: totals, notifications and platforms. */
async function installTotals(tx: Tx, r: Range) {
  const [row] = await rowsOf(
    tx,
    sql`
      SELECT count(*) AS total,
        count(*) FILTER (WHERE (created_at AT TIME ZONE ${r.event.timeZone})::date
          BETWEEN ${r.from}::date AND ${r.to}::date) AS new,
        count(*) FILTER (WHERE notifications_enabled AND push_token IS NOT NULL) AS notifications,
        count(*) FILTER (WHERE platform = 'ios') AS ios,
        count(*) FILTER (WHERE platform = 'android') AS android
      FROM devices WHERE event_id = ${r.event.id}`,
  );
  return {
    total: num(row?.total),
    new: num(row?.new),
    notifications: num(row?.notifications),
    ios: num(row?.ios),
    android: num(row?.android),
  };
}

/** The UTC hours of the range's local days, as a condition on `stat_hours.hour`. */
function inRange(r: Range, before = 0, after = 0): SQL {
  const tz = r.event.timeZone;
  return sql`hour >= ${r.from}::date::timestamp AT TIME ZONE ${tz} - ${`${before} hours`}::interval
    AND hour < (${r.to}::date + 1)::timestamp AT TIME ZONE ${tz} + ${`${after} hours`}::interval`;
}

/** Sums of `stat_hours` over the range, for rows matching `where`. */
async function totals(
  tx: Tx,
  r: Range,
  where: SQL,
): Promise<{ surface: string; kind: string; refId: string; count: number }[]> {
  const rows = await rowsOf(
    tx,
    sql`
      SELECT surface, kind, ref_id, sum(count) AS count FROM stat_hours
      WHERE event_id = ${r.event.id} AND ${inRange(r)} AND ${where}
      GROUP BY 1, 2, 3`,
  );
  return rows.map((x) => ({
    surface: x.surface as string,
    kind: x.kind as string,
    refId: x.ref_id as string,
    count: num(x.count),
  }));
}

/** Sums of `stat_hours` per local day of the range, for rows matching `where`. */
async function daySums(
  tx: Tx,
  r: Range,
  where: SQL,
): Promise<
  {
    surface: string;
    day: string;
    metric: string;
    kind: string;
    refId: string;
    count: number;
    daily: number;
    fresh: number;
  }[]
> {
  const rows = await rowsOf(
    tx,
    sql`
      SELECT surface, (hour AT TIME ZONE ${r.event.timeZone})::date::text AS day, metric, kind,
        ref_id, sum(count) AS count, sum(daily_uniques) AS daily_uniques,
        sum(new_uniques) AS new_uniques
      FROM stat_hours
      WHERE event_id = ${r.event.id} AND ${inRange(r)} AND ${where}
      GROUP BY 1, 2, 3, 4, 5`,
  );
  return rows.map((x) => ({
    surface: x.surface as string,
    day: x.day as string,
    metric: x.metric as string,
    kind: x.kind as string,
    refId: x.ref_id as string,
    count: num(x.count),
    daily: num(x.daily_uniques),
    fresh: num(x.new_uniques),
  }));
}

async function overview(tx: Tx, r: Range): Promise<InsightsOverview> {
  const t = await installTotals(tx, r);
  const split = async (column: "app_version" | "locale") =>
    (
      await rowsOf(
        tx,
        sql`
          SELECT ${sql.raw(column)} AS value, count(*) AS n FROM devices
          WHERE event_id = ${r.event.id} GROUP BY 1 ORDER BY 2 DESC, 1`,
      )
    ).map((x) => ({ value: x.value as string, installs: num(x.n) }));
  const created = new Map(
    (
      await rowsOf(
        tx,
        sql`
          SELECT (created_at AT TIME ZONE ${r.event.timeZone})::date::text AS day, count(*) AS n
          FROM devices WHERE event_id = ${r.event.id}
            AND (created_at AT TIME ZONE ${r.event.timeZone})::date
              BETWEEN ${r.from}::date AND ${r.to}::date
          GROUP BY 1`,
      )
    ).map((x) => [x.day as string, num(x.n)]),
  );
  const sums = await daySums(
    tx,
    r,
    sql`surface = 'app' AND kind = ${STAT_NONE}
      AND metric IN ('session', 'session_seconds', 'ticket_click', 'map_open',
        'push_ask_shown', 'push_ask_allow', 'push_ask_later')`,
  );
  const days = new Map(
    r.days.map((day) => [
      day,
      {
        day,
        newInstalls: created.get(day) ?? 0,
        activeInstalls: 0,
        sessions: 0,
        sessionSeconds: 0,
      },
    ]),
  );
  let reach = 0;
  let ticketClicks = 0;
  let mapOpens = 0;
  const asks = { shown: 0, allowed: 0, later: 0 };
  for (const s of sums) {
    const d = days.get(s.day)!;
    if (s.metric === "session") {
      d.sessions += s.count;
      d.activeInstalls += s.daily;
      reach += s.fresh;
    } else if (s.metric === "session_seconds") d.sessionSeconds += s.count;
    else if (s.metric === "ticket_click") ticketClicks += s.count;
    else if (s.metric === "map_open") mapOpens += s.count;
    else if (s.metric === "push_ask_shown") asks.shown += s.count;
    else if (s.metric === "push_ask_allow") asks.allowed += s.count;
    else if (s.metric === "push_ask_later") asks.later += s.count;
  }
  const list = [...days.values()];
  const sessions = list.reduce((n, d) => n + d.sessions, 0);
  const sessionSeconds = list.reduce((n, d) => n + d.sessionSeconds, 0);
  const active = list.reduce((n, d) => n + d.activeInstalls, 0);
  const hours = new Map<string, { hour: string; sessions: number; sessionSeconds: number }>();
  for (const x of await rowsOf(
    tx,
    sql`
      SELECT to_char(hour AT TIME ZONE ${r.event.timeZone}, 'YYYY-MM-DD"T"HH24') AS hour, metric,
        sum(count) AS count
      FROM stat_hours
      WHERE event_id = ${r.event.id} AND surface = 'app' AND kind = ${STAT_NONE}
        AND metric IN ('session', 'session_seconds') AND ${inRange(r)}
      GROUP BY 1, 2
      ORDER BY 1, 2`,
  )) {
    const h = hours.get(x.hour as string) ?? {
      hour: x.hour as string,
      sessions: 0,
      sessionSeconds: 0,
    };
    if (x.metric === "session") h.sessions += num(x.count);
    else h.sessionSeconds += num(x.count);
    hours.set(h.hour, h);
  }
  return {
    installs: {
      total: t.total,
      new: t.new,
      notificationsEnabled: t.notifications,
      platforms: { ios: t.ios, android: t.android },
      versions: await split("app_version"),
      locales: await split("locale"),
    },
    reach,
    sessions,
    sessionSeconds,
    averageSessionSeconds: ratio(sessionSeconds, sessions),
    sessionsPerActiveInstall: ratio(sessions, active),
    ticketClicks,
    mapOpens,
    notificationAsks: { ...asks, allowedShare: ratio(asks.allowed, asks.shown) },
    days: list,
    hours: [...hours.values()].filter((h) => h.sessions > 0),
  };
}

/**
 * The live entities of the event of each kind among `ids`, with their label: a session's derived
 * title (`sessionTitles`, in the event's default locale), another's name or title. Sessions
 * belong to an edition of the event; the others to the event.
 */
async function entities(
  tx: Tx,
  eventId: string,
  kind: "session" | "activity" | "participant" | "place" | "article" | "partner",
  ids: string[],
  defaultLocale: string,
): Promise<Map<string, unknown>> {
  if (ids.length === 0) return new Map();
  const uuids = ids.filter((id) => isUuidShaped(id));
  if (uuids.length === 0) return new Map();
  const spec = {
    session: ["sessions", "id", true],
    activity: ["activities", "title", false],
    participant: ["participants", "name", false],
    place: ["places", "name", false],
    article: ["articles", "title", false],
    partner: ["partners", "name", false],
  } as const;
  const [table, label, byEdition] = spec[kind];
  const owner = byEdition
    ? sql`t.edition_id IN (SELECT id FROM editions WHERE event_id = ${eventId})`
    : sql`t.event_id = ${eventId}`;
  const rows = await rowsOf(
    tx,
    sql`
      SELECT t.id::text AS id, t.${sql.raw(label)} AS label FROM ${sql.raw(table)} t
      WHERE ${owner} AND t.deleted_at IS NULL
        AND t.id = ANY(${`{${uuids.join(",")}}`}::uuid[])`,
  );
  if (kind === "session") {
    const titles = await sessionTitles(
      tx,
      rows.map((x) => x.id as string),
      defaultLocale,
    );
    return new Map(rows.map((x) => [x.id as string, titles.get(x.id as string) ?? ""]));
  }
  return new Map(rows.map((x) => [x.id as string, x.label]));
}

async function content(tx: Tx, r: Range): Promise<InsightsContent> {
  const kinds = [...INSIGHTS_CONTENT_KINDS];
  const kindList = sql.raw(kinds.map((k) => `'${k}'`).join(", "));
  const views = await totals(tx, r, sql`metric = 'view' AND kind IN (${kindList})`);
  const favorites = await rowsOf(
    tx,
    sql`
      SELECT kind, ref_id, count(*) AS n FROM device_favorites
      WHERE event_id = ${r.event.id} AND favorite AND kind IN (${kindList})
      GROUP BY kind, ref_id`,
  );
  type Item = InsightsContent["items"][number];
  const items = new Map<string, Item>();
  const itemOf = (kind: string, id: string) => {
    const key = `${kind}\n${id}`;
    let it = items.get(key);
    if (!it) {
      it = {
        kind: kind as Item["kind"],
        id,
        title: null,
        views: 0,
        appViews: 0,
        webViews: 0,
        favorites: 0,
      };
      items.set(key, it);
    }
    return it;
  };
  for (const v of views) {
    const it = itemOf(v.kind, v.refId);
    if (v.surface === "app") it.appViews += v.count;
    else it.webViews += v.count;
    it.views += v.count;
  }
  for (const f of favorites) itemOf(f.kind as string, f.ref_id as string).favorites += num(f.n);
  const kept: Item[] = [];
  for (const kind of kinds) {
    const mine = [...items.values()].filter((i) => i.kind === kind);
    const live = await entities(
      tx,
      r.event.id,
      kind,
      mine.map((i) => i.id),
      r.event.defaultLocale,
    );
    for (const i of mine) {
      if (!live.has(i.id)) continue;
      i.title = pickText(live.get(i.id), r.event.defaultLocale) || null;
      kept.push(i);
    }
  }
  kept.sort((a, b) => b.views - a.views || b.favorites - a.favorites || byTitle(a, b));

  const screenViews = await totals(
    tx,
    r,
    sql`surface = 'app' AND metric = 'screen_view' AND kind = 'screen'`,
  );
  // The app document's screens; before its first write, the default document's, which it serves.
  const stored = (
    await rowsOf(
      tx,
      sql`SELECT doc -> 'screens' AS screens FROM apps WHERE event_id = ${r.event.id}`,
    )
  )[0]?.screens as { id: string; title?: unknown }[] | undefined;
  const screenTitles = new Map(
    (
      stored ??
      defaultApp({ perpetual: r.event.perpetual, enabledLocales: r.event.enabledLocales }).screens
    ).map((s) => [s.id, s.title as unknown]),
  );
  const screens = sumByRef(screenViews)
    .filter(([id]) => screenTitles.has(id))
    .map(([id, views]) => ({
      id,
      title: pickText(screenTitles.get(id), r.event.defaultLocale) || null,
      views,
    }));
  screens.sort((a, b) => b.views - a.views || byTitle(a, b));

  const pageViews = await totals(
    tx,
    r,
    sql`surface = 'web' AND metric = 'page_view' AND kind = 'page'`,
  );
  const byPage = sumByRef(pageViews);
  const pageIds = byPage.map(([id]) => id).filter((id) => isUuidShaped(id));
  const pageTitles = new Map(
    pageIds.length
      ? (
          await rowsOf(
            tx,
            sql`
              SELECT id::text AS id, title FROM pages
              WHERE event_id = ${r.event.id} AND deleted_at IS NULL
                AND id = ANY(${`{${pageIds.join(",")}}`}::uuid[])`,
          )
        ).map((x) => [x.id as string, x.title])
      : [],
  );
  const pages = byPage
    .filter(([id]) => pageTitles.has(id))
    .map(([id, views]) => ({
      id,
      title: pickText(pageTitles.get(id), r.event.defaultLocale) || null,
      views,
    }));
  pages.sort((a, b) => b.views - a.views || byTitle(a, b));

  // Favorites on now, by the local day they were last turned on.
  const setOn = new Map(
    (
      await rowsOf(
        tx,
        sql`
          SELECT day::text AS day, count(*) AS n FROM (
            SELECT (to_timestamp(updated_at_ms / 1000.0) AT TIME ZONE ${r.event.timeZone})::date
              AS day
            FROM device_favorites
            WHERE event_id = ${r.event.id} AND favorite AND kind IN (${kindList})) f
          WHERE day BETWEEN ${r.from}::date AND ${r.to}::date
          GROUP BY 1`,
      )
    ).map((x) => [x.day as string, num(x.n)]),
  );
  const favoriteDays = r.days.map((day) => ({ day, favorites: setOn.get(day) ?? 0 }));

  return { items: kept, screens, pages, favoriteDays };
}

function byTitle(a: { title: string | null; id: string }, b: { title: string | null; id: string }) {
  return (a.title ?? "").localeCompare(b.title ?? "") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function sumByRef(rows: { refId: string; count: number }[]): [string, number][] {
  const out = new Map<string, number>();
  for (const x of rows) out.set(x.refId, (out.get(x.refId) ?? 0) + x.count);
  return [...out.entries()];
}

const emptyCounts = (reach: number | null): InsightsPartnerCounts => ({
  impressions: 0,
  views: 0,
  clicks: 0,
  clickRate: null,
  reach,
});

function addTo(c: InsightsPartnerCounts, metric: string, count: number, fresh: number) {
  if (metric === "impression") {
    c.impressions += count;
    if (c.reach !== null) c.reach += fresh;
  } else if (metric === "view") c.views += count;
  else if (metric === "click") c.clicks += count;
}

const withRate = (c: InsightsPartnerCounts) => ({
  ...c,
  clickRate: ratio(c.clicks, c.impressions),
});

async function partners(tx: Tx, r: Range, only: string | undefined): Promise<InsightsPartners> {
  const list = await rowsOf(
    tx,
    sql`
      SELECT p.id::text AS id, p.name FROM partners p
      WHERE p.event_id = ${r.event.id}
        AND p.deleted_at IS NULL ${only ? sql`AND p.id = ${only}` : sql``}`,
  );
  if (only && list.length === 0) {
    throw new ServiceError("partner_not_found", 404, { field: "partner" });
  }
  const sums = await daySums(
    tx,
    r,
    sql`kind = 'partner' AND metric IN ('impression', 'view', 'click')
      ${only ? sql`AND ref_id = ${only}` : sql``}`,
  );
  const out = new Map(
    list.map((p) => [
      p.id as string,
      {
        id: p.id as string,
        name: pickText(p.name, r.event.defaultLocale) || null,
        total: emptyCounts(0),
        app: emptyCounts(0),
        web: emptyCounts(null),
        days: new Map(
          r.days.map((day) => [day, { day, app: emptyCounts(0), web: emptyCounts(null) }]),
        ),
      },
    ]),
  );
  for (const s of sums) {
    const p = out.get(s.refId);
    if (!p) continue;
    const web = s.surface === "web";
    addTo(web ? p.web : p.app, s.metric, s.count, s.fresh);
    addTo(p.total, s.metric, s.count, web ? 0 : s.fresh);
    const d = p.days.get(s.day)!;
    addTo(web ? d.web : d.app, s.metric, s.count, s.fresh);
  }
  // The promos naming a partner, each its own line beside the logo's numbers.
  const named = await promoLines(
    tx,
    r,
    sql`p.partner_id = ANY(${`{${[...out.keys()].join(",")}}`}::uuid[])`,
  );
  const partners = [...out.values()].map((p) => ({
    id: p.id,
    name: p.name,
    total: withRate(p.total),
    app: withRate(p.app),
    web: withRate(p.web),
    days: [...p.days.values()].map((d) => ({
      day: d.day,
      app: withRate(d.app),
      web: withRate(d.web),
    })),
    promos: named
      .filter((l) => l.partnerId === p.id)
      .map(({ id, name, total, app, web }) => ({ id, name, total, app, web })),
  }));
  partners.sort(
    (a, b) =>
      b.total.impressions - a.total.impressions ||
      b.total.clicks - a.total.clicks ||
      byTitle({ title: a.name, id: a.id }, { title: b.name, id: b.id }),
  );
  return { partners };
}

const emptyPromoCounts = (): InsightsPromoCounts => ({
  impressions: 0,
  clicks: 0,
  clickRate: null,
});

function addPromo(c: InsightsPromoCounts, metric: string, count: number) {
  if (metric === "impression") c.impressions += count;
  else if (metric === "click") c.clicks += count;
}

const promoRate = (c: InsightsPromoCounts) => ({ ...c, clickRate: ratio(c.clicks, c.impressions) });

type PromoLine = InsightsPromos["promos"][number];

/**
 * The live promos of the event matching `where` (on `promos p`), with their counters in the range:
 * by surface and by day from their `promo` counters, by slot from their `promo_slot` counters
 * (`{promo id}:{slot}`). Most impressions first.
 */
async function promoLines(tx: Tx, r: Range, where: SQL): Promise<PromoLine[]> {
  const list = await rowsOf(
    tx,
    sql`
      SELECT p.id::text AS id, p.name, p.partner_id::text AS partner_id FROM promos p
      WHERE p.event_id = ${r.event.id} AND p.deleted_at IS NULL AND ${where}`,
  );
  if (list.length === 0) return [];
  const sums = await daySums(
    tx,
    r,
    sql`kind IN ('promo', 'promo_slot') AND metric IN ('impression', 'click')`,
  );
  const out = new Map(
    list.map((p) => [
      p.id as string,
      {
        id: p.id as string,
        name: p.name as string,
        partnerId: (p.partner_id as string | null) ?? null,
        total: emptyPromoCounts(),
        app: emptyPromoCounts(),
        web: emptyPromoCounts(),
        slots: new Map<
          PromoSlot,
          { total: InsightsPromoCounts; app: InsightsPromoCounts; web: InsightsPromoCounts }
        >(),
        days: new Map(r.days.map((day) => [day, emptyPromoCounts()])),
      },
    ]),
  );
  for (const s of sums) {
    const web = s.surface === "web";
    if (s.kind === "promo") {
      const p = out.get(s.refId);
      if (!p) continue;
      addPromo(web ? p.web : p.app, s.metric, s.count);
      addPromo(p.total, s.metric, s.count);
      addPromo(p.days.get(s.day)!, s.metric, s.count);
    } else {
      const cut = s.refId.lastIndexOf(":");
      const p = out.get(s.refId.slice(0, cut));
      const slot = s.refId.slice(cut + 1) as PromoSlot;
      if (!p || !PROMO_SLOTS.includes(slot)) continue;
      let c = p.slots.get(slot);
      if (!c) {
        c = { total: emptyPromoCounts(), app: emptyPromoCounts(), web: emptyPromoCounts() };
        p.slots.set(slot, c);
      }
      addPromo(web ? c.web : c.app, s.metric, s.count);
      addPromo(c.total, s.metric, s.count);
    }
  }
  const lines = [...out.values()].map((p) => ({
    id: p.id,
    name: p.name,
    partnerId: p.partnerId,
    total: promoRate(p.total),
    app: promoRate(p.app),
    web: promoRate(p.web),
    slots: [...p.slots.entries()]
      .map(([slot, c]) => ({
        slot,
        total: promoRate(c.total),
        app: promoRate(c.app),
        web: promoRate(c.web),
      }))
      .sort(
        (a, b) =>
          b.total.impressions - a.total.impressions ||
          PROMO_SLOTS.indexOf(a.slot) - PROMO_SLOTS.indexOf(b.slot),
      ),
    days: [...p.days.entries()].map(([day, total]) => ({ day, total: promoRate(total) })),
  }));
  lines.sort(
    (a, b) =>
      b.total.impressions - a.total.impressions ||
      b.total.clicks - a.total.clicks ||
      byTitle({ title: a.name, id: a.id }, { title: b.name, id: b.id }),
  );
  return lines;
}

/** The promos section: with `edition`, the promos with a live entry in it. */
async function promos(
  tx: Tx,
  r: Range,
  edition: string | undefined,
  only: string | undefined,
): Promise<InsightsPromos> {
  const lines = await promoLines(
    tx,
    r,
    sql`${only ? sql`p.id = ${only}` : sql`true`} ${
      edition
        ? sql`AND EXISTS (SELECT 1 FROM promo_entries e
            WHERE e.promo_id = p.id AND e.edition_id = ${edition} AND e.deleted_at IS NULL)`
        : sql``
    }`,
  );
  if (only && lines.length === 0) {
    throw new ServiceError("promo_not_found", 404, { field: "promo" });
  }
  return { promos: lines };
}

async function push(tx: Tx, r: Range): Promise<InsightsPush> {
  const t = await installTotals(tx, r);
  const tz = r.event.timeZone;
  const sent = await rowsOf(
    tx,
    sql`
      SELECT n.id::text AS id, n.title, n.state, n.sent,
        to_char(n.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started,
        to_char(n.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24') AS hour
      FROM push_notifications n
      WHERE n.event_id = ${r.event.id} AND n.deleted_at IS NULL
        AND n.state IN ('sending', 'sent', 'failed') AND n.started_at IS NOT NULL
        AND (n.started_at AT TIME ZONE ${tz})::date BETWEEN ${r.from}::date AND ${r.to}::date
      ORDER BY n.started_at DESC, n.id`,
  );
  const opens = new Map<string, { count: number; fresh: number }>();
  for (const s of await daySums(
    tx,
    r,
    sql`surface = 'app' AND metric = 'push_open' AND kind = 'push'`,
  )) {
    const o = opens.get(s.refId) ?? { count: 0, fresh: 0 };
    o.count += s.count;
    o.fresh += s.fresh;
    opens.set(s.refId, o);
  }
  // App sessions per UTC hour, from the hour before the range to the hour after it.
  const sessions = new Map(
    sent.length
      ? (
          await rowsOf(
            tx,
            sql`
              SELECT to_char(hour AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24') AS hour, count
              FROM stat_hours
              WHERE event_id = ${r.event.id} AND surface = 'app' AND metric = 'session'
                AND kind = ${STAT_NONE} AND ${inRange(r, 1, 1)}`,
          )
        ).map((x) => [x.hour as string, num(x.count)])
      : [],
  );
  const near = (hour: string, by: number) =>
    sessions.get(
      new Date(Date.parse(`${hour}:00:00Z`) + by * 3_600_000).toISOString().slice(0, 13),
    ) ?? 0;
  const notifications: InsightsPush["notifications"] = sent.map((n) => {
    const o = opens.get(n.id as string) ?? { count: 0, fresh: 0 };
    const recipients = num(n.sent);
    const hour = n.hour as string;
    return {
      id: n.id as string,
      title: pickText(n.title, r.event.defaultLocale) || null,
      state: n.state as "sending" | "sent" | "failed",
      startedAt: n.started as string,
      recipients,
      opens: o.count,
      openedInstalls: o.fresh,
      openRate: ratio(o.fresh, recipients),
      sessionsHourBefore: near(hour, -1),
      sessionsHourOf: near(hour, 0),
      sessionsHourAfter: near(hour, 1),
    };
  });
  return {
    installs: t.total,
    notificationsEnabled: t.notifications,
    notificationsShare: ratio(t.notifications, t.total),
    notifications,
  };
}

/** Counts by value, most first, then by value. */
function ranked(sums: Map<string, number>): [string, number][] {
  return [...sums.entries()].sort(
    (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
  );
}

const add = (m: Map<string, number>, key: string, n: number) => m.set(key, (m.get(key) ?? 0) + n);

/**
 * The detail pages' feeds and the entity table each reads, with its label column and its
 * `entity_type` in `slugs`.
 */
const DETAIL_TABLES = {
  participants: ["participants", "name", "participant"],
  activities: ["activities", "title", "activity"],
  places: ["places", "name", "place"],
  articles: ["articles", "title", "article"],
} as const;

/**
 * The title of what each URL path leads to now: the page, or the entity of a detail page, in the
 * path's locale. Mirrors the renderer's routes (`/`, `/{page}`, `/{page}/{item}`, each under the
 * prefix of a locale other than the default), by the slugs as they are now.
 */
async function pathTitles(tx: Tx, r: Range, paths: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const site = (await rowsOf(tx, sql`SELECT doc FROM sites WHERE event_id = ${r.event.id}`))[0]
    ?.doc as { homePageId?: string; detailPages?: Record<string, string | undefined> } | undefined;
  const pages = (
    await rowsOf(
      tx,
      sql`SELECT id::text AS id, slug, title FROM pages
        WHERE event_id = ${r.event.id} AND deleted_at IS NULL`,
    )
  ).map((x) => ({
    id: x.id as string,
    slug: (x.slug ?? {}) as Record<string, string>,
    title: x.title,
  }));
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  type Route = { path: string; locale: string; page?: (typeof pages)[number]; item?: string };
  const routes: Route[] = paths.map((path) => {
    const segments = path.split("/").filter(Boolean).map(decode);
    let locale = r.event.defaultLocale;
    const first = segments[0];
    if (first && first !== locale && r.event.enabledLocales.includes(first)) {
      locale = first;
      segments.shift();
    }
    if (segments.length === 0) {
      return { path, locale, page: pages.find((p) => p.id === site?.homePageId) };
    }
    if (segments.length > 2) return { path, locale };
    const page = pages.find((p) => p.slug[locale] === segments[0]);
    return { path, locale, page, item: segments[1] };
  });
  // The items of detail pages, by the feeds their page holds, one query per table.
  const labels = new Map<string, unknown>();
  for (const [feed, [table, label, entity]] of Object.entries(DETAIL_TABLES)) {
    const pageId = site?.detailPages?.[feed];
    const slugs = [
      ...new Set(routes.filter((x) => x.item && x.page?.id === pageId).map((x) => x.item!)),
    ];
    if (!pageId || slugs.length === 0) continue;
    const rows = await rowsOf(
      tx,
      sql`
        SELECT t.${sql.raw(label)} AS label, t.slug FROM ${sql.raw(table)} t
        WHERE t.event_id = ${r.event.id} AND t.deleted_at IS NULL
          AND t.id IN (SELECT s.entity_id FROM slugs s
            WHERE s.event_id = ${r.event.id} AND s.entity_type = ${entity}
              AND s.slug IN (${sql.join(
                slugs.map((x) => sql`${x}`),
                sql`, `,
              )}))`,
    );
    for (const x of rows) {
      for (const [locale, slug] of Object.entries((x.slug ?? {}) as Record<string, string>)) {
        labels.set(`${pageId}\n${locale}\n${slug}`, x.label);
      }
    }
  }
  for (const x of routes) {
    if (!x.page) out.set(x.path, null);
    else if (x.item === undefined) out.set(x.path, pickText(x.page.title, x.locale) || null);
    else
      out.set(
        x.path,
        pickText(labels.get(`${x.page.id}\n${x.locale}\n${x.item}`), x.locale) || null,
      );
  }
  return out;
}

async function website(tx: Tx, r: Range): Promise<InsightsWebsite> {
  const sums = await daySums(
    tx,
    r,
    sql`surface = 'web' AND ((kind = ${STAT_NONE}
        AND metric IN ('page_view', 'ticket_click', 'map_open')) OR metric IN ('referrer', 'visitor')
        OR (metric = 'page_view' AND kind IN ('path', 'locale')))`,
  );
  const days = new Map(
    r.days.map((day) => [day, { day, pageViews: 0, visitors: 0, ticketClicks: 0, mapOpens: 0 }]),
  );
  const referrers = new Map<string, { kind: "host" | "utm"; value: string; visits: number }>();
  const by = {
    path: new Map<string, number>(),
    locale: new Map<string, number>(),
    country: new Map<string, number>(),
    device: new Map<string, number>(),
    browser: new Map<string, number>(),
    os: new Map<string, number>(),
  };
  for (const s of sums) {
    const d = days.get(s.day)!;
    if ((s.metric === "page_view" || s.metric === "visitor") && s.kind in by) {
      add(by[s.kind as keyof typeof by], s.refId, s.count);
    } else if (s.metric === "page_view") {
      d.pageViews += s.count;
      d.visitors += s.daily;
    } else if (s.metric === "ticket_click") d.ticketClicks += s.count;
    else if (s.metric === "map_open") d.mapOpens += s.count;
    else if (s.metric === "referrer" && (s.kind === "host" || s.kind === "utm")) {
      const key = `${s.kind}\n${s.refId}`;
      const x = referrers.get(key) ?? { kind: s.kind, value: s.refId, visits: 0 };
      x.visits += s.count;
      referrers.set(key, x);
    }
  }
  const list = [...days.values()];
  const total = (k: "pageViews" | "visitors" | "ticketClicks" | "mapOpens") =>
    list.reduce((n, d) => n + d[k], 0);
  const paths = ranked(by.path);
  const titles = await pathTitles(
    tx,
    r,
    paths.map(([path]) => path),
  );
  const known = <T extends string>(values: readonly T[], sums: Map<string, number>) =>
    ranked(sums)
      .filter(([v]) => (values as readonly string[]).includes(v))
      .map(([value, visitors]) => ({ value: value as T, visitors }));
  return {
    pageViews: total("pageViews"),
    visitors: total("visitors"),
    ticketClicks: total("ticketClicks"),
    mapOpens: total("mapOpens"),
    days: list,
    referrers: [...referrers.values()].sort(
      (a, b) =>
        b.visits - a.visits || a.kind.localeCompare(b.kind) || a.value.localeCompare(b.value),
    ),
    paths: paths.map(([path, views]) => ({ path, title: titles.get(path) ?? null, views })),
    locales: ranked(by.locale).map(([locale, views]) => ({ locale, views })),
    countries: ranked(by.country)
      .filter(([code]) => /^[A-Z]{2}$/.test(code))
      .map(([code, visitors]) => ({ code, visitors })),
    devices: known<StatDevice>(STAT_DEVICES, by.device),
    browsers: known<StatBrowser>(STAT_BROWSERS, by.browser),
    operatingSystems: known<StatOs>(STAT_OSES, by.os),
  };
}
