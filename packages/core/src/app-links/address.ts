/**
 * Where an event's app links live: the hostnames that answer them and the path under
 * which they do.
 *
 * - With a base domain (`ODEON_SITE_BASE_DOMAIN`), every verified hostname of the event answers
 *   `https://{host}/app[/{target}]`: the platform name `{label}.{base}` and every custom name
 *   with `verified_at`. The canonical one, which links are shared on, is the event's primary
 *   custom name while it is not in `error`, else the platform name (`canonicalSiteHost`).
 *   A host per event, not a path on a shared host: Apple and Google verify a claim per hostname,
 *   from a file on that hostname. On a shared host the file would list every organization's app
 *   and grow with each event.
 * - The hosts an app claims leave out a name in `error`: it keeps routing, and its page and
 *   association files keep answering, but on Android 8 to 11 one host that fails verification
 *   stops every host of the app from verifying.
 * - Without one, the links are `{ODEON_BASE_URL}/app/{eventId}[/{target}]` on the API host.
 *
 * A form's own page is shared from the same canonical host (`formLinkUrl`). Without a base domain
 * it is on the site's URL instead of the API host, since the website serves it.
 *
 * A build freezes the hosts, the canonical one first and `APP_LINK_HOSTS_MAX` at most, and the
 * path into its manifest (`linkHosts`, `linkPath`).
 */
import type { Tx } from "@openodeon/db";
import { APP_LINK_HOSTS_MAX, APP_LINK_PATH, appLinkHost, eventApiUrl } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { formsUrlOf, type FormPagesAddress } from "@openodeon/document";
import { canonicalSiteHost } from "../site-domains/domains.ts";

export interface AppLinkOptions {
  /** `ODEON_SITE_BASE_DOMAIN`: null puts every event's links on the API host. */
  baseDomain: string | null;
  /** `ODEON_BASE_URL`: the API's public address. */
  baseUrl: string;
}

export interface AppLinkAddress {
  /** The hosts an app claims, the canonical one first, at most eight; none in `error`. */
  hosts: string[];
  /** The path the links are under on those hosts. */
  path: string;
  /** The link to the app's home, on the canonical host; null when the event has no host. */
  url: string | null;
}

/** The API host's form: `{baseUrl}/app/{eventId}`, its host and its path. */
export function apiLinkAddress(baseUrl: string, eventId: string): AppLinkAddress {
  const u = new URL(baseUrl);
  const path = `${u.pathname.replace(/\/+$/, "")}${APP_LINK_PATH}/${eventId}`;
  const host = u.hostname.toLowerCase();
  return {
    hosts: appLinkHost.safeParse(host).success ? [host] : [],
    path,
    url: `${u.origin}${path}`,
  };
}

/** The hosts and path of an event's links as they are now. */
export async function appLinkAddress(
  tx: Tx,
  o: AppLinkOptions,
  eventId: string,
): Promise<AppLinkAddress> {
  if (!o.baseDomain) return apiLinkAddress(o.baseUrl, eventId);
  const rows = (
    await tx.execute(sql`
      SELECT kind, hostname FROM site_domains
      WHERE event_id = ${eventId} AND verified_at IS NOT NULL AND status <> 'error'
      ORDER BY kind = 'platform' DESC, created_at, hostname`)
  ).rows as { kind: "platform" | "custom"; hostname: string }[];
  const names = rows.map((r) =>
    r.kind === "platform" ? `${r.hostname}.${o.baseDomain}` : r.hostname,
  );
  const canonical = (await canonicalSiteHost(tx, o, eventId)).host;
  const hosts = [...new Set([...(canonical ? [canonical] : []), ...names])]
    .filter((h) => appLinkHost.safeParse(h).success)
    .slice(0, APP_LINK_HOSTS_MAX);
  return {
    hosts,
    path: APP_LINK_PATH,
    url: hosts[0] ? `https://${hosts[0]}${APP_LINK_PATH}` : null,
  };
}

/** How the install addresses the form's own page. */
export interface FormLinkOptions {
  /** `ODEON_SITE_BASE_DOMAIN`: an event's platform hostname is `{label}.{baseDomain}`. */
  baseDomain: string | null;
  /** `ODEON_SITE_URL`: where the website answers for an event without a hostname. */
  siteUrl: string | null;
}

