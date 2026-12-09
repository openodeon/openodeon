/**
 * Security headers of every response. Public pages may not be
 * framed at all. A preview may be framed by the admin's origins only, so it names them in the
 * policy, drops `X-Frame-Options` (which cannot express a list) and sends no referrer, because
 * its token is in the URL.
 *
 * The checkout (`/tickets`) also allows `form-action` to Stripe's checkout, where it sends the
 * buyer to pay, and an order's or a ticket's page sends no referrer, its token being in its
 * address.
 *
 * A site with trackers adds the hosts of those trackers to `script-src` and
 * `connect-src` of its own pages, and nothing else. A site with a tag manager cannot name what
 * its container will run: its pages allow inline script and any https host for both. A nonce
 * would keep the policy tight, but a page is cached and served to every visitor, so it cannot
 * carry one per response.
 */
import type { TrackerPolicy } from "@openodeon/schema";
import type { Context, MiddlewareHandler } from "hono";

export const PREVIEW_PREFIX = "/_/preview/";

const sources = (own: readonly string[], open: boolean, inline = false) =>
  open ? `'self'${inline ? " 'unsafe-inline'" : ""} https:` : ["'self'", ...own].join(" ");

/** Where the checkout sends a buyer to pay: Stripe's hosted page. */
export const CHECKOUT_FORM_ACTION = "https://checkout.stripe.com";

/**
 * Which of the ticketing pages a path is, if any: the checkout (`/tickets`, `/{locale}/tickets`,
 * `/tickets/{eventId}...`), or an order's or a ticket's page (`/order/...`, `/{locale}/order/...`),
 * whose address holds its token.
 */
export function ticketingPage(pathname: string): "checkout" | "private" | null {
  if (/^\/(?:[^/]+\/)?(?:order|ticket)\/[^/]/.test(pathname)) return "private";
  if (/^\/(?:[^/]+\/)?tickets(?:\/|$)/.test(pathname)) return "checkout";
  return null;
}

const policy = (frameAncestors: string, trackers?: TrackerPolicy, formAction = "'self'") =>
  [
    "default-src 'self'",
    `script-src ${sources(trackers?.script ?? [], trackers?.open ?? false, true)}`,
    // Inline styles are allowed because blocks set per-instance values inline.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self'",
    `connect-src ${sources(trackers?.connect ?? [], trackers?.open ?? false)}`,
    "media-src 'self' https:",
    "frame-src https:",
    // The map's renderer runs its worker from a same-origin file.
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action ${formAction}`,
    `frame-ancestors ${frameAncestors}`,
  ].join("; ");

/**
 * The origins of `ODEON_SITE_ADMIN_ORIGINS` as the policy names them: scheme, host and port, no
 * path. Throws on an entry that is not an http(s) origin.
 */
export function adminOrigins(entries: readonly string[]): string[] {
  return entries.map((entry) => {
    let url: URL | undefined;
    try {
      url = new URL(entry.trim());
    } catch {
      // Refused below.
    }
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
      throw new Error(`not an origin: ${entry}`);
    }
    return url.origin;
  });
}

/**
 * The security headers of a response to a request for `pathname`. `trackers` is what the page's
 * site adds to the policy. A preview loads no tracker, so it never takes any.
 */
export function securityHeadersFor(
  pathname: string,
  origins: readonly string[] = [],
  trackers?: TrackerPolicy,
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    // No `includeSubDomains`: on an organizer's apex it would force HTTPS on subdomains this
    // install does not serve.
    "Strict-Transport-Security": "max-age=31536000",
  };
  if (pathname.startsWith(PREVIEW_PREFIX)) {
    headers["Content-Security-Policy"] = policy(origins.length ? origins.join(" ") : "'none'");
    headers["Referrer-Policy"] = "no-referrer";
  } else {
    const page = ticketingPage(pathname);
    headers["Content-Security-Policy"] = policy(
      "'none'",
      trackers,
      // The checkout's redirects lead to Stripe's page, which the default would block.
      page === "checkout" ? `'self' ${CHECKOUT_FORM_ACTION}` : "'self'",
    );
    headers["X-Frame-Options"] = "DENY";
    // An order's or a ticket's address is its key: no page it links to learns it.
    headers["Referrer-Policy"] =
      page === "private" ? "no-referrer" : "strict-origin-when-cross-origin";
  }
  return headers;
}

const TRACKER_POLICY = "odeon.trackerPolicy";

/** Says what the trackers of the page being answered add to the policy of this response. */
export function allowTrackers(c: Context, trackers: TrackerPolicy | undefined): void {
  if (trackers && (trackers.open || trackers.script.length || trackers.connect.length)) {
    c.set(TRACKER_POLICY, trackers);
  }
}

/** Applies `securityHeadersFor` to every response, whatever answered it. */
export function securityHeaders(origins: readonly string[]): MiddlewareHandler {
  return async (c, next) => {
    await next();
    const headers = securityHeadersFor(
      c.req.path,
      origins,
      c.get(TRACKER_POLICY) as TrackerPolicy | undefined,
    );
    let res = c.res;
    try {
      for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
    } catch {
      // A response whose headers cannot be changed, as one passed through from `fetch`.
      res = new Response(res.body, res);
      for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
      c.res = res;
    }
  };
}
