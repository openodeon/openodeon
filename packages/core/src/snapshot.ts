/**
 * Layout snapshots: one per event, surface, locale, capability set and protocol, named by the
 * sha256 of its canonical JSON and stored by that name so it stays fetchable after upgrades.
 *
 * Building is `compileSite` (`site/compile.ts`). An app snapshot is compiled from the live
 * version of the event's app document, or from the festival pack's default app before the first
 * publish, with the app's controls. A web snapshot is compiled from the live version of
 * the site: the site document, navigation, theme and pages, with the site catalog's overrides.
 *
 * The pointer stays cheap: it hashes its build inputs and looks the key up in
 * `layout_snapshot_index`. Only a miss loads the version body and compiles.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  App,
  appCapabilities,
  AppControls,
  APP_LINK_PATH,
  appLinkHost,
  canonicalJson,
  capabilitySet,
  capsHash,
  currentCapabilities,
  DAY_STARTS_AT_DEFAULT,
  defaultAppControls,
  eventApiUrl,
  localeTag,
  type AppPlatform,
  type OverridesByLocale,
  type Proto,
  type SiteVersionBody,
  type SnapshotEvent,
  type Surface,
  uuid,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { defaultApp } from "./app/default.ts";
import type { CoreBinding } from "./binding.ts";
import { ServiceError } from "./errors.ts";
import { feedHeads } from "./feed.ts";
import { suspendedError } from "./organizations/suspension.ts";
import { apiLinkAddress, formPagesAddress, ticketPagesAddress } from "./app-links/address.ts";
import {
  compileSite,
  type BuiltSnapshot,
  type EventTexts,
  type FormPagesAddress,
  type TicketSalesAddress,
  type SiteLinks,
} from "@openodeon/document";
import { versionInput } from "@openodeon/document";
import {
  indexedSnapshot,
  loadAppVersionBody,
  loadVersionBody,
  snapshotKey,
  storeSnapshot,
} from "./site/store.ts";

export type { BuiltSnapshot } from "@openodeon/document";

export interface BuildSnapshotInput {
  event: SnapshotEvent;
  locale: string;
  /** Block types the client renders. */
  caps: string[];
  proto: Proto;
  /** `app` (the default): the app document. `web`: the live version's site and pages. */
  surface?: Surface;
  /** The event's name and the current edition's name, which `event` carries flattened. */
  texts?: EventTexts;
  /** The live version of the event's site: a web snapshot is compiled from it. */
  live?: { version: number; body: SiteVersionBody } | null;
  /**
   * The app document an app snapshot is compiled from, with its published version and the app
   * catalog's overrides. Absent: the festival pack's default app, with no overrides.
   */
  app?: { version?: number; doc: App; strings: OverridesByLocale };
  /** The app's controls (an app snapshot). Absent: none. */
  controls?: AppControls;
  /** The client's platform (`X-Odeon-Client`), which picks the build numbers of the controls. */
  platform?: string;
  /** The event's published website, which an app snapshot addresses (`siteUrl`, `pageUrls`). */
  siteLinks?: SiteLinks;
  /** Where the pages of the event's forms are, which an app snapshot gives as `formsUrl`. */
  formPages?: FormPagesAddress;
  /**
   * Where the event's checkout is and its currency while it sells tickets, which an app snapshot
   * gives as `ticketsUrl` and `ticketsCurrency`.
   */
  ticketSales?: TicketSalesAddress;
  /** The app link to the app's home, which a draft app snapshot gives as `appLinkUrl`. */
  appLinkUrl?: string;
  /** The install's logo.dev publishable key, which the snapshot carries. */
  logoDevToken?: string;
}

/** The build numbers of the controls for a platform; 0 for any other platform. */
export function platformBuilds(
  controls: AppControls | undefined,
  platform: string | undefined,
): { minSupportedBuild: number; recommendedBuild: number } {
  const p = platform as AppPlatform | undefined;
  const of = (b: AppControls["minSupportedBuild"] | undefined) =>
    p === "ios" || p === "android" ? (b?.[p] ?? 0) : 0;
  return {
    minSupportedBuild: of(controls?.minSupportedBuild),
    recommendedBuild: of(controls?.recommendedBuild),
  };
}