/**
 * Where the website serves the pages of an event's forms, from the event's canonical host
 * (`canonicalSiteHost`): `https://{host}[/{locale}]/form/{key}`. An event without one (an install
 * without a base domain, and no primary custom name) has them under its id on the site's URL,
 * `{siteUrl}/form/{eventId}[/{locale}]/{key}`, where its preview links are too: the API host,
 * where its app links are, is not the site's. Null when the install knows neither. The one place
 * that knows these shapes: the link staff share (`formLinkUrlOf`) and the address an app snapshot
 * gives the apps (`formsUrlOf`) are built from it.
 */
export function formPagesAddress(
  host: string | null,
  o: Pick<FormLinkOptions, "siteUrl">,
  eventId: string,
): FormPagesAddress | null {
  if (host) return { before: `https://${host}`, after: "/form" };
  const site = o.siteUrl?.replace(/\/+$/, "");
  return site ? { before: `${site}/form/${eventId}`, after: "" } : null;
}

/**
 * Where the website serves an event's checkout (`/tickets`), shaped as `formPagesAddress`:
 * `https://{host}[/{locale}]/tickets`, else `{siteUrl}/tickets/{eventId}[/{locale}]`, null when the
 * install knows neither. An app snapshot's `ticketsUrl` is built from it (`formsUrlOf`).
 */
export function ticketPagesAddress(
  host: string | null,
  o: Pick<FormLinkOptions, "siteUrl">,
  eventId: string,
): FormPagesAddress | null {
  if (host) return { before: `https://${host}`, after: "/tickets" };
  const site = o.siteUrl?.replace(/\/+$/, "");
  return site ? { before: `${site}/tickets/${eventId}`, after: "" } : null;
}

/**
 * The address of a form's own page to share, in the event's default locale (`formPagesAddress`):
 * `https://{host}/form/{key}`, else `{siteUrl}/form/{eventId}/{key}`, else null.
 */
export function formLinkUrlOf(
  host: string | null,
  o: Pick<FormLinkOptions, "siteUrl">,
  eventId: string,
  key: string,
): string | null {
  const address = formPagesAddress(host, o, eventId);
  return address ? `${formsUrlOf(address, null)}/${key}` : null;
}

/** `formLinkUrlOf` with the event's canonical host as it is now: what the admin's Share panel shows. */
export async function formLinkUrl(
  tx: Tx,
  o: FormLinkOptions,
  eventId: string,
  key: string,
): Promise<string | null> {
  return formLinkUrlOf((await canonicalSiteHost(tx, o, eventId)).host, o, eventId, key);
}

/** The API address of an event's apps, and whether it is on the event's own domain. */
export interface EventApiAddress {
  url: string;
  onDomain: boolean;
}

/**
 * The API address a build freezes into an event's app and the pointer names: `https://{primary
 * custom name}/_/api` while the event has a verified primary custom name not in `error`, else
 * the install's address. The platform name is the install's, so it does not count.
 */
export async function eventApiAddress(
  tx: Tx,
  o: AppLinkOptions,
  eventId: string,
): Promise<EventApiAddress> {
  const canonical = await canonicalSiteHost(tx, o, eventId);
  const primary = canonical.primary ? canonical.host : null;
  return { url: eventApiUrl(primary, o.baseUrl), onDomain: primary !== null };
}

/**
 * Google Play's address of an app. With a target it carries it in `referrer`, which the app reads
 * once with the install referrer library after an install from Play: `odeon_link=<target>`, the
 * target percent-encoded, the whole value percent-encoded again as a query parameter. Never a
 * target that carries a buyer's link (`isSecretAppLinkTarget`).
 */
export function playStoreUrl(applicationId: string, target: string): string {
  const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(applicationId)}`;
  if (!target) return url;
  return `${url}&referrer=${encodeURIComponent(`odeon_link=${encodeURIComponent(target)}`)}`;
}

/**
 * The Android link that opens the app through its scheme, pinned to its package so no other app
 * that registers the scheme receives it, with the address Chrome goes to when the app is not
 * there. Left out, Chrome would send a phone without the app to a Play listing that may not exist.
 */
export function intentUrl(
  o: { scheme: string; applicationId: string; target: string },
  fallback: string,
): string {
  return (
    `intent://${o.target}#Intent;scheme=${o.scheme};package=${o.applicationId};` +
    `S.browser_fallback_url=${encodeURIComponent(fallback)};end`
  );
}
