/**
 * Usage counters for an event's Insights, as if its app and website had been used, made up the
 * same way for every festival (no festival's real numbers): the
 * installs (`devices`) and their favorites, three notifications already sent, and the counters
 * (`stat_hours`, by UTC hour) of both surfaces up to today, rising to the event's days and falling
 * after them. Nothing writes counters through the API but phones and the website, so this is SQL,
 * run as the database owner inside the organization (`odeon.org_id`, row-level security).
 *
 * Each seed replaces the event's counters, its seeded installs and its seeded notifications, so
 * the curve moves with the dates as the content does.
 */
import { createHash } from "node:crypto";
import type { Built, Doc } from "./build.ts";
import { demoId } from "./build.ts";
import { addDays, today } from "./time.ts";

/** What marks the installs seeded here, so a seed replaces them and nothing else. */
const SEEDED = "demo-seed";
/** Days of counters before the event's first day, and at most after its last. */
const BEFORE = 34;
const AFTER = 9;
/** The promo slots of the apps alone: the website counts no promo there. */
const APP_SLOTS = new Set(["session", "search", "favorites", "more"]);

/** A number in [0, 1) from a name: the same every seed. */
function unit(...parts: (string | number)[]): number {
  const h = createHash("sha256").update(parts.join("\n")).digest();
  return h.readUInt32BE(0) / 2 ** 32;
}

/** Plus or minus `spread` around 1, from a name. */
const jitter = (spread: number, ...parts: (string | number)[]) =>
  1 - spread + 2 * spread * unit(...parts);

const q = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** A local hour's weight, 0 to 23: an evening before the event, the event's afternoons and nights. */
const HOURS = {
  before: [
    1, 0.5, 0.3, 0.2, 0.2, 0.3, 0.8, 1.5, 2, 2, 2, 2.2, 2.6, 2.3, 2, 2, 2.2, 2.6, 3, 3.4, 3.6, 3.2,
    2.4, 1.6,
  ],
  during: [
    3, 2.4, 1.2, 0.4, 0.2, 0.2, 0.3, 0.6, 1, 1.6, 2.2, 2.8, 3.4, 3.8, 4.2, 4.6, 5, 5.4, 6, 6.4, 6.6,
    6, 5.2, 4.2,
  ],
  web: [
    0.6, 0.3, 0.2, 0.1, 0.1, 0.2, 0.6, 1.4, 2.4, 2.8, 3, 3, 3.2, 3, 2.8, 2.8, 2.9, 3, 3.2, 3.4, 3.3,
    2.6, 1.8, 1.1,
  ],
};

/** `total` cut into the hours of a day by their weights; the rounding left over goes to the peak. */
function spread(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const out = weights.map((w) => Math.floor((total * w) / sum));
  const peak = weights.indexOf(Math.max(...weights));
  out[peak]! += total - out.reduce((a, b) => a + b, 0);
  return out;
}

interface Day {
  day: string;
  /** Days from the event's first day: negative before it. */
  k: number;
  during: boolean;
  installs: number;
  active: number;
  /** Installs active for the first time ever. */
  fresh: number;
  sessions: number;
  seconds: number;
  appTickets: number;
  appMaps: number;
  pageViews: number;
  visitors: number;
  webTickets: number;
  webMaps: number;
}