/** Pure: the same input always gives the same snapshot and name. */
export function buildSnapshot(core: CoreBinding, input: BuildSnapshotInput): BuiltSnapshot {
  const common = {
    locale: input.locale,
    caps: input.caps,
    proto: input.proto,
    event: input.event,
    ...(input.texts ? { texts: input.texts } : {}),
    ...(input.logoDevToken ? { logoDevToken: input.logoDevToken } : {}),
  };
  if (input.surface === "web") {
    if (!input.live) throw new ServiceError("site_not_published", 404);
    return compileSite(
      core,
      versionInput(input.live.version, input.live.body, { surface: "web", ...common }),
    );
  }
  const app = input.app ?? { doc: defaultApp(input.event), strings: {} };
  return compileSite(core, {
    surface: "app",
    ...common,
    app: { ...(app.version !== undefined ? { version: app.version } : {}), doc: app.doc },
    controls: input.controls ?? defaultAppControls(),
    strings: app.strings,
    ...(input.siteLinks ? { siteLinks: input.siteLinks } : {}),
    ...(input.formPages ? { formPages: input.formPages } : {}),
    ...(input.ticketSales ? { ticketSales: input.ticketSales } : {}),
    ...(input.appLinkUrl ? { appLinkUrl: input.appLinkUrl } : {}),
    ...platformBuilds(input.controls, input.platform),
  });
}

/**
 * Parses the `caps` query parameter: block types separated by commas. Missing means every block
 * type this server knows (a web client built from the same commit).
 */
export function parseCaps(param: string | undefined): string[] {
  if (param === undefined) return currentCapabilities();
  const list = param
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    return capabilitySet(list);
  } catch {
    throw new ServiceError("invalid_caps", 400);
  }
}

/** Capability sets by hash: this server's own two, then those binaries announced. */
const knownCaps = new Map<string, string[]>(
  [currentCapabilities(), appCapabilities()].map((l) => [capsHash(l), l]),
);
/** Announced sets this process has seen; each is recorded in `client_capabilities` once. */
const KNOWN_CAPS_MAX = 10_000;

/**
 * The block types a pointer request is compiled for:
 *
 * - `caps` listed: those, recorded under their hash so later requests may send the hash alone.
 *   A list naming a type this server does not know is used but not recorded.
 * - No `caps` but a hash in `X-Odeon-Client`: the list recorded for it, else `400 caps_unknown`
 *   (the client asks again with `caps`). This server's own app-surface set and full set are known
 *   without a record.
 * - Neither: every block type this server knows.
 */
export async function clientCaps(
  db: Db,
  q: { caps?: string; capsHash?: string },
): Promise<string[]> {
  if (q.caps !== undefined) {
    const list = parseCaps(q.caps);
    const hash = capsHash(list);
    if (knownCaps.has(hash)) return list;
    const ours = new Set(currentCapabilities());
    if (list.every((t) => ours.has(t))) {
      await db.execute(sql`INSERT INTO client_capabilities (caps_hash, block_types)
        VALUES (${hash}, ${`{${list.join(",")}}`}::text[]) ON CONFLICT (caps_hash) DO NOTHING`);
      if (knownCaps.size < KNOWN_CAPS_MAX) knownCaps.set(hash, list);
    }
    return list;
  }
  if (q.capsHash === undefined) return currentCapabilities();
  const known = knownCaps.get(q.capsHash);
  if (known) return known;
  const [row] = (
    await db.execute(
      sql`SELECT block_types FROM client_capabilities WHERE caps_hash = ${q.capsHash}`,
    )
  ).rows as { block_types: string[] }[];
  if (!row) throw new ServiceError("caps_unknown", 400);
  const list = capabilitySet(row.block_types);
  if (knownCaps.size < KNOWN_CAPS_MAX) knownCaps.set(q.capsHash, list);
  return list;
}

