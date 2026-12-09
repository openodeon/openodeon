/**
 * `odeon products`: whether events have their website (`site`), their app (`app`) and native
 * ticket sales (`tickets`).
 *
 * - `products default <site,app,tickets|...|none>`: what an event gets when nothing is set for
 *   it, a comma-separated list, `products.default` in `instance_settings` (absent: all of them,
 *   what a self-hoster gets). An install that sells them per event sets `none`.
 * - `products contact-url <url|none>`: `products.contact_url`, where the admin sends an organizer
 *   whose event lacks a product.
 * - `products set --org <slug> <event slug> <site|app|tickets> <on|off|default>`: one event's
 *   override in `event_products`; `default` removes it. The operator API sets the same with `PUT
 *   /v1/instance/organizations/{id}/events/{eventId}/products`.
 * - `products list`: the two settings and every override.
 *
 * Written with owner rights through the postgres container, which the server's role cannot do,
 * with an `operator.products_set` audit entry in the same transaction: in the organization's log
 * for an override, in every organization's for a setting of the install. The server reads them on
 * every request.
 */
import { operatorAuditSettings, OPERATOR_AUDIT_SQL } from "../audit.ts";
import { CliError, UsageError } from "../errors.ts";
import type { Install } from "../install.ts";
import { acrossOrgsSql } from "../owner-rls.ts";
import type { PRODUCTS as CORE_PRODUCTS } from "../../../../packages/core/src/products/index.ts";

/** The products there are: the `product` check of `event_products`. */
export const PRODUCTS = ["site", "app", "tickets"] as const satisfies typeof CORE_PRODUCTS;
export type Product = (typeof PRODUCTS)[number];

export interface Products {
  /** The products an event has when nothing is set for it. */
  default: Product[];
  contactUrl: string | null;
  overrides: { organization: string; event: string; product: Product; enabled: boolean }[];
}

/** A comma-separated list of products (`site,app`, `tickets`) or `none`, in a stable order. */
export function parseProductList(raw: string | undefined): Product[] {
  if (raw === "none") return [];
  const names = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (names.length === 0 || names.some((n) => !(PRODUCTS as readonly string[]).includes(n))) {
    throw new UsageError("products default takes a list of site, app and tickets, or none");
  }
  return PRODUCTS.filter((p) => names.includes(p));
}

/** An http(s) address, or `none` (null). */
export function parseContactUrl(raw: string | undefined): string | null {
  if (raw === "none") return null;
  let url: URL;
  try {
    url = new URL(raw ?? "");
  } catch {
    throw new UsageError("products contact-url takes an http(s) address or none");
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || (raw ?? "").length > 2000) {
    throw new UsageError("products contact-url takes an http(s) address or none");
  }
  return url.toString();
}

export function parseProductSetting(product: string | undefined, value: string | undefined) {
  if (!(PRODUCTS as readonly string[]).includes(product ?? "")) {
    throw new UsageError(
      "products set takes an event slug, site, app or tickets, and on, off or default",
    );
  }
  if (value !== "on" && value !== "off" && value !== "default") {
    throw new UsageError("products set takes on, off or default");
  }
  return { product: product as Product, enabled: value === "default" ? null : value === "on" };
}

const SETTINGS_SQL = `SELECT json_build_object(
  'default', (SELECT value FROM instance_settings WHERE key = 'products.default'),
  'contactUrl', (SELECT value FROM instance_settings WHERE key = 'products.contact_url'))`;

/** Every override, live events only (row-level security: see owner-rls.ts). */
const OVERRIDES_SELECT = `SELECT o.slug AS organization, e.slug AS event, p.product, p.enabled
FROM event_products p JOIN events e ON e.id = p.event_id AND e.deleted_at IS NULL
JOIN organizations o ON o.id = p.org_id`;

/** The live event of an organization, by their slugs. */
const EVENT_SELECT = `SELECT e.id, e.org_id AS "orgId" FROM events e
JOIN organizations o ON o.id = e.org_id
WHERE o.slug = current_setting('odeon.arg_org') AND e.slug = current_setting('odeon.arg_event')
  AND e.deleted_at IS NULL`;