/** The days counted and each one's totals, from the event's dates and today. */
export function demoDays(startsOn: string, endsOn: string, now: string): Day[] {
  const length = Math.round((Date.parse(endsOn) - Date.parse(startsOn)) / 86_400_000) + 1;
  const last = [addDays(endsOn, AFTER), now].sort()[0]!;
  const out: Day[] = [];
  let installed = 400;
  for (let day = addDays(startsOn, -BEFORE); day <= last; day = addDays(day, 1)) {
    const k = Math.round((Date.parse(day) - Date.parse(startsOn)) / 86_400_000);
    const during = k >= 0 && k < length;
    const after = k >= length;
    const j = (s: number, what: string) => jitter(s, day, what);
    const installs = Math.round(
      (during
        ? [520, 380, 250, 200][Math.min(k, 3)]!
        : after
          ? 40 * Math.exp(-(k - length) / 3) + 3
          : 25 + 260 * Math.exp((k + 1) / 6)) * j(0.12, "installs"),
    );
    installed += installs;
    const active = Math.round(
      (during
        ? installed * 0.72
        : after
          ? installed * (0.18 * Math.exp(-(k - length) / 2.5) + 0.02)
          : installed * 0.12 + installs) * j(0.08, "active"),
    );
    const sessions = Math.round(active * (during ? 3.1 : 1.7) * j(0.06, "sessions"));
    const pageViews = Math.round(
      (during
        ? [4200, 3600, 2800, 2400][Math.min(k, 3)]!
        : after
          ? 600 * Math.exp(-(k - length) / 2) + 150
          : 900 + 3500 * Math.exp((k + 1) / 8)) * j(0.1, "web"),
    );
    out.push({
      day,
      k,
      during,
      installs,
      active,
      fresh: Math.min(active, Math.round(installs * 0.93)),
      sessions,
      seconds: Math.round(sessions * (during ? 262 : after ? 118 : 151) * j(0.08, "seconds")),
      appTickets: Math.round(sessions * (during ? 0.004 : 0.011)),
      appMaps: Math.round(sessions * (during ? 0.045 : 0.008)),
      pageViews,
      visitors: Math.round(pageViews / (2.4 * j(0.08, "visitors"))),
      webTickets: Math.round(pageViews * (during ? 0.012 : 0.031)),
      webMaps: Math.round(pageViews * (during ? 0.028 : 0.009)),
    });
  }
  return out;
}

const published = (docs: Doc[], editionId?: string) =>
  docs.filter(
    (d) => d.status !== "draft" && (editionId === undefined || d.editionId === editionId),
  );

/** A resource's items, each once: the last writing of an item written twice (pages, the event). */
function docsOf(b: Built, resource: string): Doc[] {
  const items = new Map<string, Doc>();
  for (const s of b.steps) if (s.resource === resource) for (const d of s.docs) items.set(d.id, d);
  return [...items.values()];
}

/**
 * The items of the event that a published entry puts in the current edition, in the entries'
 * order: what the edition's feed serves. A participant, a place or a partner has no publication
 * state of its own.
 */
function inEdition(b: Built, resource: string, entries: string, field: string): Doc[] {
  const items = new Map(docsOf(b, resource).map((d) => [d.id, d]));
  return published(docsOf(b, entries), b.editionId)
    .toSorted((x, y) => (x.position as number) - (y.position as number))
    .flatMap((e) => items.get(e[field] as string) ?? []);
}

/**
 * Three sends, by days before the last day counted and a local hour: the programme, then a nudge
 * to build a schedule, then the first day once the event has begun (the map before). Their words
 * are the demo's, the same for every festival.
 */
const SENDS = [
  {
    ref: "programme",
    back: 12,
    hour: 18,
    title: {
      en: "The whole programme is out",
      fr: "Toute la programmation est là",
      es: "Ya está toda la programación",
    },
  },
  {
    ref: "schedule",
    back: 5,
    hour: 11,
    title: {
      en: "Build your schedule: tap the star on what you want to see",
      fr: "Faites votre programme : touchez l’étoile de ce que vous voulez voir",
      es: "Haz tu horario: toca la estrella de lo que quieres ver",
    },
  },
];
const TODAY = {
  ref: "today",
  hour: 15,
  title: { en: "It starts today", fr: "C’est aujourd’hui", es: "Empieza hoy" },
};
const MAP = {
  ref: "map",
  back: 1,
  hour: 19,
  title: {
    en: "The map is in the app",
    fr: "Le plan est dans l’app",
    es: "El mapa está en la app",
  },
};

const REFERRERS: { kind: "host" | "utm"; value: string; share: number }[] = [
  { kind: "host", value: "google.com", share: 0.31 },
  { kind: "host", value: "instagram.com", share: 0.13 },
  { kind: "host", value: "facebook.com", share: 0.07 },
  { kind: "host", value: "duckduckgo.com", share: 0.03 },
  { kind: "host", value: "bing.com", share: 0.02 },
  { kind: "utm", value: "newsletter", share: 0.09 },
  { kind: "utm", value: "instagram", share: 0.05 },
  { kind: "utm", value: "poster", share: 0.02 },
  { kind: "host", value: "other", share: 0.04 },
];

