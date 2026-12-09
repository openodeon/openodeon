/**
 * The hostnames of an event's site: the platform label every event has, the custom
 * names an organizer connects, their verification from DNS, the limits, and the public lookups
 * the site and the TLS `ask` endpoint read.
 *
 * Reads and writes need `settings:manage` and writes are audited as `site_domain.*`. Checks run
 * when the organizer asks (`verify`) and from a job (`checkSiteDomain`), which the host schedules
 * through `schedule`.
 */
import { schema, withOrg, type Db, type Tx } from "@openodeon/db";
import { uuid } from "@openodeon/schema";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { CallerContext } from "../access/context.ts";
import { pgConstraint, pgErrorCode, ServiceError } from "../errors.ts";
import { runRead, runWrite } from "../write/path.ts";
import {
  countedDomains,
  dnsInstructions,
  dnsName,
  domainPair,
  isApexHostname,
  isHostLabel,
  normalizeHostname,
  type DnsInstructions,
} from "./hostname.ts";
import type { Keyring } from "../keyring.ts";
import { attributionShown, NO_LICENSE, type LicenseGate } from "../license/index.ts";
import {
  checkDns,
  verificationToken,
  verificationTokens,
  type DnsFailure,
  type DnsResolver,
} from "./verify.ts";
import { requireActive } from "../organizations/suspension.ts";
import { effectiveLimit, limitReached } from "../limits/index.ts";

type Row = typeof schema.siteDomains.$inferSelect;
const domains = schema.siteDomains;

/** Names an event holds at most, whatever the organization's limit. */
export const EVENT_DOMAINS_MAX = 20;
/** Failed daily checks in a row after which a verified name turns `error`. */
export const FAILED_DAYS_MAX = 7;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A pending name is checked every minute for this long, */
const FAST_FOR = 10 * MINUTE;
/** then every ten minutes until this age, after which it stops with `dns_timeout`. */
const PENDING_FOR = 72 * HOUR;
const DAY = 24 * HOUR;

export interface SiteDomainOptions {
  /** `ODEON_SITE_BASE_DOMAIN`: events answer at `{label}.{baseDomain}`. Null: no platform hostnames. */
  baseDomain: string | null;
  /** The hostname of `ODEON_BASE_URL`. */
  apiHost: string;
  /** `ODEON_SITE_IPV4` and `ODEON_SITE_IPV6`: the install's addresses, when the operator names them. */
  ipv4: readonly string[];
  ipv6: readonly string[];
  /**
   * The secrets keyring (`ODEON_SECRETS_KEY`, `ODEON_SECRETS_KEY_PREVIOUS`): verification tokens
   * are derived from it.
   */
  keys: Keyring;
  /** The install's commercial license (`ODEON_LICENSE`). Absent: none. */
  license?: LicenseGate;
  resolver: DnsResolver;
  /** The clock, for tests. */
  now?(): Date;
}

export interface SiteDomainHooks {
  /**
   * Schedules the next check of a domain at `runAt`, in the write's transaction. `since` is when
   * its pending checks started: the job hands it back to `checkSiteDomain`.
   */
  schedule?(tx: Tx, orgId: string, domainId: string, runAt: Date, since: Date): Promise<void>;
}

export interface SiteDomain {
  id: string;
  eventId: string;
  kind: Row["kind"];
  /** One label for the platform row, the full name for a custom one. */
  hostname: string;
  /** The name the site answers at: `{label}.{base domain}` for the platform row, null without one. */
  host: string | null;
  isPrimary: boolean;
  status: Row["status"];
  statusDetail: Row["statusDetail"];
  verifiedAt: string | null;
  checkedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The DNS records to create for a custom name; null for the platform row. */
  dns: DnsInstructions | null;
}

/** What `GET /v1/site/host` answers. */
export interface SiteHost {
  eventId: string;
  /** The event's primary name, else its platform hostname, else the name asked for. */
  canonicalHost: string;
  /** Whether page requests on the name asked for answer 301 to `canonicalHost`. */
  redirect: boolean;
  /**
   * Whether `canonicalHost` is a name of the organizer's own, the event's primary one. Search
   * engines list a site there only: on a platform hostname no page is for them.
   */
  customDomain: boolean;
  /** The event has an app: its identity names an iOS bundle id or an Android application id. */
  app: boolean;
  /**
   * Whether the event's pages carry the "Built with openodeon" attribution: always, unless the
   * operator white-labeled the organization under the install's license.
   */
  attribution: boolean;
}

