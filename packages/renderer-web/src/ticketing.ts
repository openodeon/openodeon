/**
 * The website's side of native ticket sales, shared by the pages and blocks that lead to the
 * checkout: where it is, which sessions sell there, and money as a buyer reads it.
 *
 * - The checkout is `/tickets` under the page's locale prefix, on the live site's hostnames.
 * - A session sells natively when its feed item says so (`sellsNatively`): until its sale ends
 *   (`saleUntil`) its ticket button leads to `/tickets?session={id}`, which puts it in the buyer's
 *   basket, and its `tickets` link is never used.
 * - The checkout's catalog (`ctx.tickets`, of the edition shown) is read for what no feed says:
 *   whether the edition sells (the link to the basket) and in which currency (the `sale` style).
 * - Amounts are integers in the currency's minor unit (`currencyExponent`), formatted with `Intl`.
 */
import { currencyExponent, type SessionItem } from "@openodeon/schema";
import type { RenderContext } from "./types.ts";
import { localePrefix } from "./url.ts";

/** The query parameter that puts a session in the basket. */
export const CHECKOUT_SESSION_PARAM = "session";

/** The checkout's address in the page's locale. Never under a preview's base: it sells live. */
export function checkoutHref(ctx: Pick<RenderContext, "locale" | "event">): string {
  return `${localePrefix(ctx.locale, ctx.event.defaultLocale)}/tickets`;
}

/** Whether a session's tickets sell at the checkout now: it sells natively, its sale not ended. */
export function sellsAtCheckout(
  ctx: Pick<RenderContext, "now" | "changesAt">,
  s: Pick<SessionItem, "sellsNatively" | "saleUntil">,
): boolean {
  if (!s.sellsNatively) return false;
  if (!s.saleUntil) return true;
  const until = Date.parse(s.saleUntil);
  if (!(until > ctx.now.getTime())) return false;
  ctx.changesAt?.(until);
  return true;
}

/** Where a session's ticket button leads when it sells natively. */
export function sessionCheckoutHref(
  ctx: Pick<RenderContext, "locale" | "event">,
  sessionId: string,
): string {
  return `${checkoutHref(ctx)}?${CHECKOUT_SESSION_PARAM}=${encodeURIComponent(sessionId)}`;
}

/** An amount in minor units as the page's locale writes it in `currency`: `€12.50`, `¥1,200`. */
export function moneyText(locale: string, amount: number, currency: string): string {
  const e = currencyExponent(currency);
  const value = amount / 10 ** e;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: Number.isInteger(value) ? 0 : e,
      maximumFractionDigits: e,
    }).format(value);
  } catch {
    return `${value.toFixed(e)} ${currency}`;
  }
}
