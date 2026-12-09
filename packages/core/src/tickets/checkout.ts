/**
 * `GET /v1/events/{id}/checkout`: what the checkout page needs of an edition's catalog that no feed
 * serves. Public: the event's id is the address, and nothing in it is private.
 *
 * - The ticket settings the buyer sees: `currency`, `terms` (markdown), `orderButtonLabel` and the
 *   `questions` asked once per order, flattened to the locale as feeds are.
 * - `sessions`: the price of each public type sold for each session that sells natively and has
 *   not ended, as `sessionSales` derives it (the override's, else the price list's).
 *
 * The edition's ticket types themselves, and the prices of its `edition` and `days` types, are in
 * the `ticket-types` feed; the states of the moment are at `GET /v1/events/{id}/availability`. No
 * hidden type, no type that needs a code and no count is ever listed. `open` is false, and nothing
 * is listed, while the event lacks the `tickets` product or the edition's sales are closed.
 *
 * With the edition's test key (`testKey`, staff's: `test-key.ts`) it is the test checkout's
 * catalog: `test` is true and it is open whether or not sales are, so staff try the checkout
 * before sales open. A key that is not the edition's is 403 `test_key_invalid`; an edition whose
 * settings name no test account, 409 `test_mode_unavailable`.
 */
import { withOrg, type Db } from "@openodeon/db";
import {
  flattenSchema,
  formFieldSchema,
  sessionSales,
  TicketSettings,
  translatablePaths,
  uuid,
  type SessionTicketOverride,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CoreBinding } from "../binding.ts";
import { ServiceError } from "../errors.ts";
import { picker, pickValue } from "../feed-items.ts";
import { publicLookup } from "../organizations/suspension.ts";
import { editionTypes, priceListRows, sessionTimes } from "./derive.ts";
import { testKeyMatches } from "./test-key.ts";

export const ticketCheckoutSchema = z
  .object({
    eventId: z.string(),
    editionId: z.string().nullable().describe("The edition it is of; null for none."),
    test: z
      .boolean()
      .optional()
      .describe("Answered for the edition's test key: open whether or not sales are."),
    open: z
      .boolean()
      .describe(
        "Whether the edition sells: its event has the `tickets` product and its sales are open.",
      ),
    locale: z.string().describe("The locale the texts are in."),
    currency: z
      .string()
      .optional()
      .describe("The edition's currency (ISO 4217); absent when closed."),
    terms: z.string().optional().describe("The terms of sale, markdown."),
    orderButtonLabel: z.string().optional(),
    questions: z
      .array(flattenSchema(formFieldSchema))
      .describe("Asked once per order, with a form's field types, conditions and rules."),
    sessions: z
      .record(z.string(), z.array(z.object({ ticketTypeId: z.string(), price: z.int() })))
      .describe(
        "By session id: the price in minor units, tax included, of each public type sold for each session that sells natively and has not ended.",
      ),
  })
  .meta({ id: "TicketCheckout" });
export type TicketCheckout = z.infer<typeof ticketCheckoutSchema>;

/** The translatable values inside the questions, as `flattenPaths` takes them over a list. */
const QUESTION_PATHS = translatablePaths(TicketSettings.schema)
  .filter((p) => p.startsWith("questions."))
  .map((p) => `*.${p}`);

/**
 * The checkout catalog of `eventId`'s edition `editionId` (else its current one) in `locale` (else
 * its default). 404 `event_not_found`, `edition_not_found`; 503 `organization_suspended`.
 */