export interface SiteDomainService {
  list(
    ctx: CallerContext,
    query: { event: string },
  ): Promise<{ items: SiteDomain[]; nextCursor: null }>;
  /** Adds a name, with its apex or `www` partner. Returns the rows added. */
  add(
    ctx: CallerContext,
    eventId: string,
    input: { hostname: string },
  ): Promise<{ items: SiteDomain[] }>;
  remove(ctx: CallerContext, id: string): Promise<void>;
  /** Checks a custom name's DNS now and restarts its scheduled checks. */
  verify(ctx: CallerContext, id: string): Promise<SiteDomain>;
  setPrimary(ctx: CallerContext, id: string): Promise<SiteDomain>;
  /** Renames the platform label. */
  rename(ctx: CallerContext, id: string, input: { hostname: string }): Promise<SiteDomain>;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const now = (o: SiteDomainOptions) => o.now?.() ?? new Date();
const platformHost = (o: Pick<SiteDomainOptions, "baseDomain">, label: string | undefined) =>
  o.baseDomain && label ? `${label}.${o.baseDomain}` : null;

/** The platform label of an event (every event has one). */
async function platformLabel(tx: Tx, eventId: string): Promise<string | undefined> {
  const [row] = await tx
    .select({ hostname: domains.hostname })
    .from(domains)
    .where(and(eq(domains.eventId, eventId), eq(domains.kind, "platform")));
  return row?.hostname;
}

/** The addresses an A or AAAA record should hold: the configured ones, else the platform host's. */
async function installAddresses(o: SiteDomainOptions, platform: string | null) {
  if (o.ipv4.length || o.ipv6.length || !platform) return { ipv4: o.ipv4, ipv6: o.ipv6 };
  const [ipv4, ipv6] = await Promise.all([o.resolver.a(platform), o.resolver.aaaa(platform)]);
  return { ipv4, ipv6 };
}

function resource(o: SiteDomainOptions, r: Row, dns: DnsInstructions | null): SiteDomain {
  return {
    id: r.id,
    eventId: r.eventId,
    kind: r.kind,
    hostname: r.hostname,
    host: r.kind === "platform" ? platformHost(o, r.hostname) : r.hostname,
    isPrimary: r.isPrimary,
    status: r.status,
    statusDetail: r.statusDetail,
    verifiedAt: iso(r.verifiedAt),
    checkedAt: iso(r.checkedAt),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    dns,
  };
}

/** Rows as resources, each custom one with its DNS instructions. */
async function resources(o: SiteDomainOptions, tx: Tx, rows: Row[]): Promise<SiteDomain[]> {
  const labels = new Map<string, string | undefined>();
  const out: SiteDomain[] = [];
  let addresses: Awaited<ReturnType<typeof installAddresses>> | undefined;
  for (const r of rows) {
    if (r.kind === "platform") {
      out.push(resource(o, r, null));
      continue;
    }
    if (!labels.has(r.eventId)) labels.set(r.eventId, await platformLabel(tx, r.eventId));
    const platform = platformHost(o, labels.get(r.eventId));
    // Only a name that needs address records asks DNS for the platform hostname's.
    const needs = !platform || isApexHostname(r.hostname);
    if (needs) addresses ??= await installAddresses(o, platform);
    out.push(
      resource(
        o,
        r,
        dnsInstructions(r.hostname, {
          platformHost: platform,
          ipv4: needs ? addresses!.ipv4 : [],
          ipv6: needs ? addresses!.ipv6 : [],
          token: verificationToken(o.keys.current, r.orgId, r.eventId, r.hostname),
        }),
      ),
    );
  }
  return out;
}

/** When a domain is checked next, or what ends its checks. Pure. */
export function nextCheck(
  row: Pick<Row, "status" | "verifiedAt">,
  since: Date,
  at: Date,
): Date | "dns_timeout" | null {
  if (row.verifiedAt) return new Date(at.getTime() + DAY);
  if (row.status !== "pending") return null;
  const age = at.getTime() - since.getTime();
  if (age >= PENDING_FOR) return "dns_timeout";
  return new Date(at.getTime() + (age < FAST_FOR ? MINUTE : 10 * MINUTE));
}

type Outcome = DnsFailure | "taken" | null;

/** Runs `fn` in a transaction scoped to the domain's organization (`withOrg`). */
export type InOrg = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

interface Checked {
  row: Row;
  /** The event's platform label. */
  label: string | undefined;
  /** Another event holds the name, in this organization or another. */
  taken: boolean;
}

/** What a check needs from the database, read before DNS is asked. */
async function readForCheck(tx: Tx, row: Row): Promise<Checked> {
  const holders = (
    await tx.execute(sql`SELECT event_id FROM odeon_public_site_host('custom', ${row.hostname})`)
  ).rows as { event_id: string }[];
  return {
    row,
    label: await platformLabel(tx, row.eventId),
    taken: holders.some((h) => h.event_id !== row.eventId),
  };
}

/** What DNS says about a custom name now. Outside any transaction: lookups may take seconds. */
async function outcomeOf(o: SiteDomainOptions, c: Checked): Promise<Outcome> {
  if (c.taken) return "taken";
  return checkDns(o.resolver, {
    hostname: c.row.hostname,
    platformHost: platformHost(o, c.label),
    addresses: [...o.ipv4, ...o.ipv6],
    tokens: verificationTokens(o.keys, c.row.orgId, c.row.eventId, c.row.hostname),
  });
}

/**
 * Records a check's outcome on the row and schedules the next one. `scheduled` says the check
 * came from the job: only those count towards the failed days of a verified name.
 */
async function applyOutcome(
  tx: Tx,
  o: SiteDomainOptions,
  hooks: SiteDomainHooks,
  id: string,
  outcome: Outcome,
  since: Date,
  scheduled: boolean,
): Promise<Row | null> {
  const [row] = await tx.select().from(domains).where(eq(domains.id, id)).for("update");
  if (!row || row.kind !== "custom") return null;
  const at = now(o);
  let set: Partial<Row>;
  if (outcome === null) {
    set = { status: "verified", statusDetail: null, verifiedAt: row.verifiedAt ?? at, failures: 0 };
  } else if (row.verifiedAt && outcome !== "taken") {
    const failures = row.failures + (scheduled ? 1 : 0);
    set = {
      failures,
      statusDetail: outcome,
      status: failures >= FAILED_DAYS_MAX ? "error" : row.status,
    };
  } else {
    set = { status: outcome === "taken" ? "error" : "pending", statusDetail: outcome };
  }
  const write = (on: Tx, values: Partial<Row>) =>
    on
      .update(domains)
      .set({ ...values, checkedAt: at, updatedAt: at })
      .where(eq(domains.id, id))
      .returning();
  let updated: Row;
  try {
    // A savepoint: losing the name to another event's verification must not end the transaction.
    [updated] = (await tx.transaction((sp) => write(sp, set))) as [Row];
  } catch (err) {
    if (pgErrorCode(err) !== "23505" || pgConstraint(err) !== "site_domains_hostname_key") {
      throw err;
    }
    [updated] = (await write(tx, { status: "error", statusDetail: "taken" })) as [Row];
  }
  const next = nextCheck(updated, since, at);
  if (next === "dns_timeout") {
    [updated] = (await write(tx, { status: "error", statusDetail: "dns_timeout" })) as [Row];
  } else if (next) {
    await hooks.schedule?.(tx, updated.orgId, id, next, since);
  }
  return updated;
}

/**
 * One scheduled check of a domain, for the job: reads DNS, records the outcome and schedules the
 * next check. `since` is when the pending checks of this name started. A deleted name does
 * nothing, which ends its checks.
 */
export async function checkSiteDomain(
  inOrg: InOrg,
  o: SiteDomainOptions,
  hooks: SiteDomainHooks,
  id: string,
  since: Date,
): Promise<void> {
  const found = await inOrg(async (tx) => {
    const [row] = await tx.select().from(domains).where(eq(domains.id, id));
    return row?.kind === "custom" ? readForCheck(tx, row) : null;
  });
  if (!found) return;
  const outcome = await outcomeOf(o, found);
  await inOrg((tx) => applyOutcome(tx, o, hooks, id, outcome, since, true));
}

/** A hostname of an organization's websites, as the operator API lists them. */
export interface OrganizationDomain {
  /** The full name for a custom row, the label for the platform row. */
  hostname: string;
  /** The name the site answers at: `{label}.{base domain}` for the platform row, null without one. */
  host: string | null;
  kind: Row["kind"];
  status: Row["status"];
  primary: boolean;
  eventId: string;
  eventSlug: string;
}

/** Every hostname of the organization's events that are not deleted, by event slug. */
export async function organizationDomains(
  db: Db,
  orgId: string,
  o: Pick<SiteDomainOptions, "baseDomain">,
): Promise<OrganizationDomain[]> {
  return withOrg(db, orgId, async (tx) => {
    const [found] = (await tx.execute(sql`SELECT 1 FROM organizations WHERE id = ${orgId}`)).rows;
    if (!found) throw new ServiceError("organization_not_found", 404);
    const rows = (
      await tx.execute(sql`SELECT d.hostname, d.kind, d.status, d.is_primary,
          e.id::text AS event_id, e.slug
        FROM site_domains d JOIN events e ON e.id = d.event_id
        WHERE e.deleted_at IS NULL
        ORDER BY e.slug, d.kind DESC, d.hostname`)
    ).rows as {
      hostname: string;
      kind: Row["kind"];
      status: Row["status"];
      is_primary: boolean;
      event_id: string;
      slug: string;
    }[];
    return rows.map((r) => ({
      hostname: r.hostname,
      host: r.kind === "platform" ? platformHost(o, r.hostname) : r.hostname,
      kind: r.kind,
      status: r.status,
      primary: r.is_primary,
      eventId: r.event_id,
      eventSlug: r.slug,
    }));
  });
}

export function createSiteDomainService(
  db: Db,
  o: SiteDomainOptions,
  hooks: SiteDomainHooks = {},
): SiteDomainService {
  const perm = "settings:manage" as const;

  async function load(tx: Tx, id: string): Promise<Row> {
    if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
    const [row] = await tx.select().from(domains).where(eq(domains.id, id)).for("update");
    if (!row) throw new ServiceError("not_found", 404);
    return row;
  }

  async function liveEvent(tx: Tx, eventId: string): Promise<void> {
    const found =
      uuid.safeParse(eventId).success &&
      (await tx.execute(sql`SELECT 1 FROM events WHERE id = ${eventId} AND deleted_at IS NULL`))
        .rows.length > 0;
    if (!found) throw new ServiceError("event_not_found", 404);
  }

  const one = async (tx: Tx, row: Row) => (await resources(o, tx, [row]))[0]!;

  return {
    list(ctx, query) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          await liveEvent(tx, query.event);
          const rows = await tx
            .select()
            .from(domains)
            .where(eq(domains.eventId, query.event))
            // The platform row first, then custom names as they were added.
            .orderBy(sql`${domains.kind} DESC`, asc(domains.createdAt), asc(domains.hostname));
          return { items: await resources(o, tx, rows), nextCursor: null };
        },
        perm,
      );
    },

    add(ctx, eventId, input) {
      const parsed = normalizeHostname(input.hostname, o);
      if (!parsed.ok) throw new ServiceError("invalid_hostname", 400, { reason: parsed.reason });
      return runWrite(db, ctx, perm, async (w) => {
        const tx = w.tx;
        await liveEvent(tx, eventId);
        // One writer per organization, so two additions cannot both pass the limit.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`site_domains:${ctx.orgId}`}, 0))`,
        );
        const held = await tx
          .select({ eventId: domains.eventId, hostname: domains.hostname })
          .from(domains)
          .where(eq(domains.kind, "custom"));
        const mine = new Set(held.filter((h) => h.eventId === eventId).map((h) => h.hostname));
        if (mine.has(parsed.hostname)) throw new ServiceError("hostname_exists", 409);
        const names = domainPair(parsed.hostname).filter((n) => !mine.has(n));
        if (mine.size + names.length > EVENT_DOMAINS_MAX) {
          throw new ServiceError("limit_reached", 403, { limit: "event_domains" });
        }
        const limit = await effectiveLimit(tx, "custom_domains");
        const after = [...held, ...names.map((hostname) => ({ eventId, hostname }))];
        if (limit !== null && countedDomains(after) > limit) {
          throw limitReached("custom_domains");
        }
        const at = now(o);
        const rows = await tx
          .insert(domains)
          .values(
            names.map((hostname) => ({
              orgId: ctx.orgId,
              eventId,
              kind: "custom" as const,
              hostname,
              status: "pending" as const,
              createdAt: at,
              updatedAt: at,
            })),
          )
          .returning();
        for (const r of rows) {
          w.audit({
            action: "site_domain.create",
            entityType: "site_domain",
            entityId: r.id,
            summary: { eventId, hostname: r.hostname },
          });
          await hooks.schedule?.(tx, ctx.orgId, r.id, at, at);
        }
        return { items: await resources(o, tx, rows) };
      });
    },

    async remove(ctx, id) {
      await runWrite(db, ctx, perm, async (w) => {
        const row = await load(w.tx, id);
        if (row.kind === "platform") throw new ServiceError("platform_domain", 409);
        await w.tx.delete(domains).where(eq(domains.id, id));
        w.audit({
          action: "site_domain.delete",
          entityType: "site_domain",
          entityId: id,
          summary: { eventId: row.eventId, hostname: row.hostname },
        });
      });
    },

    async verify(ctx, id) {
      // Read, ask DNS without a transaction open, then write: both steps check the permission.
      const found = await runRead(
        db,
        ctx,
        async (tx) => {
          const row = await load(tx, id);
          if (row.kind === "platform") throw new ServiceError("platform_domain", 409);
          return readForCheck(tx, row);
        },
        perm,
      );
      const outcome = await outcomeOf(o, found);
      return runWrite(db, ctx, perm, async (w) => {
        const row = await applyOutcome(w.tx, o, hooks, id, outcome, now(o), false);
        if (!row) throw new ServiceError("not_found", 404);
        w.audit({
          action: "site_domain.verify",
          entityType: "site_domain",
          entityId: id,
          summary: { hostname: row.hostname, status: row.status, detail: row.statusDetail },
        });
        return one(w.tx, row);
      });
    },

    setPrimary(ctx, id) {
      return runWrite(db, ctx, perm, async (w) => {
        const row = await load(w.tx, id);
        if (row.kind === "platform") throw new ServiceError("platform_domain", 409);
        if (row.status !== "verified") throw new ServiceError("not_verified", 409);
        const at = now(o);
        await w.tx
          .update(domains)
          .set({ isPrimary: false, updatedAt: at })
          .where(and(eq(domains.eventId, row.eventId), eq(domains.isPrimary, true)));
        const [updated] = await w.tx
          .update(domains)
          .set({ isPrimary: true, updatedAt: at })
          .where(eq(domains.id, id))
          .returning();
        w.audit({
          action: "site_domain.primary",
          entityType: "site_domain",
          entityId: id,
          summary: { eventId: row.eventId, hostname: row.hostname },
        });
        return one(w.tx, updated!);
      });
    },

    rename(ctx, id, input) {
      const label = dnsName(input.hostname);
      if (!isHostLabel(label)) {
        throw new ServiceError("invalid_hostname", 400, { reason: "invalid" });
      }
      if (platformHost(o, label) === o.apiHost) {
        throw new ServiceError("invalid_hostname", 400, { reason: "reserved" });
      }
      return runWrite(db, ctx, perm, async (w) => {
        const row = await load(w.tx, id);
        if (row.kind !== "platform") throw new ServiceError("custom_domain", 409);
        if (row.hostname === label) return one(w.tx, row);
        let updated: Row;
        try {
          [updated] = (await w.tx
            .update(domains)
            .set({ hostname: label, updatedAt: now(o) })
            .where(eq(domains.id, id))
            .returning()) as [Row];
        } catch (err) {
          if (pgErrorCode(err) === "23505") throw new ServiceError("hostname_taken", 409);
          throw err;
        }
        w.audit({
          action: "site_domain.update",
          entityType: "site_domain",
          entityId: id,
          summary: { eventId: row.eventId, from: row.hostname, to: label },
        });
        return one(w.tx, updated);
      });
    },
  };
}