export interface PublicEvent {
  orgId: string;
  eventId: string;
  /** The snapshot's `event`: zone, locales, the current edition and its dates. */
  event: SnapshotEvent;
  /** First and last day of the current edition. */
  dates: { startsOn?: string; endsOn?: string };
  /** The event's name and the current edition's name, as stored: a snapshot flattens them. */
  texts: EventTexts;
  /** The live version of the event's site and its `content_hash`, null when none is published. */
  live: { version: number; hash: string } | null;
  /** The live version of the event's app and its `content_hash`, null when none is published. */
  app: { version: number; hash: string } | null;
  /** The app's controls: the default ones before the app has a row. */
  controls: AppControls;
  /**
   * The event's site hostnames: its primary custom name while not in `error`, and its platform
   * label (`canonicalSiteHost` picks between them the same way).
   */
  hosts: { primary: string | null; platform: string | null };
  /** The organization is suspended: its app pointer names a maintenance snapshot. */
  suspended: boolean;
  /**
   * While the event sells tickets (it has the `tickets` product and its current edition's ticket
   * settings have sales open), the currency they sell in; null otherwise. An app snapshot then
   * carries `ticketsUrl` and `ticketsCurrency`.
   */
  sales: { currency: string } | null;
}

/** How the install addresses an event's website, for app snapshots. */
export interface SiteAddressOptions {
  /** `ODEON_SITE_BASE_DOMAIN`: an event's platform hostname is `{label}.{baseDomain}`. */
  baseDomain: string | null;
  /** `ODEON_SITE_URL`: the site's address for an event without a hostname. */
  siteUrl: string | null;
}

/**
 * The base address of an event's website, without a trailing slash: `https://` and its canonical
 * host (the primary custom name, else the platform hostname), else the install's site URL, as
 * preview links have it. Null when the install knows none.
 */
export function siteBaseUrl(
  hosts: PublicEvent["hosts"],
  o: SiteAddressOptions | undefined,
): string | null {
  const host = canonicalHostOf(hosts, o);
  if (host) return `https://${host}`;
  return o?.siteUrl ? o.siteUrl.replace(/\/+$/, "") : null;
}

/** An event's canonical host, as `canonicalSiteHost` picks it: null without a hostname. */
function canonicalHostOf(
  hosts: PublicEvent["hosts"],
  o: SiteAddressOptions | undefined,
): string | null {
  return (
    hosts.primary ?? (o?.baseDomain && hosts.platform ? `${hosts.platform}.${o.baseDomain}` : null)
  );
}

/**
 * Where the pages of an event's forms are, for an app snapshot's `formsUrl` (`formPagesAddress`
 * from the event's canonical host): the published snapshot's and the draft's are the same.
 */
export function formPagesOf(
  hosts: PublicEvent["hosts"],
  o: SiteAddressOptions | undefined,
  eventId: string,
): FormPagesAddress | null {
  return formPagesAddress(canonicalHostOf(hosts, o), { siteUrl: o?.siteUrl ?? null }, eventId);
}

/**
 * Where an event's checkout is and the currency it sells in, for an app snapshot's `ticketsUrl`
 * and `ticketsCurrency` (`ticketPagesAddress` from the event's canonical host): null unless the
 * event sells tickets now (`PublicEvent.sales`) and the install knows the website's address.
 */
export function ticketSalesOf(
  state: Pick<PublicEvent, "hosts" | "sales">,
  o: SiteAddressOptions | undefined,
  eventId: string,
): TicketSalesAddress | null {
  if (!state.sales) return null;
  const pages = ticketPagesAddress(
    canonicalHostOf(state.hosts, o),
    { siteUrl: o?.siteUrl ?? null },
    eventId,
  );
  return pages ? { pages, currency: state.sales.currency } : null;
}

/**
 * The app link to the home of an event's app, for a draft app snapshot's `appLinkUrl`: the `url`
 * of `appLinkAddress`, on the event's canonical host, or under the event's id on the API host
 * (`baseUrl`, `ODEON_BASE_URL`) for an install without a base domain. Null when the install
 * knows neither.
 */
export function appLinkUrlOf(
  hosts: PublicEvent["hosts"],
  o: SiteAddressOptions | undefined,
  baseUrl: string | undefined,
  eventId: string,
): string | null {
  if (!o?.baseDomain) return baseUrl ? apiLinkAddress(baseUrl, eventId).url : null;
  const host = canonicalHostOf(hosts, o);
  return host && appLinkHost.safeParse(host).success ? `https://${host}${APP_LINK_PATH}` : null;
}

