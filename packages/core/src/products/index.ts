/**
 * The products of an event: its website (`site`), its app (`app`) and native ticket sales
 * (`tickets`), each on or off. A product is the event's override in `event_products`, else the
 * install's default `products.default` in `instance_settings` (the list of products on), else
 * on: what a self-hoster gets. Only the operator changes them (`odeon products`, `PUT
 * /v1/instance/organizations/{id}/events/{eventId}/products`). The platform knows on and off
 * only: plans, prices and payments are the operator's business.
 *
 * A product off freezes it: the calls that make new work on it fail with `403 product_disabled`
 * and `product: "<product>"`, in the services, so API tokens and MCP tools meet the same refusal
 * as the admin. Nothing is deleted, every read works, and what is live stays live and served.
 * Taking something down stays allowed (unpublishing the site, deleting a page or a draft
 * notification, cancelling a scheduled notification or a build), and so do the app's controls
 * (maintenance mode, kill switches), which are emergency levers of a live app. Turning the product
 * on again gives everything back as it was.
 *
 * What each product covers:
 *
 * - `site`: the site document, pages and their blocks, publishing and rolling back the site, and
 *   the `site` string overrides.
 * - `app`: the app document, its screens and blocks, publishing and rolling back the app, the app
 *   identity, store and push credentials, build drafts and starts, drafting, scheduling, sending
 *   and testing push notifications, and the `app` string overrides.
 * - `tickets`: the ticket catalog of the event's editions (ticket types, pools of stock, price
 *   lists, sessions' sales and ticket settings), putting prices on many sessions at once and
 *   copying an edition's catalog. While it is off, an edition's sessions do not sell natively.
 *   The organization's payment accounts belong to no event and so to no product.
 *
 * Forms and their settings belong to none: an event with every product off still builds a
 * form and shares its link.
 */