/** A request's `Host` as a name to look up: lowercase, without a port or a trailing dot. */
function hostOf(name: string): string {
  return dnsName(name.replace(/:\d+$/, ""));
}

interface Routed {
  orgId: string;
  eventId: string;
  status: Row["status"];
  kind: Row["kind"];
}

/** The live event a hostname routes to: a platform hostname under the base domain, or a custom name. */
async function routed(
  db: Db,
  o: Pick<SiteDomainOptions, "baseDomain">,
  host: string,
): Promise<Routed | null> {
  if (!host || host.length > 253) return null;
  const base = o.baseDomain;
  const label = base && host.endsWith(`.${base}`) ? host.slice(0, -base.length - 1) : null;
  if (label !== null && !isHostLabel(label)) return null;
  const kind = label === null ? "custom" : "platform";
  const [row] = (
    await db.execute(
      sql`SELECT org_id, event_id, status FROM odeon_public_site_host(${kind}, ${label ?? host})`,
    )
  ).rows as { org_id: string; event_id: string; status: Row["status"] }[];
  return row ? { orgId: row.org_id, eventId: row.event_id, status: row.status, kind } : null;
}

/**
 * The name an event's site is served under: its primary custom name while that name is not in
 * `error`, else its platform hostname when the install has a base domain, else null. A primary
 * name whose checks failed for a week may no longer point here, so it stops being the address
 * everything else redirects to until it verifies again.
 */