/**
 * The website's daily visitors by each trait: a share each, before and during the event. Most come
 * from the festival's own country (`Built.country`), the others from a list the same for every
 * festival; phones lead once it has begun.
 */
const COUNTRIES: [string, number][] = [
  ["FR", 0.08],
  ["ES", 0.06],
  ["DE", 0.06],
  ["GB", 0.05],
  ["US", 0.05],
  ["CA", 0.03],
  ["IT", 0.03],
  ["NL", 0.03],
  ["BE", 0.02],
  ["CH", 0.02],
  ["ZZ", 0.03],
];
const countries = (home = "ZZ"): [string, number][] => [
  [home, 0.6],
  ...COUNTRIES.filter(([c]) => c !== home),
];
const TRAITS: Record<
  "device" | "browser" | "os",
  { before: [string, number][]; during: [string, number][] }
> = {
  device: {
    before: [
      ["mobile", 0.56],
      ["desktop", 0.37],
      ["tablet", 0.07],
    ],
    during: [
      ["mobile", 0.81],
      ["desktop", 0.14],
      ["tablet", 0.05],
    ],
  },
  browser: {
    before: [
      ["chrome", 0.42],
      ["safari", 0.33],
      ["firefox", 0.07],
      ["edge", 0.08],
      ["samsung", 0.05],
      ["opera", 0.02],
      ["other", 0.03],
    ],
    during: [
      ["safari", 0.45],
      ["chrome", 0.38],
      ["samsung", 0.07],
      ["firefox", 0.04],
      ["edge", 0.03],
      ["opera", 0.01],
      ["other", 0.02],
    ],
  },
  os: {
    before: [
      ["ios", 0.33],
      ["android", 0.25],
      ["windows", 0.24],
      ["macos", 0.13],
      ["linux", 0.02],
      ["chromeos", 0.01],
      ["other", 0.02],
    ],
    during: [
      ["ios", 0.47],
      ["android", 0.36],
      ["windows", 0.09],
      ["macos", 0.06],
      ["linux", 0.01],
      ["other", 0.01],
    ],
  },
};

/**
 * The SQL that replaces the event's counters, seeded installs and seeded notifications. `now`
 * picks today, in the current edition's time zone.
 */
