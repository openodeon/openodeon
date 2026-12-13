/**
 * The order page: its payload (`read`), the buyer's changes to answers and holders (`update`),
 * and a session's calendar file. Each is one transaction; `update` locks the order's row before
 * it writes the order and its tickets.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import { orderUpdateSchema, uuid, type FormField, type OrderView } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../../errors.ts";
import { validateSubmission } from "../../forms/validate.ts";
import { trimInstant } from "../../time.ts";
import { findOrder, orderLines, type OrderRow } from "../lifecycle.ts";
import { accessToken } from "../tokens.ts";
import { notFound, orderByToken, parse, tokenOwner } from "./access.ts";
import { orderPages, saveToApp } from "./links.ts";
import { orderView, pickText, sessionsOf } from "./views.ts";

/** What the order page needs of the service. */
export interface OrderPageDeps {
  db: Db;
  /** How the install addresses the website. */
  site: { baseDomain: string | null; siteUrl: string | null };
}

/** The ICS file of one session of an order. */
function icsOf(o: {
  uid: string;
  summary: string;
  startsAt: string | null;
  endsAt: string | null;
  url: string | null;
}): string {
  const stamp = (iso: string) =>
    new Date(iso)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const text = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//openodeon//tickets//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${o.uid}`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    ...(o.startsAt ? [`DTSTART:${stamp(o.startsAt)}`] : []),
    ...(o.endsAt ? [`DTEND:${stamp(o.endsAt)}`] : []),
    `SUMMARY:${text(o.summary)}`,
    ...(o.url ? [`URL:${o.url}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ];
  return lines.join("\r\n");
}

/** An order's page with its "Save to app" button, for the order's `token`. */
async function orderPage(
  tx: Tx,
  site: OrderPageDeps["site"],
  order: OrderRow,
  token: string,
  locale?: string,
): Promise<OrderView> {
  const view = await orderView(tx, order, locale);
  const pages = await orderPages(tx, site, order.event_id, order.locale);
  const app = await saveToApp(tx, order.event_id, "order", token, pages?.order(token) ?? null);
  const [held] = (
    await tx.execute(sql`SELECT 1 FROM device_orders d JOIN orders o ON o.id = d.order_id
      WHERE d.order_id = ${order.id} AND d.claimed_token_version = o.token_version LIMIT 1`)
  ).rows;
  return { ...view, ...(app ? { saveToApp: app } : {}), ...(held ? { savedInApp: true } : {}) };
}

export async function read(
  deps: OrderPageDeps,
  eventId: string,
  token: string,
  locale?: string,
): Promise<OrderView> {
  const who = await tokenOwner(deps.db, eventId, token, ["order"]);
  return withOrg(deps.db, who.orgId, async (tx) =>
    orderPage(tx, deps.site, await orderByToken(tx, who.id, who.mac, false), token, locale),
  );
}

export async function update(
  deps: OrderPageDeps,
  eventId: string,
  token: string,
  input: unknown,
): Promise<OrderView> {
  const who = await tokenOwner(deps.db, eventId, token, ["order"]);
  const body = parse(orderUpdateSchema, input);
  return withOrg(deps.db, who.orgId, async (tx) => {
    const order = await orderByToken(tx, who.id, who.mac, true);
    if (order.state === "expired" || order.state === "cancelled") {
      throw new ServiceError("order_not_editable", 409);
    }
    if (body.answers !== undefined) {
      const [settings] = (
        await tx.execute(sql`SELECT questions FROM ticket_settings
          WHERE edition_id = ${order.edition_id} AND deleted_at IS NULL`)
      ).rows as { questions: FormField[] | null }[];
      const checked = validateSubmission(
        settings?.questions ?? [],
        body.answers as Record<string, unknown>,
      );
      if (!checked.ok) throw new ServiceError("invalid_details", 422, { fields: checked.errors });
      await tx.execute(sql`UPDATE orders SET answers = ${JSON.stringify(checked.data)}::jsonb,
          updated_at = now() WHERE id = ${order.id}`);
    }
    for (const h of body.holders ?? []) {
      const name = h.name?.replace(/\s+/g, " ").trim() || null;
      const r = await tx.execute(sql`UPDATE tickets SET holder_name = ${name}, updated_at = now()
        WHERE id = ${h.ticketId} AND order_id = ${order.id} AND state <> 'cancelled'`);
      if (!r.rowCount) throw new ServiceError("invalid_body", 400, { field: "holders" });
    }
    return orderPage(tx, deps.site, (await findOrder(tx, order.id))!, token);
  });
}

export async function calendar(
  deps: OrderPageDeps,
  eventId: string,
  token: string,
  sessionId: string,
): Promise<{ name: string; ics: string }> {
  const who = await tokenOwner(deps.db, eventId, token, ["order"]);
  if (!uuid.safeParse(sessionId).success) throw notFound();
  return withOrg(deps.db, who.orgId, async (tx) => {
    const order = await orderByToken(tx, who.id, who.mac, false);
    const lines = await orderLines(tx, order.id);
    if (!lines.some((l) => l.session_id === sessionId.toLowerCase())) throw notFound();
    const s = (await sessionsOf(tx, [sessionId.toLowerCase()])).get(sessionId.toLowerCase());
    if (!s) throw notFound();
    const [e] = (
      await tx.execute(sql`SELECT name, default_locale FROM events WHERE id = ${order.event_id}`)
    ).rows as { name: Record<string, string>; default_locale: string }[];
    const loc = order.locale ?? e!.default_locale;
    const summary =
      pickText(s.label, loc, e!.default_locale) || pickText(e!.name, loc, e!.default_locale);
    const pages = await orderPages(tx, deps.site, order.event_id, order.locale);
    const orderToken = accessToken("order", {
      id: order.id,
      accessSecret: order.access_secret,
      tokenVersion: order.token_version,
    });
    return {
      name: `session-${s.id.slice(0, 8)}.ics`,
      ics: icsOf({
        uid: `${order.id}-${s.id}@openodeon`,
        summary,
        startsAt: s.starts_at ? trimInstant(s.starts_at) : null,
        endsAt: s.ends_at ? trimInstant(s.ends_at) : null,
        url: pages ? pages.order(orderToken) : null,
      }),
    };
  });
}