/** The `event` of a snapshot: the zone, the locales and the current edition with its dates. */
export function snapshotEventFor(pub: Pick<PublicEvent, "event" | "dates">): SnapshotEvent {
  return { ...pub.event, ...pub.dates };
}

/**
 * Finds a live event for a public read, by its id or by its slug. An id names one event of the
 * install; a slug is unique per organization only, so it can name several (`event_ambiguous`).
 */
export async function findPublicEvent(
  db: Db,
  by: { slug: string } | { eventId: string },
): Promise<PublicEvent> {
  const found = await lookupPublicEvent(db, by);
  return withOrg(db, found.orgId, (tx) => publicEventOf(tx, found));
}

/** The event `found` names, with what a snapshot of it is built from. */
async function publicEventOf(tx: Tx, found: FoundEvent): Promise<PublicEvent> {
  const state = await eventState(tx, found.eventId);
  if (!state) throw new ServiceError("event_not_found", 404);
  return { ...found, ...state };
}

interface FoundEvent {
  orgId: string;
  eventId: string;
  suspended: boolean;
}

/** The one live event an id or a slug names, with its organization and its suspension. */
async function lookupPublicEvent(
  db: Db,
  by: { slug: string } | { eventId: string },
): Promise<FoundEvent> {
  if ("eventId" in by && !uuid.safeParse(by.eventId).success) {
    throw new ServiceError("event_not_found", 404);
  }
  const lookup =
    "eventId" in by
      ? sql`odeon_public_event_by_id(${by.eventId})`
      : sql`odeon_public_event(${by.slug})`;
  // With the organization's suspension, in the same query.
  const all = (
    await db.execute(sql`SELECT l.org_id, l.event_id, o.suspended_at IS NOT NULL AS suspended
      FROM ${lookup} l JOIN organizations o ON o.id = l.org_id`)
  ).rows as { org_id: string; event_id: string; suspended: boolean }[];
  // A suspended organization's event never makes a slug ambiguous.
  const active = all.filter((r) => !r.suspended);
  const found = active.length > 0 ? active : all;
  if (found.length === 0) throw new ServiceError("event_not_found", 404);
  // A slug two organizations use names no event; an id always names one.
  if (found.length > 1) throw new ServiceError("event_ambiguous", 409);
  const { org_id: orgId, event_id: eventId, suspended } = found[0]!;
  return { orgId, eventId, suspended };
}

/** Stored controls in the current shape; anything that no longer decodes counts as none. */
export function readControls(raw: unknown): AppControls {
  const parsed = AppControls.safeParse({ ...defaultAppControls(), ...(raw as object | null) });
  return parsed.success ? parsed.data : defaultAppControls();
}

/**
 * What a snapshot of an event is built from, in one query: its locales, its current edition
 * (`odeon_current_edition`) with its time zone (`UTC` without one), the live versions of its site
 * and its app with their hashes, and the app's controls. Null for an unknown event.
 */
