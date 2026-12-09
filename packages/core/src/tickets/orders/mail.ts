import type { Tx } from "@openodeon/db";
import type { OrderView } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { attributionShown, NO_LICENSE, type LicenseGate } from "../../license/index.ts";
import { findOrder } from "../lifecycle.ts";
import { accessToken } from "../tokens.ts";
import { orderPages } from "./links.ts";
import { orderView, pickText } from "./views.ts";

/** What the mails of an order say: read by the mail jobs. */
export interface OrderMail {
  orderId: string;
  eventId: string;
  eventName: string;
  code: string;
  email: string | null;
  name: string | null;
  locale: string;
  /** The edition's time zone, in which a mail writes dates. */
  timeZone: string;
  test: boolean;
  orderUrl: string | null;
  /** Whether the mail carries the "Built with openodeon" attribution (`attributionShown`). */
  attribution: boolean;
  view: OrderView;
  tickets: {
    id: string;
    name: string;
    holderName?: string;
    secret?: string;
    shareUrl: string | null;
  }[];
}

/** An order as its mails read it: its page's payload, its links. Null for no such order. */
export async function orderMail(
  tx: Tx,
  site: { baseDomain: string | null; siteUrl: string | null; license?: LicenseGate },
  orderId: string,
): Promise<OrderMail | null> {
  const order = await findOrder(tx, orderId);
  if (!order) return null;
  const view = await orderView(tx, order);
  const [e] = (
    await tx.execute(sql`SELECT e.org_id, e.name, e.default_locale, d.time_zone FROM events e
      JOIN editions d ON d.id = ${order.edition_id} WHERE e.id = ${order.event_id}`)
  ).rows as {
    org_id: string;
    name: Record<string, string>;
    default_locale: string;
    time_zone: string;
  }[];
  const locale = order.locale ?? e!.default_locale;
  const pages = await orderPages(tx, site, order.event_id, order.locale);
  const token = accessToken("order", {
    id: order.id,
    accessSecret: order.access_secret,
    tokenVersion: order.token_version,
  });
  return {
    orderId: order.id,
    eventId: order.event_id,
    eventName: pickText(e!.name, locale, e!.default_locale),
    code: order.code,
    email: order.email,
    name: order.name,
    locale,
    timeZone: e!.time_zone,
    test: order.test,
    orderUrl: pages ? pages.order(token) : null,
    attribution: await attributionShown(tx, e!.org_id, site.license ?? NO_LICENSE),
    view,
    tickets: view.tickets.map((t) => ({
      id: t.id,
      name: t.name,
      ...(t.holderName ? { holderName: t.holderName } : {}),
      ...(t.secret ? { secret: t.secret } : {}),
      shareUrl: pages && t.shareToken ? pages.ticket(t.shareToken) : null,
    })),
  };
}
