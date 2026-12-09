/**
 * What the Stripe connection's flow works out without React: Stripe's names of a key's
 * permissions, the addresses and the command it shows, and where the flow stands.
 */
import { KEY_PERMISSIONS_FOR, type WebhookSetup } from "@openodeon/schema";
import type { PaymentAccountResource, PaymentCredentials } from "@openodeon/sdk";

/** Stripe's names of the resources a key's permissions are on: product names, not translated. */
const STRIPE_RESOURCES: Record<string, string> = {
  checkout_sessions: "Checkout Sessions", // i18n-ignore: Stripe's name
  payment_intents: "PaymentIntents", // i18n-ignore: Stripe's name
  charges: "Charges", // i18n-ignore: Stripe's name
  refunds: "Refunds", // i18n-ignore: Stripe's name
  disputes: "Disputes", // i18n-ignore: Stripe's name
  webhook_endpoints: "Webhook Endpoints", // i18n-ignore: Stripe's name
};

/** A permission code (`checkout_sessions_write`) as Stripe's dashboard shows it. */
export function stripePermission(code: string): string {
  const m = /^(.+)_(read|write)$/.exec(code);
  const resource = m ? STRIPE_RESOURCES[m[1]!] : undefined;
  if (!m || !resource) return code;
  return `${resource}: ${m[2] === "read" ? "Read" : "Write"}`; // i18n-ignore: Stripe's names
}

/**
 * What to set on the key for one way of making the webhook, one level per resource as Stripe's
 * dashboard sets it (Write covers Read), in Stripe's words.
 */
export function keyChecklist(setup: WebhookSetup): string[] {
  const all = KEY_PERMISSIONS_FOR[setup];
  return all
    .filter((p) => !(p.endsWith("_read") && all.includes(`${p.slice(0, -5)}_write`)))
    .map(stripePermission);
}

/** A page of Stripe's dashboard in the account's mode: test mode's pages are under `/test`. */
export function stripeDashboard(mode: PaymentAccountResource["mode"], page: string): string {
  return `https://dashboard.stripe.com/${mode === "test" ? "test/" : ""}${page}`; // i18n-ignore: Stripe's address
}

export type Step = "key" | "webhook" | "check";
export type View = Step | "summary" | "offer" | "app";

/**
 * How coming back from Stripe ended (`?stripe=` of the address the server redirected to), read
 * once and taken off the address so a reload does not say it again.
 */
export function takeReturn(): string | null {
  const url = new URL(window.location.href);
  const outcome = url.searchParams.get("stripe");
  if (outcome === null) return null;
  url.searchParams.delete("stripe");
  window.history.replaceState(window.history.state, "", url);
  return outcome;
}

/** Where the flow stands from what the server holds. */
export function stepOf(c: PaymentCredentials): View {
  if (!c.keySet) return "key";
  if (c.webhook === "none") return "webhook";
  return c.lastCheck ? "summary" : "check";
}

/**
 * The Stripe CLI's command that forwards the account's events to `webhookUrl` (`--live` for a live
 * account), limited to the events openodeon needs.
 */
export function stripeListenCommand(
  c: Pick<PaymentCredentials, "webhookUrl" | "webhookEvents">,
  mode: PaymentAccountResource["mode"],
): string {
  // i18n-ignore-next-line: a shell command
  return `stripe listen${mode === "live" ? " --live" : ""} --events ${c.webhookEvents.join(",")} --forward-to ${c.webhookUrl}`;
}