export async function eventState(
  tx: Tx,
  eventId: string,
): Promise<Omit<PublicEvent, "orgId" | "eventId" | "suspended"> | null> {
  const [ev] = (
    await tx.execute(
      sql`SELECT e.name, e.activity_name, e.activity_name_plural, e.perpetual, cur.time_zone, e.default_locale, e.enabled_locales, cur.id AS edition_id,
            cur.day_starts_at, cur.starts_on::text AS starts_on, cur.ends_on::text AS ends_on,
            cur.name AS edition_name,
            s.live_version, v.content_hash,
            a.live_version AS app_live_version, av.content_hash AS app_content_hash,
            a.controls AS app_controls,
            (SELECT d.hostname FROM site_domains d WHERE d.event_id = e.id AND d.is_primary
               AND d.status <> 'error' LIMIT 1) AS primary_host,
            (SELECT d.hostname FROM site_domains d WHERE d.event_id = e.id AND d.kind = 'platform'
               LIMIT 1) AS platform_label,
            (SELECT ts.currency FROM ticket_settings ts WHERE ts.edition_id = cur.id
               AND ts.deleted_at IS NULL AND ts.sales_open
               AND coalesce((odeon_event_products(e.id) ->> 'tickets')::boolean, false))
              AS sales_currency
          FROM events e LEFT JOIN editions cur ON cur.id = odeon_current_edition(e.id)
            LEFT JOIN sites s ON s.event_id = e.id
            LEFT JOIN site_versions v ON v.event_id = s.event_id AND v.version = s.live_version
            LEFT JOIN apps a ON a.event_id = e.id
            LEFT JOIN app_versions av ON av.event_id = a.event_id AND av.version = a.live_version
          WHERE e.id = ${eventId}`,
    )
  ).rows as {
    name: Record<string, string>;
    activity_name: Record<string, string>;
    activity_name_plural: Record<string, string>;
    perpetual: boolean;
    time_zone: string | null;
    default_locale: string;
    enabled_locales: string[];
    edition_id: string | null;
    day_starts_at: string | null;
    starts_on: string | null;
    ends_on: string | null;
    edition_name: Record<string, string> | null;
    live_version: number | null;
    content_hash: string | null;
    app_live_version: number | null;
    app_content_hash: string | null;
    app_controls: unknown;
    primary_host: string | null;
    platform_label: string | null;
    sales_currency: string | null;
  }[];
  if (!ev) return null;
  // The event's other live editions: a snapshot lists those its blocks name.
  const others = (
    await tx.execute(
      sql`SELECT id::text AS id, name, time_zone, day_starts_at, starts_on::text AS starts_on,
            ends_on::text AS ends_on
          FROM editions WHERE event_id = ${eventId} AND deleted_at IS NULL
            AND id IS DISTINCT FROM ${ev.edition_id}::uuid`,
    )
  ).rows as {
    id: string;
    name: Record<string, string>;
    time_zone: string;
    day_starts_at: string | null;
    starts_on: string | null;
    ends_on: string | null;
  }[];
  // The event's live seasons (a venue's): every snapshot lists them all.
  const seasonRows = (
    await tx.execute(
      sql`SELECT id::text AS id, name, starts_on::text AS starts_on, ends_on::text AS ends_on
          FROM seasons WHERE event_id = ${eventId} AND deleted_at IS NULL ORDER BY starts_on, id`,
    )
  ).rows as { id: string; name: Record<string, string>; starts_on: string; ends_on: string }[];
  const seasons: NonNullable<EventTexts["seasons"]> = {};
  for (const s of seasonRows) {
    seasons[s.id] = {
      ...(Object.keys(s.name).length ? { name: s.name } : {}),
      startsOn: s.starts_on,
      endsOn: s.ends_on,
    };
  }
  const editions: NonNullable<EventTexts["editions"]> = {};
  for (const ed of others) {
    editions[ed.id] = {
      ...(Object.keys(ed.name).length ? { name: ed.name } : {}),
      timeZone: ed.time_zone,
      dayStartsAt: ed.day_starts_at ?? DAY_STARTS_AT_DEFAULT,
      ...(ed.starts_on ? { startsOn: ed.starts_on } : {}),
      ...(ed.ends_on ? { endsOn: ed.ends_on } : {}),
    };
  }
  const versioned = (version: number | null, hash: string | null) =>
    version !== null && hash !== null ? { version, hash } : null;
  return {
    event: {
      id: eventId,
      perpetual: ev.perpetual,
      timeZone: ev.time_zone ?? "UTC",
      defaultLocale: ev.default_locale,
      enabledLocales: ev.enabled_locales,
      editionId: ev.edition_id,
      dayStartsAt: ev.day_starts_at ?? DAY_STARTS_AT_DEFAULT,
    },
    dates: {
      ...(ev.starts_on ? { startsOn: ev.starts_on } : {}),
      ...(ev.ends_on ? { endsOn: ev.ends_on } : {}),
    },
    texts: {
      ...(Object.keys(ev.name).length ? { name: ev.name } : {}),
      ...(Object.keys(ev.activity_name).length && Object.keys(ev.activity_name_plural).length
        ? { activityName: ev.activity_name, activityNamePlural: ev.activity_name_plural }
        : {}),
      ...(ev.edition_name && Object.keys(ev.edition_name).length
        ? { editionName: ev.edition_name }
        : {}),
      ...(others.length ? { editions } : {}),
      ...(seasonRows.length ? { seasons } : {}),
    },
    live: versioned(ev.live_version, ev.content_hash),
    app: versioned(ev.app_live_version, ev.app_content_hash),
    controls: readControls(ev.app_controls),
    hosts: { primary: ev.primary_host, platform: ev.platform_label },
    sales: ev.sales_currency ? { currency: ev.sales_currency } : null,
  };
}