export function insightsSql(b: Built, orgSlug: string, now = new Date()): string {
  const edition = docsOf(b, "editions").find((e) => e.id === b.editionId)!;
  const tz = edition.timeZone as string;
  const days = demoDays(b.startsOn!, b.endsOn!, today(tz, now));
  const e = q(b.eventId);
  const org = "current_setting('odeon.org_id')";
  // A day's counters that have no hour of their own go in its local noon, as a UTC hour.
  const noon = (day: string) => `(${day}::date + time '12:00') AT TIME ZONE ${q(tz)}`;
  const sql: string[] = [
    "BEGIN;",
    `SELECT set_config('odeon.org_id', (SELECT id FROM organizations WHERE slug = ${q(orgSlug)}), true);`,
    // random() below (which installs, which favorites) is the same at every seed.
    "SELECT setseed(0.59);",
    `DELETE FROM stat_hours WHERE event_id = ${e};`,
  ];
  const at = (back: number) => days[Math.max(0, days.length - 1 - back)]!.day;
  const firstDay = days.find((d) => d.k === 0);
  // The event's languages, the default first: the installs' and the sends' titles.
  const event = docsOf(b, "events")[0]!.locales as {
    defaultLocale: string;
    enabledLocales: string[];
  };
  const locales = [...new Set([event.defaultLocale, ...event.enabledLocales])];
  const inLocales = (t: Record<string, string>) => {
    const out = Object.fromEntries(locales.flatMap((l) => (t[l] ? [[l, t[l]]] : [])));
    return Object.keys(out).length ? out : { [event.defaultLocale]: t.en! };
  };
  const sends = [
    ...SENDS.map((s) => ({ ...s, day: at(s.back) })),
    firstDay ? { ...TODAY, day: firstDay.day } : { ...MAP, day: at(MAP.back) },
  ].map((s) => ({ ...s, title: inLocales(s.title), id: demoId(b.key, "push", s.ref) }));
  // Most installs in the default language, the others shared by the rest.
  const localeShares = locales.map((l, i) => [
    l,
    i === locales.length - 1 ? 1 : 0.6 + (0.4 * i) / Math.max(1, locales.length - 1),
  ]);
  // Every send this seed may write, so the one it does not write this time goes too.
  const sendIds = [...SENDS, TODAY, MAP].map((s) => demoId(b.key, "push", s.ref));
  sql.push(
    `DELETE FROM push_notifications WHERE event_id = ${e} AND id IN (${sendIds.map(q).join(", ")});`,
    `DELETE FROM devices WHERE event_id = ${e} AND secret_hash = ${q(SEEDED)};`,
  );

  // The installs of each day, with their platform, version, language and notifications.
  sql.push(
    `INSERT INTO devices (org_id, event_id, secret_hash, platform, app_version, locale, push_token,
       notifications_enabled, created_at, last_seen_at, updated_at)
     SELECT ${org}, ${e}, ${q(SEEDED)}, x.platform, x.version, x.locale,
       CASE WHEN x.notify THEN ${q(`${SEEDED}-`)} || d.day || '-' || g.i END, x.notify, x.at, x.at, x.at
     FROM (VALUES ${days.map((d) => `(${q(d.day)}, ${d.installs})`).join(", ")}) AS d(day, n),
       generate_series(1, d.n) AS g(i),
       LATERAL (SELECT
         CASE WHEN random() < 0.58 THEN 'ios' ELSE 'android' END AS platform,
         (SELECT v FROM (VALUES ('1.2.0', 0.7), ('1.1.3', 0.92), ('1.0.0', 1.0)) AS v(v, c)
           WHERE c >= r.r ORDER BY c LIMIT 1) AS version,
         (SELECT l FROM (VALUES ${localeShares.map(([l, c]) => `(${q(l as string)}, ${c})`).join(", ")}) AS l(l, c)
           WHERE c >= r.l ORDER BY c LIMIT 1) AS locale,
         random() < 0.62 AS notify,
         LEAST(now(), (d.day::date + make_interval(mins => (420 + floor(random() * 960))::int)) AT TIME ZONE ${q(tz)}) AS at
         FROM (SELECT random() AS r, random() AS l, g.i AS i) r) x;`,
  );

  // Favorites of sessions and participants, each item kept by its share of the installs.
  const sessions = published(docsOf(b, "sessions"), b.editionId);
  const participants = inEdition(b, "participants", "lineup-entries", "participantId");
  const favorites = [
    ...sessions.map((s) => [
      "session",
      s.id as string,
      0.02 + 0.3 * unit(s.id as string, "fav") ** 2,
    ]),
    ...participants.map((p) => [
      "participant",
      p.id as string,
      0.01 + 0.2 * unit(p.id as string, "fav") ** 3,
    ]),
  ] as [string, string, number][];
  if (favorites.length) {
    sql.push(
      `INSERT INTO device_favorites (org_id, device_id, event_id, item_id, kind, ref_id, favorite, updated_at_ms, writer)
       SELECT ${org}, d.id, ${e}, f.kind || ':' || f.id, f.kind, f.id, true,
         (extract(epoch FROM d.created_at) * 1000)::bigint + 60000, d.id::text
       FROM devices d, (VALUES ${favorites.map(([k, id, p]) => `(${q(k)}, ${q(id)}, ${p.toFixed(4)})`).join(", ")}) AS f(kind, id, p)
       WHERE d.event_id = ${e} AND d.secret_hash = ${q(SEEDED)} AND random() < f.p;`,
    );
  }

  // The notifications, sent to the installs that had notifications on by then.
  for (const s of sends) {
    const at = `(${q(s.day)}::date + interval '${s.hour} hours') AT TIME ZONE ${q(tz)}`;
    sql.push(
      `INSERT INTO push_notifications (id, org_id, event_id, title, body, audience, state, targeted, sent,
         started_at, finished_at, schema_version, created_at, updated_at)
       SELECT ${q(s.id)}, ${org}, ${e}, ${q(JSON.stringify(s.title))}::jsonb, '{}'::jsonb, '{}'::jsonb, 'sent', n, n,
         ${at}, ${at} + interval '2 minutes', 1, ${at} - interval '1 hour', ${at} + interval '2 minutes'
       FROM (SELECT count(*)::int AS n FROM devices WHERE event_id = ${e} AND notifications_enabled
         AND created_at < ${at}) c;`,
    );
  }

  // The counters of the whole event, per hour and per day: sessions and their length, ticket
  // clicks and map opens in the app; page views (the whole site's row, with its visitors),
  // ticket clicks and map opens on the website.
  const hours: string[] = [];
  const dayRows: string[] = [];
  const row = (
    surface: string,
    day: string,
    metric: string,
    kind: string,
    ref: string,
    n: number,
    d = 0,
    f = 0,
  ) => `(${q(surface)}, ${q(day)}, ${q(metric)}, ${q(kind)}, ${q(ref)}, ${n}, ${d}, ${f})`;
  for (const d of days) {
    const sessionHours = spread(d.sessions, d.during ? HOURS.during : HOURS.before);
    // A notification brings people back in its hour and the one after.
    for (const s of sends.filter((x) => x.day === d.day)) {
      sessionHours[s.hour]! += Math.round(d.sessions * 0.04);
      if (s.hour < 23) sessionHours[s.hour + 1]! += Math.round(d.sessions * 0.015);
    }
    const sessionTotal = sessionHours.reduce((a, b) => a + b, 0);
    const average = d.sessions ? d.seconds / d.sessions : 0;
    const metrics: [string, string, number[]][] = [
      ["app", "session", sessionHours],
      ["app", "session_seconds", sessionHours.map((n) => Math.round(n * average))],
      ["app", "ticket_click", spread(d.appTickets, HOURS.before)],
      ["app", "map_open", spread(d.appMaps, d.during ? HOURS.during : HOURS.before)],
      ["web", "page_view", spread(d.pageViews, HOURS.web)],
      ["web", "ticket_click", spread(d.webTickets, HOURS.web)],
      ["web", "map_open", spread(d.webMaps, HOURS.web)],
    ];
    for (const [surface, metric, byHour] of metrics) {
      byHour.forEach((n, h) => {
        if (n > 0)
          hours.push(
            `(${q(surface)}, ${q(`${d.day} ${String(h).padStart(2, "0")}:00`)}, ${q(metric)}, ${n})`,
          );
      });
      const n = byHour.reduce((a, b) => a + b, 0);
      if (n === 0) continue;
      if (metric === "session")
        dayRows.push(row(surface, d.day, metric, "", "", sessionTotal, d.active, d.fresh));
      else if (metric === "page_view")
        dayRows.push(row(surface, d.day, metric, "", "", n, d.visitors));
      else dayRows.push(row(surface, d.day, metric, "", "", n));
    }
    // Where the website's visitors came from.
    for (const r of REFERRERS) {
      const n = Math.round(d.visitors * r.share * jitter(0.2, d.day, r.value));
      if (n > 0) dayRows.push(row("web", d.day, "referrer", r.kind, r.value, n, n));
    }
    // The day's visitors by country, device, browser and system: each trait adds up to them.
    const traits: [string, [string, number][]][] = [
      ["country", countries(b.country)],
      ...(["device", "browser", "os"] as const).map(
        (k) => [k, TRAITS[k][d.during ? "during" : "before"]] as [string, [string, number][]],
      ),
    ];
    for (const [kind, shares] of traits) {
      const counts = spread(
        d.visitors,
        shares.map(([v, w]) => w * jitter(0.15, d.day, kind, v)),
      );
      shares.forEach(([value], i) => {
        if (counts[i]! > 0) dayRows.push(row("web", d.day, "visitor", kind, value, counts[i]!));
      });
    }
  }

  // Views of the program and the articles, logos seen and clicked, the website's pages: each
  // item's share of the day from its name, so the same items lead at every seed.
  const items: [string, string, number, number][] = [];
  const share = (docs: Doc[], kind: string, app: number, web: number, skew = 2) => {
    const weights = docs.map((x) => 0.15 + unit(x.id as string, "views") ** skew);
    const sum = weights.reduce((a, b) => a + b, 0);
    docs.forEach((x, i) =>
      items.push([kind, x.id as string, (app * weights[i]!) / sum, (web * weights[i]!) / sum]),
    );
  };
  share(sessions, "session", 0.9, 0.25);
  share(participants, "participant", 0.7, 0.2, 3);
  share(inEdition(b, "places", "place-entries", "placeId"), "place", 0.25, 0.05);
  share(published(docsOf(b, "articles")), "article", 0.15, 0.12);
  for (const d of days) {
    for (const [kind, id, app, web] of items) {
      const a = Math.round(d.sessions * app * jitter(0.25, d.day, id, "app"));
      const w = Math.round(d.pageViews * web * jitter(0.25, d.day, id, "web"));
      if (a > 0) dayRows.push(row("app", d.day, "view", kind, id, a, Math.ceil(a * 0.7)));
      if (w > 0) dayRows.push(row("web", d.day, "view", kind, id, w, Math.ceil(w * 0.8)));
    }
  }
  const partners = inEdition(b, "partners", "partner-entries", "partnerId");
  partners.forEach((p, i) => {
    const id = p.id as string;
    // The first partners are the main ones: their logos are on more screens and pages.
    const weight = (1 / (1 + i * 0.35)) * jitter(0.15, id, "weight");
    const rate = 0.006 + 0.022 * unit(id, "rate");
    for (const d of days) {
      const app = Math.round(d.sessions * weight * jitter(0.15, d.day, id, "app"));
      const web = Math.round(d.pageViews * weight * 0.25 * jitter(0.15, d.day, id, "web"));
      const seen = Math.round(app / 1.9);
      // Phones seeing the logo for the first time: many at first, fewer as the days go by.
      const first = Math.round(seen * Math.max(0.08, 0.6 * Math.exp(-(d.k - days[0]!.k) / 14)));
      if (app > 0) dayRows.push(row("app", d.day, "impression", "partner", id, app, seen, first));
      if (web > 0)
        dayRows.push(row("web", d.day, "impression", "partner", id, web, Math.round(web / 1.5)));
      const appClicks = Math.round(app * rate);
      const webClicks = Math.round(web * rate * 1.3);
      if (appClicks > 0) {
        dayRows.push(row("app", d.day, "click", "partner", id, appClicks, appClicks));
        dayRows.push(
          row("app", d.day, "view", "partner", id, Math.round(appClicks * 1.4), appClicks),
        );
      }
      if (webClicks > 0) {
        dayRows.push(row("web", d.day, "click", "partner", id, webClicks, webClicks));
        dayRows.push(
          row("web", d.day, "view", "partner", id, Math.round(webClicks * 1.2), webClicks),
        );
      }
    }
  });
  // Promos of the edition: counted by promo and by slot, the slots sharing a promo's views by
  // their weight.
  const promoEntries = published(docsOf(b, "promo-entries"), b.editionId);
  promoEntries.forEach((e, i) => {
    const id = e.promoId as string;
    const slots = e.placements as { slot: string; weight?: number }[];
    const total = slots.reduce((n, p) => n + (p.weight ?? 1), 0);
    const rate = 0.004 + 0.016 * unit(id, "rate");
    for (const d of days) {
      const app = Math.round(
        d.sessions * 0.6 * (1 / (1 + i * 0.5)) * jitter(0.2, d.day, id, "app"),
      );
      // The website has no session, search, favorites or More slot.
      const web = Math.round(d.pageViews * 0.15 * (1 / (1 + i * 0.5)) * jitter(0.2, d.day, id));
      const counts: [string, number, number][] = [];
      for (const p of slots) {
        const share = (p.weight ?? 1) / total;
        counts.push(["app", Math.round(app * share), Math.round(app * share * rate)]);
        if (!APP_SLOTS.has(p.slot)) {
          counts.push(["web", Math.round(web * share), Math.round(web * share * rate * 1.3)]);
        } else counts.push(["web", 0, 0]);
      }
      for (const surface of ["app", "web"]) {
        let seen = 0;
        let taps = 0;
        slots.forEach((p, j) => {
          const [, n, c] = counts[j * 2 + (surface === "app" ? 0 : 1)]!;
          const ref = `${id}:${p.slot}`;
          if (n > 0) dayRows.push(row(surface, d.day, "impression", "promo_slot", ref, n));
          if (c > 0) dayRows.push(row(surface, d.day, "click", "promo_slot", ref, c));
          seen += n;
          taps += c;
        });
        if (seen > 0) dayRows.push(row(surface, d.day, "impression", "promo", id, seen));
        if (taps > 0) dayRows.push(row(surface, d.day, "click", "promo", id, taps));
      }
    }
  });
  const pages = published(docsOf(b, "pages"));
  const home = (b.site.homePageId as string | undefined) ?? pages[0]?.id;
  const pageWeights = pages.map((p) =>
    p.id === home ? 4 : 0.3 + unit(p.id as string, "page") ** 2,
  );
  const pageSum = pageWeights.reduce((a, c) => a + c, 0);
  for (const d of days) {
    pages.forEach((p, i) => {
      const n = Math.round((d.pageViews * pageWeights[i]!) / pageSum);
      if (n > 0)
        dayRows.push(
          row("web", d.day, "page_view", "page", p.id as string, n, Math.round(n / 1.6)),
        );
    });
  }

  const chunks = <T>(xs: T[], n = 2000) =>
    Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));
  for (const part of chunks(hours)) {
    sql.push(
      `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, count)
       SELECT ${org}, ${e}, v.surface, v.hour::timestamp AT TIME ZONE ${q(tz)}, v.metric, v.n
       FROM (VALUES ${part.join(",\n")}) AS v(surface, hour, metric, n)
       ON CONFLICT (event_id, surface, hour, metric, kind, ref_id) DO UPDATE SET
         count = stat_hours.count + excluded.count;`,
    );
  }
  // A whole-event row of a day only adds its uniques: its count is in the hours above.
  for (const part of chunks(dayRows)) {
    sql.push(
      `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count, daily_uniques, new_uniques)
       SELECT ${org}, ${e}, v.surface, ${noon("v.day")}, v.metric, v.kind, v.ref,
         CASE WHEN v.kind = '' THEN 0 ELSE v.n END, v.d, v.f
       FROM (VALUES ${part.join(",\n")}) AS v(surface, day, metric, kind, ref, n, d, f)
       ON CONFLICT (event_id, surface, hour, metric, kind, ref_id) DO UPDATE SET
         count = stat_hours.count + excluded.count,
         daily_uniques = stat_hours.daily_uniques + excluded.daily_uniques,
         new_uniques = stat_hours.new_uniques + excluded.new_uniques;`,
    );
  }

  // The app's screens, from the stored app document: the home screen (first) most.
  const screenDays = days.map((d) => `(${q(d.day)}, ${d.sessions})`).join(", ");
  sql.push(
    `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count, daily_uniques)
     SELECT ${org}, ${e}, 'app', ${noon("d.day")}, 'screen_view', 'screen', s.id, v.n, ceil(v.n * 0.6)
     FROM (SELECT x.s ->> 'id' AS id, x.n FROM apps a, jsonb_array_elements(a.doc -> 'screens')
       WITH ORDINALITY AS x(s, n) WHERE a.event_id = ${e}) s,
       (VALUES ${screenDays}) AS d(day, sessions),
       LATERAL (SELECT round(d.sessions * 2.4 / (s.n + 0.6) * (0.85 + random() * 0.3))::bigint AS n) v
     WHERE v.n > 0 AND char_length(s.id) <= 64;`,
  );

  // The website's page views by path, from the live slugs: each locale's home most, then each
  // page, then the detail pages of the artists, places and articles under theirs; then by
  // locale, from the paths. Every path is the address the site serves, locale prefix included.
  const webDays = days.map((d) => `(${q(d.day)}, ${d.pageViews})`).join(", ");
  sql.push(
    `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count)
     WITH loc AS (
       SELECT l AS locale, CASE WHEN l = e.default_locale THEN '' ELSE '/' || l END AS prefix,
         CASE WHEN l = e.default_locale THEN 1.0 WHEN l = 'fr' THEN 0.55 ELSE 0.18 END AS w
       FROM events e, unnest(e.enabled_locales) AS l WHERE e.id = ${e}),
     site AS (SELECT doc FROM sites WHERE event_id = ${e}),
     page AS (
       SELECT p.id::text AS id, p.slug FROM pages p
       WHERE p.event_id = ${e} AND p.deleted_at IS NULL AND p.status = 'published'),
     detail AS (
       SELECT 'participants' AS feed, t.id::text AS id, t.slug FROM participants t
         WHERE t.event_id = ${e} AND t.deleted_at IS NULL
       UNION ALL SELECT 'places', t.id::text, t.slug FROM places t
         JOIN place_entries pe ON pe.place_id = t.id AND pe.edition_id = ${q(b.editionId)}
           AND pe.deleted_at IS NULL
         WHERE t.event_id = ${e} AND t.deleted_at IS NULL
       UNION ALL SELECT 'articles', t.id::text, t.slug FROM articles t
         WHERE t.event_id = ${e} AND t.deleted_at IS NULL),
     path AS (
       SELECT loc.prefix || '/' AS path, 5.0 * loc.w AS w FROM loc
       UNION ALL
       SELECT loc.prefix || '/' || (page.slug ->> loc.locale),
         (0.4 + (abs(hashtext(page.id)) % 100) / 80.0) * loc.w
       FROM page, loc, site
       WHERE page.id <> site.doc ->> 'homePageId' AND page.slug ? loc.locale
       UNION ALL
       SELECT loc.prefix || '/' || (page.slug ->> loc.locale) || '/' || (detail.slug ->> loc.locale),
         (0.01 + ((abs(hashtext(detail.id)) % 100) / 100.0) ^ 3 * 0.5) * loc.w
       FROM detail, loc, site, page
       WHERE page.id = site.doc -> 'detailPages' ->> detail.feed
         AND page.slug ? loc.locale AND detail.slug ? loc.locale),
     share AS (SELECT path, w / sum(w) OVER () AS s FROM path WHERE char_length(path) <= 200)
     SELECT ${org}, ${e}::uuid, 'web', ${noon("d.day")}, 'page_view', 'path', share.path, v.n
     FROM share, (VALUES ${webDays}) AS d(day, views),
       LATERAL (SELECT round(d.views * share.s * (0.85 + random() * 0.3))::bigint AS n) v
     WHERE v.n > 0
     ON CONFLICT DO NOTHING;`,
    `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count)
     SELECT ${org}, ${e}::uuid, 'web', s.hour, 'page_view', 'locale',
       CASE WHEN split_part(s.ref_id, '/', 2) <> e.default_locale
         AND split_part(s.ref_id, '/', 2) = ANY(e.enabled_locales)
         THEN split_part(s.ref_id, '/', 2) ELSE e.default_locale END,
       sum(s.count)
     FROM stat_hours s JOIN events e ON e.id = s.event_id
     WHERE s.event_id = ${e} AND s.surface = 'web' AND s.metric = 'page_view' AND s.kind = 'path'
     GROUP BY 1, 2, 3, 4, 5, 6, 7;`,
  );

  // Opens of the notifications, from what each was sent to: most on its day, a few the next.
  for (const s of sends) {
    const next = addDays(s.day, 1);
    sql.push(
      `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count, daily_uniques, new_uniques)
       SELECT ${org}, ${e}, 'app', ${noon("v.day")}, 'push_open', 'push', n.id::text,
         round(n.sent * v.opens)::bigint, round(n.sent * v.firsts)::bigint, round(n.sent * v.firsts)::bigint
       FROM push_notifications n, (VALUES (${q(s.day)}, 0.34, 0.27), (${q(next)}, 0.05, 0.03)) AS v(day, opens, firsts)
       WHERE n.id = ${q(s.id)} AND v.day <= ${q(days.at(-1)!.day)};`,
    );
  }
  sql.push("COMMIT;");
  return sql.join("\n");
}