async function ready(inst: Install) {
  inst.env();
  if (!(await inst.postgresHealthy())) {
    throw new CliError(
      "postgres_unhealthy",
      "postgres is not running: start the install with `docker compose up -d`",
    );
  }
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function productsList(inst: Install): Promise<Products> {
  await ready(inst);
  const s = JSON.parse(await inst.psql(SETTINGS_SQL)) as { default: unknown; contactUrl: unknown };
  const q = acrossOrgsSql(OVERRIDES_SELECT);
  const overrides = (JSON.parse(await inst.psql(q.sql, q.vars)) as Products["overrides"]).sort(
    (a, b) =>
      compare(a.organization, b.organization) ||
      compare(a.event, b.event) ||
      PRODUCTS.indexOf(a.product) - PRODUCTS.indexOf(b.product),
  );
  const list = s.default;
  return {
    default: Array.isArray(list) ? PRODUCTS.filter((p) => list.includes(p)) : [...PRODUCTS],
    contactUrl: typeof s.contactUrl === "string" && s.contactUrl !== "" ? s.contactUrl : null,
    overrides,
  };
}

/** A setting of the install and its audit entries, in one transaction. null removes it. */
export function productsSettingSql(
  inst: Install,
  setting: "products.default" | "products.contact_url",
  value: Product[] | string | null,
  command: string,
) {
  const audit = operatorAuditSettings(inst, {
    action: "operator.products_set",
    summary: { command, [setting === "products.default" ? "default" : "contactUrl"]: value },
  });
  const vars: Record<string, string> = { setting };
  if (value !== null) vars.value = JSON.stringify(value);
  const names = Object.keys(audit);
  names.forEach((k, i) => (vars[`a${i}`] = audit[k]!));
  const write =
    value === null
      ? `DELETE FROM instance_settings WHERE key = :'setting';`
      : `INSERT INTO instance_settings (key, value, updated_at) VALUES (:'setting', (:'value')::jsonb, now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();`;
  const sql = `BEGIN;
SELECT set_config('odeon.org_id', '', true);
${write}
${names.map((k, i) => `SET LOCAL ${k} TO :'a${i}';`).join("\n")}
${OPERATOR_AUDIT_SQL}
COMMIT;`;
  return { sql, vars };
}

/** One event's override and its audit entry, in one transaction. `enabled` null removes it. */
export function productsSetSql(
  inst: Install,
  event: { orgId: string; organization: string; id: string; slug: string },
  product: Product,
  enabled: boolean | null,
) {
  const audit = operatorAuditSettings(inst, {
    action: "operator.products_set",
    orgId: event.orgId,
    entityType: "event",
    entityId: event.id,
    summary: {
      command: "products set",
      organization: event.organization,
      event: event.slug,
      products: { [product]: enabled },
    },
  });
  const vars: Record<string, string> = { org: event.orgId, event: event.id, product };
  if (enabled !== null) vars.enabled = String(enabled);
  const names = Object.keys(audit);
  names.forEach((k, i) => (vars[`a${i}`] = audit[k]!));
  const write =
    enabled === null
      ? `DELETE FROM event_products WHERE event_id = (:'event')::uuid AND product = :'product';`
      : `INSERT INTO event_products (org_id, event_id, product, enabled)
VALUES (:'org', (:'event')::uuid, :'product', (:'enabled')::boolean)
ON CONFLICT (org_id, event_id, product) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();`;
  const sql = `BEGIN;
SELECT set_config('odeon.org_id', :'org', true);
${write}
${names.map((k, i) => `SET LOCAL ${k} TO :'a${i}';`).join("\n")}
${OPERATOR_AUDIT_SQL}
COMMIT;`;
  return { sql, vars };
}

export async function productsDefault(inst: Install, list: Product[]): Promise<Products> {
  await ready(inst);
  const { sql, vars } = productsSettingSql(inst, "products.default", list, "products default");
  await inst.psql(sql, vars);
  return productsList(inst);
}

export async function productsContactUrl(inst: Install, url: string | null): Promise<Products> {
  await ready(inst);
  const { sql, vars } = productsSettingSql(
    inst,
    "products.contact_url",
    url,
    "products contact-url",
  );
  await inst.psql(sql, vars);
  return productsList(inst);
}

export async function productsSet(
  inst: Install,
  orgSlug: string,
  eventSlug: string,
  product: Product,
  enabled: boolean | null,
): Promise<Products> {
  await ready(inst);
  const q = acrossOrgsSql(EVENT_SELECT, { org: orgSlug, event: eventSlug });
  const [found] = JSON.parse(await inst.psql(q.sql, q.vars)) as { id: string; orgId: string }[];
  if (!found) throw new CliError("event_not_found", `no event ${eventSlug} in ${orgSlug}`);
  const { orgId, id } = found;
  const { sql, vars } = productsSetSql(
    inst,
    { orgId, organization: orgSlug, id, slug: eventSlug },
    product,
    enabled,
  );
  await inst.psql(sql, vars);
  return productsList(inst);
}