export async function canonicalSiteHost(
  tx: Tx,
  o: Pick<SiteDomainOptions, "baseDomain">,
  eventId: string,
): Promise<{ host: string | null; primary: boolean }> {
  const [p] = await tx
    .select({ hostname: domains.hostname })
    .from(domains)
    .where(
      and(eq(domains.eventId, eventId), eq(domains.isPrimary, true), ne(domains.status, "error")),
    );
  if (p) return { host: p.hostname, primary: true };
  return { host: platformHost(o, await platformLabel(tx, eventId)), primary: false };
}

/**
 * The event a hostname serves, for the site (`GET /v1/site/host`): null when the name routes to
 * nothing. Once an event has a primary name, every other name of it redirects there, unless the
 * primary name is in `error`: then every name serves the site again, with the canonical host an
 * event without a primary name has.
 */
export async function siteHost(
  db: Db,
  o: SiteDomainOptions,
  name: string,
): Promise<SiteHost | null> {
  const host = hostOf(name);
  const found = await hostEvent(db, o, host);
  if (!found) return null;
  const { canonical, app, attribution } = await withOrg(db, found.orgId, async (tx) => ({
    canonical: await canonicalSiteHost(tx, o, found.eventId),
    attribution: await attributionShown(tx, found.orgId, o.license ?? NO_LICENSE),
    app:
      (
        await tx.execute(sql`
          SELECT 1 FROM app_identities WHERE event_id = ${found.eventId}
            AND (ios_bundle_id IS NOT NULL OR android_application_id IS NOT NULL)`)
      ).rows.length > 0,
  }));
  return {
    eventId: found.eventId,
    canonicalHost: canonical.host ?? host,
    redirect: canonical.primary && canonical.host !== host,
    customDomain: canonical.primary,
    app,
    attribution,
  };
}

/**
 * The live event a request's `Host` routes to, with its organization: a platform hostname under
 * the base domain or a verified custom name. Null when none; `organization_suspended` (503) for a
 * suspended organization's name, which keeps its certificate (tlsAllowed) but serves nothing.
 */
export async function hostEvent(
  db: Db,
  o: Pick<SiteDomainOptions, "baseDomain">,
  name: string,
): Promise<{ orgId: string; eventId: string } | null> {
  const found = await routed(db, o, hostOf(name));
  if (!found) return null;
  await requireActive(db, found.orgId);
  return { orgId: found.orgId, eventId: found.eventId };
}

/**
 * Whether a certificate may be issued for a name (`GET /internal/tls/ask`): the API host, a
 * platform hostname whose label exists, or a custom name that is `verified`. An `error` name
 * keeps routing but gets no new certificate. Suspension is not checked: a suspended
 * organization's certificates keep renewing, so its names serve again the moment it is resumed.
 */
export async function tlsAllowed(db: Db, o: SiteDomainOptions, name: string): Promise<boolean> {
  const host = hostOf(name);
  if (host === o.apiHost) return true;
  const found = await routed(db, o, host);
  return found !== null && (found.kind === "platform" || found.status === "verified");
}