export async function ticketCheckout(
  db: Db,
  core: CoreBinding,
  eventId: string,
  opts: {
    editionId?: string;
    locale?: string;
    now?: number;
    /** The edition's test key, and the auth secret it is derived from. */
    test?: { key: string; secret: string };
  } = {},
): Promise<TicketCheckout> {
  const now = opts.now ?? Date.now();
  if (!uuid.safeParse(eventId).success) throw new ServiceError("event_not_found", 404);
  if (opts.editionId !== undefined && !uuid.safeParse(opts.editionId).success) {
    throw new ServiceError("edition_not_found", 404);
  }
  const [owner] = await publicLookup<{ org_id: string; event_id: string }>(
    db,
    sql`odeon_public_event_by_id(${eventId})`,
  );
  if (!owner) throw new ServiceError("event_not_found", 404);
  return withOrg(db, owner.org_id, async (tx) => {
    const [event] = (
      await tx.execute(
        sql`SELECT default_locale, enabled_locales FROM events WHERE id = ${eventId}`,
      )
    ).rows as { default_locale: string; enabled_locales: string[] }[];
    const feedEvent = {
      defaultLocale: event!.default_locale,
      enabledLocales: event!.enabled_locales,
    };
    const locale =
      opts.locale && feedEvent.enabledLocales.includes(opts.locale)
        ? opts.locale
        : feedEvent.defaultLocale;
    const [found] = (
      await tx.execute(
        opts.editionId === undefined
          ? sql`SELECT odeon_current_edition(${eventId}) AS id,
              (odeon_event_products(${eventId}) ->> 'tickets')::boolean AS tickets`
          : sql`SELECT id, (odeon_event_products(${eventId}) ->> 'tickets')::boolean AS tickets
              FROM editions WHERE id = ${opts.editionId} AND event_id = ${eventId}
                AND deleted_at IS NULL`,
      )
    ).rows as { id: string | null; tickets: boolean }[];
    if (!found) throw new ServiceError("edition_not_found", 404);
    const editionId = found.id;
    const closed: TicketCheckout = {
      eventId: owner.event_id,
      editionId,
      open: false,
      locale,
      questions: [],
      sessions: {},
    };
    if (!editionId || !found.tickets) return closed;
    const [settings] = (
      await tx.execute(sql`SELECT currency, sales_open, terms, order_button_label, questions,
          test_account_id, test_key_version
        FROM ticket_settings WHERE edition_id = ${editionId} AND deleted_at IS NULL`)
    ).rows as {
      currency: string;
      sales_open: boolean | null;
      test_account_id: string | null;
      test_key_version: number;
      terms: Record<string, string> | null;
      order_button_label: Record<string, string> | null;
      questions: Record<string, unknown>[] | null;
    }[];
    if (opts.test) {
      if (!settings?.test_account_id) throw new ServiceError("test_mode_unavailable", 409);
      if (!testKeyMatches(opts.test.secret, editionId, settings.test_key_version, opts.test.key)) {
        throw new ServiceError("test_key_invalid", 403);
      }
    } else if (!settings?.sales_open) return closed;
    const { chain, wider } = picker(core, locale, feedEvent);
    const text = (map: Record<string, string> | null) => {
      const v = map ? pickValue(map, chain) : undefined;
      return typeof v === "string" && v.trim() ? v : undefined;
    };
    const terms = text(settings.terms);
    const orderButtonLabel = text(settings.order_button_label);
    // A label is required: it falls back to the other enabled locales, then to the key (an
    // option's to its value), as the forms feed does.
    type Labelled = { key?: string; value?: string; label?: unknown; options?: Labelled[] };
    const [flat] = JSON.parse(
      core.flattenPaths(
        JSON.stringify([{ questions: settings.questions ?? [] }]),
        QUESTION_PATHS,
        wider,
      ),
    ) as { questions: Labelled[] }[];
    const questions = flat?.questions ?? [];
    for (const f of questions) {
      f.label ??= f.key;
      for (const o of f.options ?? []) o.label ??= o.value;
    }

    const types = (await editionTypes(tx, editionId)).filter(
      (t) => t.status === "published" && !t.hidden && !t.requiresCode,
    );
    const sales = (
      await tx.execute(sql`SELECT st.session_id, st.price_list_id, st.overrides
        FROM session_tickets st JOIN sessions s ON s.id = st.session_id
        WHERE st.edition_id = ${editionId} AND st.deleted_at IS NULL AND s.deleted_at IS NULL
          AND s.status = 'published' AND (s.published_at IS NULL OR s.published_at <= now())
          AND (coalesce(s.ends_at, s.starts_at) IS NULL
            OR coalesce(s.ends_at, s.starts_at) > ${new Date(now).toISOString()}::timestamptz)
        ORDER BY s.starts_at NULLS LAST, s.id`)
    ).rows as {
      session_id: string;
      price_list_id: string | null;
      overrides: SessionTicketOverride[] | null;
    }[];
    const lists = await priceListRows(tx, [
      ...new Set(sales.flatMap((r) => (r.price_list_id ? [r.price_list_id] : []))),
    ]);
    const times = await sessionTimes(
      tx,
      sales.map((r) => r.session_id),
    );
    const sessions: TicketCheckout["sessions"] = {};
    for (const r of sales) {
      // Prices only: what is left is the availability's, so no pool is read.
      const sale = sessionSales({
        session: times.get(r.session_id)!,
        currency: settings.currency,
        ...(r.price_list_id && lists.has(r.price_list_id)
          ? { prices: lists.get(r.price_list_id)! }
          : {}),
        ...(r.overrides ? { overrides: r.overrides } : {}),
        types,
        pools: [],
      });
      const priced = sale.types
        .filter((t) => t.public)
        .map((t) => ({ ticketTypeId: t.ticketTypeId, price: t.price }));
      if (priced.length) sessions[r.session_id] = priced;
    }
    return {
      eventId: owner.event_id,
      editionId,
      ...(opts.test ? { test: true } : {}),
      open: true,
      locale,
      currency: settings.currency,
      ...(terms ? { terms } : {}),
      ...(orderButtonLabel ? { orderButtonLabel } : {}),
      questions: questions as TicketCheckout["questions"],
      sessions,
    };
  });
}