export interface CurrentSnapshotRequest {
  /** The event, by its id, or by its slug where a person names it by hand. */
  event: { slug: string } | { eventId: string };
  /** Defaults to the event's default locale. */
  locale?: string;
  caps: string[];
  proto: Proto;
  /** `app` (the default) or `web`. A snapshot is for one surface. */
  surface?: Surface;
  /** The client's platform from `X-Odeon-Client`: an app snapshot's build numbers follow it. */
  platform?: string;
  /** The server release, part of what names a build: an upgrade can change what compile gives. */
  release?: string;
  /** How the install addresses websites: an app snapshot links to the event's live site. */
  site?: SiteAddressOptions;
  /**
   * The install's API address (`ODEON_BASE_URL`). With it an app pointer names the address the
   * event's apps use (`apiUrl`).
   */
  apiUrl?: string;
  /** The install's logo.dev publishable key (`ODEON_LOGO_DEV_TOKEN`): the snapshot carries it. */
  logoDevToken?: string;
}

/** The pointer apps poll: always re-checked, small. */
export interface SnapshotPointer {
  name: string;
  proto: Proto;
  /** Builds of the client's platform below this get a forced update screen; 0: none. */
  minSupportedBuild: number;
  /** Builds of the client's platform below this get an update prompt; 0: none. */
  recommendedBuild: number;
  /**
   * The API address the event's apps use now: on its custom domain when it has a
   * verified primary one, else the install's. An app moves to it once it answers there. Absent
   * from a web pointer.
   */
  apiUrl?: string;
  /**
   * App pointers of an event with an edition: every feed's head (`feedHeads`), by feed name.
   */
  heads?: Record<string, string>;
}

/** A pointer with what a server needs to share it between requests. */
export interface ScopedPointer {
  pointer: SnapshotPointer;
  /** Whose feed changes move the pointer's heads, and whose layout change its name. */
  scope: { orgId: string; eventId: string; editionId: string | null };
  /** The heads are settled (`feedHeads`); true for a pointer without heads. */
  settled: boolean;
}

/** The build numbers of a web snapshot, which no control sets. */
export const BUILDS = { minSupportedBuild: 0, recommendedBuild: 0 };

/**
 * The pointer to the event's current snapshot for this client. The name comes from
 * `layout_snapshot_index`, and the snapshot is compiled and stored only when the index has none
 * for these inputs. A web pointer without a live site version is `404 site_not_published`; an app
 * pointer without a live app version serves the festival pack's default app.
 */
export async function currentSnapshot(
  db: Db,
  core: CoreBinding,
  req: CurrentSnapshotRequest,
): Promise<SnapshotPointer> {
  return (await scopedSnapshot(db, core, req)).pointer;
}

