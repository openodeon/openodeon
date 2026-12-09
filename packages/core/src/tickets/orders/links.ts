/** Where an order's pages are, and how they open in the event's app. */
import type { Tx } from "@openodeon/db";
import type { SaveToApp } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { intentUrl, playStoreUrl } from "../../app-links/address.ts";
import { readIdentityRow } from "../../builds/apps.ts";
import { canonicalSiteHost } from "../../site-domains/domains.ts";

/**
 * The "Save to app" button of an order or ticket page (G3), for the link `{kind}/{token}`: the
 * app's URL scheme on iOS, and on Android an intent pinned to the app's package that falls back to
 * the app's Play listing (without a referrer: the token never goes to a store) or, unlisted, to
 * `page`. Null when the event's app names no URL scheme, or neither a bundle id nor an application
 * id.
 */
export async function saveToApp(
  tx: Tx,
  eventId: string,
  kind: "order" | "ticket",
  token: string,
  page: string | null,
): Promise<SaveToApp | null> {
  const app = await readIdentityRow(tx, eventId);
  if (!app?.url_scheme || (!app.ios_bundle_id && !app.android_application_id)) return null;
  const target = `${kind}/${token}`;
  const fallback = app.android_store_listed
    ? app.android_application_id && playStoreUrl(app.android_application_id, "")
    : page;
  return {
    ...(app.ios_bundle_id ? { ios: `${app.url_scheme}://${target}` } : {}),
    ...(app.android_application_id && fallback
      ? {
          android: intentUrl(
            { scheme: app.url_scheme, applicationId: app.android_application_id, target },
            fallback,
          ),
        }
      : {}),
  };
}

/**
 * The addresses of an event's order and checkout pages (G1), on its canonical host, in `locale`
 * as the website names it: `/{locale}/order/{token}` (`/order/{eventId}/{locale}/{token}` without
 * a hostname), no prefix for the event's default locale or one it no longer has.
 */
export async function orderPages(
  tx: Tx,
  site: { baseDomain: string | null; siteUrl: string | null },
  eventId: string,
  locale?: string | null,
): Promise<{
  order: (token: string) => string;
  ticket: (token: string) => string;
  checkout: string;
} | null> {
  let prefix = "";
  if (locale) {
    const [e] = (
      await tx.execute(
        sql`SELECT default_locale, enabled_locales FROM events WHERE id = ${eventId}`,
      )
    ).rows as { default_locale: string; enabled_locales: string[] }[];
    if (e && locale !== e.default_locale && e.enabled_locales.includes(locale)) {
      prefix = `/${locale}`;
    }
  }
  const { host } = await canonicalSiteHost(tx, site, eventId);
  if (host) {
    const base = `https://${host}${prefix}`;
    return {
      order: (t) => `${base}/order/${t}`,
      ticket: (t) => `${base}/ticket/${t}`,
      checkout: `${base}/tickets`,
    };
  }
  const siteUrl = site.siteUrl?.replace(/\/+$/, "");
  if (!siteUrl) return null;
  return {
    order: (t) => `${siteUrl}/order/${eventId}${prefix}/${t}`,
    ticket: (t) => `${siteUrl}/ticket/${eventId}${prefix}/${t}`,
    checkout: `${siteUrl}/tickets/${eventId}${prefix}`,
  };
}