import { schema, withOrg, type Db, type Tx } from "@openodeon/db";
import { uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { ServiceError } from "../errors.ts";
import type { OperatorActor } from "../organizations/service.ts";
import { listSchema } from "../page.ts";

export const PRODUCTS = ["site", "app", "tickets"] as const;
export type Product = (typeof PRODUCTS)[number];
export type EventProducts = Record<Product, boolean>;

export function productDisabled(product: Product): ServiceError {
  return new ServiceError("product_disabled", 403, { product });
}

/** The event's products as they apply, in `tx` (the organization's withOrg). */
export async function eventProducts(tx: Tx, eventId: string): Promise<EventProducts> {
  const [row] = (await tx.execute(sql`SELECT odeon_event_products(${eventId}::uuid) AS products`))
    .rows as { products: EventProducts }[];
  return row!.products;
}

/**
 * Refuses a write of `product` for the event while the product is off for it. Call it in the
 * write's transaction, once the event is known to exist.
 */
export async function assertProduct(tx: Tx, eventId: string, product: Product): Promise<void> {
  if (!(await eventProducts(tx, eventId))[product]) throw productDisabled(product);
}

// The install's settings

export const instanceProductsSchema = z
  .object({
    default: z
      .array(z.enum(PRODUCTS))
      .describe(
        "The products an event has when the operator set nothing for it (`odeon products default`). All of them when the install sets none.",
      ),
    contactUrl: z
      .string()
      .nullable()
      .describe(
        "Where the admin sends an organizer whose event lacks a product (`odeon products contact-url`); null for none.",
      ),
  })
  .meta({ id: "InstanceProducts" });
export type InstanceProducts = z.infer<typeof instanceProductsSchema>;

/** `products.default` and `products.contact_url`; a value of the wrong type reads as absent. */
export async function readInstanceProducts(db: Db | Tx): Promise<InstanceProducts> {
  const rows = (
    await db.execute(sql`SELECT key, value FROM instance_settings
      WHERE key IN ('products.default', 'products.contact_url')`)
  ).rows as { key: string; value: unknown }[];
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const list = byKey.get("products.default");
  const url = byKey.get("products.contact_url");
  return {
    default: Array.isArray(list) ? PRODUCTS.filter((p) => list.includes(p)) : [...PRODUCTS],
    contactUrl: typeof url === "string" && url !== "" ? url : null,
  };
}

// The operator's view and change of an organization's events

const productStateSchema = z.object({
  enabled: z.boolean(),
  source: z
    .enum(["event", "default"])
    .describe(
      "`event`: the operator set it for this event; `default`: nothing is set, the install's default applies.",
    ),
});

export const organizationEventProductsSchema = z
  .object({
    eventId: z.string(),
    eventSlug: z.string(),
    name: z.string().nullable().describe("The event's name in its default language."),
    products: z.object({
      site: productStateSchema,
      app: productStateSchema,
      tickets: productStateSchema,
    }),
  })
  .meta({ id: "OrganizationEventProducts" });
export type OrganizationEventProducts = z.infer<typeof organizationEventProductsSchema>;

export const organizationEventProductsPageSchema = listSchema(
  organizationEventProductsSchema,
  "OrganizationEventProductsPage",
);

/** A change of an event's overrides: a product set to null follows the install's default again. */
export const eventProductsInputSchema = z
  .object({
    site: z.boolean().nullable().optional(),
    app: z.boolean().nullable().optional(),
    tickets: z.boolean().nullable().optional(),
  })
  .strict()
  .meta({ id: "EventProductsInput" });
export type EventProductsInput = z.infer<typeof eventProductsInputSchema>;

interface EventRow {
  event_id: string;
  slug: string;
  name: string | null;
  overrides: Partial<Record<string, boolean>> | null;
}

async function eventRows(tx: Tx, eventId: string | null): Promise<EventRow[]> {
  return (
    await tx.execute(sql`
      SELECT e.id::text AS event_id, e.slug,
        coalesce(e.name ->> e.default_locale,
          (SELECT v FROM jsonb_each_text(e.name) x(k, v) ORDER BY k LIMIT 1)) AS name,
        (SELECT jsonb_object_agg(p.product, p.enabled) FROM event_products p
          WHERE p.event_id = e.id) AS overrides
      FROM events e
      WHERE e.deleted_at IS NULL ${eventId === null ? sql`` : sql`AND e.id = ${eventId}`}
      ORDER BY e.slug, e.id`)
  ).rows as unknown as EventRow[];
}

function itemOf(r: EventRow, defaults: readonly Product[]): OrganizationEventProducts {
  const state = (p: Product) => {
    const own = r.overrides?.[p];
    return typeof own === "boolean"
      ? { enabled: own, source: "event" as const }
      : { enabled: defaults.includes(p), source: "default" as const };
  };
  return {
    eventId: r.event_id,
    eventSlug: r.slug,
    name: r.name || null,
    products: { site: state("site"), app: state("app"), tickets: state("tickets") },
  };
}

async function requireOrganization(tx: Tx, orgId: string): Promise<void> {
  const [found] = (await tx.execute(sql`SELECT 1 FROM organizations WHERE id = ${orgId}`)).rows;
  if (!found) throw new ServiceError("organization_not_found", 404);
}

/** Every live event of the organization, by slug, with each product and where it comes from. */
export async function organizationEventProducts(
  db: Db,
  orgId: string,
): Promise<OrganizationEventProducts[]> {
  return withOrg(db, orgId, async (tx) => {
    await requireOrganization(tx, orgId);
    const defaults = (await readInstanceProducts(tx)).default;
    return (await eventRows(tx, null)).map((r) => itemOf(r, defaults));
  });
}

/**
 * The operator's change of an event's products (`PUT .../events/{eventId}/products`): each
 * product given is set, or its override removed when null, with one `operator.products_set` entry
 * in the organization's log. Products not given stay. Answers the event as it now is.
 */
export async function setEventProducts(
  db: Db,
  actor: OperatorActor,
  orgId: string,
  eventId: string,
  input: unknown,
): Promise<OrganizationEventProducts> {
  const parsed = eventProductsInputSchema.safeParse(input ?? {});
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  return withOrg(db, orgId, async (tx) => {
    await requireOrganization(tx, orgId);
    const valid = uuid.safeParse(eventId).success;
    const [event] = valid ? await eventRows(tx, eventId) : [];
    if (!event) throw new ServiceError("event_not_found", 404);
    const changes: Partial<Record<Product, boolean | null>> = {};
    for (const product of PRODUCTS) {
      const value = parsed.data[product];
      if (value === undefined) continue;
      changes[product] = value;
      await tx.execute(
        value === null
          ? sql`DELETE FROM event_products WHERE event_id = ${eventId} AND product = ${product}`
          : sql`INSERT INTO event_products (org_id, event_id, product, enabled)
              VALUES (${orgId}, ${eventId}, ${product}, ${value})
              ON CONFLICT (org_id, event_id, product)
              DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
      );
    }
    // Whether an edition's sessions sell natively follows the product: their items change.
    if (changes.tickets !== undefined) {
      await tx.execute(sql`UPDATE sessions s SET seq = s.seq FROM session_tickets st
        WHERE st.session_id = s.id AND st.deleted_at IS NULL AND s.event_id = ${eventId}`);
    }
    if (Object.keys(changes).length > 0) {
      await tx.insert(schema.auditLog).values({
        orgId,
        actorUserId: actor.userId,
        source: "operator",
        clientName: actor.clientName,
        action: "operator.products_set",
        entityType: "event",
        entityId: eventId,
        summary: { products: changes, ...actor.summary },
        requestId: actor.requestId ?? null,
      });
    }
    const defaults = (await readInstanceProducts(tx)).default;
    return itemOf((await eventRows(tx, eventId))[0]!, defaults);
  });
}