/** `currentSnapshot`, with the pointer's scope and whether its heads are settled. */
export async function scopedSnapshot(
  db: Db,
  core: CoreBinding,
  req: CurrentSnapshotRequest,
): Promise<ScopedPointer> {
  if (req.locale !== undefined && !localeTag.safeParse(req.locale).success) {
    throw new ServiceError("invalid_locale", 400);
  }
  const surface = req.surface ?? "app";
  const found = await lookupPublicEvent(db, req.event);
  // One transaction for the event's state, the heads and the indexed snapshot: almost every call
  // finds its snapshot indexed already, and builds and writes only on a miss (a write transaction
  // per launch showed in the event-day load test).
  const out = await withOrg(db, found.orgId, async (tx): Promise<ScopedPointer | PublicEvent> => {
    const pub = await publicEventOf(tx, found);
    if (pub.suspended) return pub;
    const locale = req.locale ?? pub.event.defaultLocale;
    const event = snapshotEventFor(pub);
    const version = surface === "web" ? pub.live : pub.app;
    if (surface === "web" && !version) throw new ServiceError("site_not_published", 404);
    const builds = surface === "app" ? platformBuilds(pub.controls, req.platform) : BUILDS;
    const { minSupportedBuild: _m, recommendedBuild: _r, ...levers } = pub.controls;
    // An app snapshot addresses the live website's pages; it changes when the site is published.
    const siteBase = surface === "app" && pub.live ? siteBaseUrl(pub.hosts, req.site) : null;
    // And the pages of the event's forms, which are served without a live site version too: the
    // same address the staff's link has, so the pointer moves when the event's hostnames or the
    // install's addressing do.
    const formPages = surface === "app" ? formPagesOf(pub.hosts, req.site, pub.eventId) : null;
    // And the checkout while the event sells tickets: the pointer moves when sales open or close.
    const ticketSales = surface === "app" ? ticketSalesOf(pub, req.site, pub.eventId) : null;
    const key = snapshotKey({
      surface,
      locale,
      caps: req.caps,
      proto: req.proto,
      versionHash: version?.hash ?? null,
      event,
      texts: pub.texts,
      ...builds,
      release: req.release ?? "",
      ...(surface === "app" ? { controls: levers } : {}),
      ...(siteBase ? { site: { base: siteBase, hash: pub.live!.hash } } : {}),
      ...(formPages ? { forms: formPages } : {}),
      ...(ticketSales ? { tickets: ticketSales } : {}),
      ...(req.logoDevToken ? { logoDevToken: req.logoDevToken } : {}),
    });
    const apiUrl = appApiUrl(pub, req);
    const editionId = surface === "app" ? event.editionId : null;
    // The heads of the edition the snapshot reads, so an app reads only the feeds that moved.
    const read = editionId
      ? await feedHeads(tx, { orgId: pub.orgId, eventId: pub.eventId, editionId })
      : undefined;
    const pointer = (name: string): ScopedPointer => ({
      pointer: {
        name,
        proto: req.proto,
        ...builds,
        ...(apiUrl ? { apiUrl } : {}),
        ...(read ? { heads: read.heads } : {}),
      },
      scope: { orgId: pub.orgId, eventId: pub.eventId, editionId },
      settled: read?.settled ?? true,
    });
    const hit = await indexedSnapshot(tx, pub.eventId, key);
    if (hit) return pointer(hit);
    const input: BuildSnapshotInput = {
      event,
      locale,
      caps: req.caps,
      proto: req.proto,
      surface,
      texts: pub.texts,
      ...(req.logoDevToken ? { logoDevToken: req.logoDevToken } : {}),
    };
    if (surface === "web") {
      const body = await loadVersionBody(tx, pub.eventId, version!.version);
      // The version was live a moment ago; a rollback in between names another one next time.
      if (!body) throw new ServiceError("site_not_published", 404);
      input.live = { version: version!.version, body };
    } else {
      input.controls = pub.controls;
      input.platform = req.platform;
      if (formPages) input.formPages = formPages;
      if (ticketSales) input.ticketSales = ticketSales;
      const site = siteBase ? await loadVersionBody(tx, pub.eventId, pub.live!.version) : null;
      if (site?.site.homePageId) {
        input.siteLinks = {
          base: siteBase!,
          homePageId: site.site.homePageId,
          pages: site.pages.map((p) => ({ id: p.id, slug: p.slug })),
        };
      }
      if (version) {
        const body = await loadAppVersionBody(tx, pub.eventId, version.version);
        if (body) input.app = { version: version.version, doc: body.app, strings: body.strings };
      }
    }
    const { name, snapshot } = buildSnapshot(core, input);
    await storeSnapshot(tx, { ...pub, key }, name, snapshot);
    return pointer(name);
  });
  if (!("pointer" in out)) {
    if (surface === "web") throw suspendedError();
    return {
      pointer: await darkSnapshot(db, core, out, req),
      scope: { orgId: out.orgId, eventId: out.eventId, editionId: null },
      settled: true,
    };
  }
  return out;
}

/** The `apiUrl` of an app pointer, or null for a web one or without the install's address. */
function appApiUrl(pub: PublicEvent, req: CurrentSnapshotRequest): string | null {
  if ((req.surface ?? "app") !== "app" || !req.apiUrl) return null;
  return eventApiUrl(pub.hosts.primary, req.apiUrl);
}

/** The controls of a suspended organization's app: maintenance mode with the app's own text. */
const DARK_CONTROLS: AppControls = { ...defaultAppControls(), maintenance: { enabled: true } };

/**
 * The pointer of a suspended organization's app: a snapshot of the festival pack's
 * default app in maintenance mode, with the app's own maintenance text and nothing of the
 * organization's (no app document, no edition name or links, no string overrides, no site
 * links). Its build numbers are 0. Stored with `dark`, the only kind `snapshotByName` serves while
 * the organization is suspended.
 */
async function darkSnapshot(
  db: Db,
  core: CoreBinding,
  pub: PublicEvent,
  req: CurrentSnapshotRequest,
): Promise<SnapshotPointer> {
  const locale = req.locale ?? pub.event.defaultLocale;
  const event: SnapshotEvent = { ...pub.event };
  const { minSupportedBuild: _m, recommendedBuild: _r, ...levers } = DARK_CONTROLS;
  const key = snapshotKey({
    surface: "app",
    locale,
    caps: req.caps,
    proto: req.proto,
    versionHash: "dark",
    event,
    ...BUILDS,
    release: req.release ?? "",
    controls: levers,
  });
  const apiUrl = appApiUrl(pub, req);
  const pointer = (name: string): SnapshotPointer => ({
    name,
    proto: req.proto,
    ...BUILDS,
    ...(apiUrl ? { apiUrl } : {}),
  });
  return withOrg(db, pub.orgId, async (tx) => {
    const hit = await indexedSnapshot(tx, pub.eventId, key);
    if (hit) return pointer(hit);
    const { name, snapshot } = buildSnapshot(core, {
      event,
      locale,
      caps: req.caps,
      proto: req.proto,
      surface: "app",
      controls: DARK_CONTROLS,
    });
    await storeSnapshot(tx, { ...pub, key, dark: true }, name, snapshot);
    return pointer(name);
  });
}

/**
 * Canonical texts of stored snapshots by name, most recently served last: a name is the hash of
 * its bytes, so a text never changes. Whether a snapshot is still held, and by whom, is asked of
 * the database on every read.
 */
const snapshotTexts = new Map<string, string>();
let snapshotTextsSize = 0;
/** Characters the kept texts may add up to. */
const SNAPSHOT_TEXTS_MAX = 32 * 1024 * 1024;

function keepSnapshotText(name: string, text: string) {
  if (text.length > SNAPSHOT_TEXTS_MAX || snapshotTexts.has(name)) return;
  snapshotTexts.set(name, text);
  snapshotTextsSize += text.length;
  for (const [oldest, kept] of snapshotTexts) {
    if (snapshotTextsSize <= SNAPSHOT_TEXTS_MAX) break;
    snapshotTexts.delete(oldest);
    snapshotTextsSize -= kept.length;
  }
}

/**
 * A stored snapshot by name, as its canonical JSON: the bytes whose sha256 is the name. Null when
 * no organization holds it. A suspended organization's snapshots answer `organization_suspended`
 * (503), except the maintenance snapshot its pointer names.
 */
export async function snapshotByName(db: Db, name: string): Promise<string | null> {
  if (!/^[0-9a-f]{64}$/.test(name)) return null;
  const owners = (
    await db.execute(sql`SELECT l.org_id, o.suspended_at IS NOT NULL AS suspended
      FROM odeon_public_snapshot(${name}) l JOIN organizations o ON o.id = l.org_id`)
  ).rows as { org_id: string; suspended: boolean }[];
  // Two organizations holding the same name hold the same bytes: an active one serves them.
  const owner = owners.find((o) => !o.suspended) ?? owners[0];
  if (!owner) return null;
  // The body is read again for a suspended organization: whether it is served is the row's `dark`.
  const kept = owner.suspended ? undefined : snapshotTexts.get(name);
  if (kept !== undefined) {
    snapshotTexts.delete(name);
    snapshotTexts.set(name, kept);
    return kept;
  }
  const [row] = await withOrg(
    db,
    owner.org_id,
    async (tx) =>
      (await tx.execute(sql`SELECT body, dark FROM layout_snapshots WHERE name = ${name}`))
        .rows as {
        body: unknown;
        dark: boolean;
      }[],
  );
  if (row && owner.suspended && !row.dark) throw suspendedError();
  if (!row) return null;
  const text = canonicalJson(row.body);
  keepSnapshotText(name, text);
  return text;
}
