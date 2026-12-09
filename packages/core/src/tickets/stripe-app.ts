/**
 * The install's Stripe App: what connects a payment account to Stripe in one step, in place of a
 * restricted key and a webhook endpoint of the account's own.
 *
 * The operator of the install owns a Stripe account with a Stripe App that authenticates with
 * OAuth 2.0 (`stripe_api_access_type: "oauth"` in its manifest), and gives the install, per mode
 * (`ODEON_STRIPE_APP_*` for live, `ODEON_STRIPE_APP_TEST_*` for test):
 *
 * - the app's install link of that mode, from the app's page in Stripe's dashboard;
 * - an API key of the operator's account in that mode, which exchanges and refreshes tokens: its
 *   secret key, or a restricted key with `Connect OAuth: Write`;
 * - the signing secret of a webhook endpoint of the operator's account in that mode that listens
 *   to events on connected accounts and sends to `{ODEON_BASE_URL}/v1/webhooks/stripe-app`.
 *
 * The app's manifest lists `{ODEON_BASE_URL}/v1/stripe-app/callback` among its
 * `allowed_redirect_uris`, and asks for `event_read` and the read and write permissions the
 * selling path uses (`KEY_PERMISSIONS` of `@openodeon/schema`, in the app's names). A mode
 * without all three settings is not offered, and an install without any has no Stripe App: its
 * payment accounts connect with a restricted key.
 *
 * Connecting: the organizer follows the install link, with a `state` the server sealed, and
 * installs the app on their Stripe account; Stripe sends them back with a code, which
 * `POST /v1/oauth/token` exchanges once, within five minutes, for the Stripe account's id, an
 * access token and a refresh token. The access token stands where a restricted key would, for an
 * hour; the refresh token gets the next pair and is replaced each time, for a year from then. An
 * account whose tokens were not refreshed for a year is connected again by the organizer.
 *
 * Stripe documents no call that uninstalls an app for an account: the organizer does it in their
 * Stripe dashboard, and the server hears of it by webhook (`account.application.deauthorized`).
 */
import { PaymentProviderError } from "./provider.ts";

/** What the operator gives the install for one mode. */
export interface StripeAppMode {
  installUrl: string;
  secretKey: string;
  webhookSecret: string;
}

export interface StripeAppConfig {
  live?: StripeAppMode;
  test?: StripeAppMode;
}

/** What Stripe answers a code or a refresh token with. */
export interface StripeAppTokens {
  accessToken: string;
  refreshToken: string;
  /** The Stripe account the app is installed on: `acct_...`. */
  stripeAccountId: string;
  livemode: boolean;
  /** When the access token lapses, in milliseconds. */
  expiresAt: number;
}

export interface StripeApp {
  /** Whether accounts of `mode` can connect through the app. */
  offers(mode: "live" | "test"): boolean;
  /** Where the organizer installs the app, to come back to `redirectUri` with `state`. */
  installUrl(mode: "live" | "test", state: string, redirectUri: string): string;
  /** Exchanges the code Stripe sent the organizer back with. Throws `PaymentProviderError`. */
  exchange(mode: "live" | "test", code: string): Promise<StripeAppTokens>;
  /** The next tokens: `refreshToken` works no more after it. Throws `PaymentProviderError`. */
  refresh(mode: "live" | "test", refreshToken: string): Promise<StripeAppTokens>;
  /** The signing secret of the app's webhook endpoint of `mode`. */
  webhookSecret(mode: "live" | "test"): string | undefined;
}

export interface StripeAppOptions {
  apiBase?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

/** How long an access token lasts when Stripe's answer does not say: an hour. */
const ACCESS_TOKEN_S = 3600;

/** The address Stripe sends the organizer back to. */
export const stripeAppRedirectUri = (baseUrl: string) =>
  `${baseUrl.replace(/\/+$/, "")}/v1/stripe-app/callback`;

/** The address the app's webhook endpoints send to. */
export const stripeAppWebhookUrl = (baseUrl: string) =>
  `${baseUrl.replace(/\/+$/, "")}/v1/webhooks/stripe-app`;

export function createStripeApp(config: StripeAppConfig, o: StripeAppOptions = {}): StripeApp {
  const base = (o.apiBase ?? "https://api.stripe.com").replace(/\/+$/, "");
  const doFetch = o.fetch ?? fetch;
  const now = o.now ?? Date.now;

  async function token(
    mode: "live" | "test",
    params: Record<string, string>,
  ): Promise<StripeAppTokens> {
    const m = config[mode];
    if (!m) throw new PaymentProviderError(0, undefined, "no Stripe App for this mode");
    let status = 0;
    let body: Record<string, unknown> | null = null;
    const asked = now();
    try {
      const res = await doFetch(`${base}/v1/oauth/token`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${m.secretKey}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
      });
      status = res.status;
      body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    } catch {
      // Unreachable, or too slow.
    }
    const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    if (status < 200 || status >= 300 || !body) {
      // OAuth's errors are `{ error, error_description }`; the API's own are `{ error: {...} }`.
      const err = body?.error;
      const nested = err && typeof err === "object" ? (err as Record<string, unknown>) : null;
      throw new PaymentProviderError(
        status,
        nested ? str(nested.code) : str(err),
        nested ? str(nested.message) : str(body?.error_description),
      );
    }
    const accessToken = str(body.access_token);
    const refreshToken = str(body.refresh_token);
    const stripeAccountId = str(body.stripe_user_id);
    if (!accessToken || !refreshToken || !stripeAccountId || typeof body.livemode !== "boolean") {
      throw new PaymentProviderError(502, undefined, "tokens missing from the answer");
    }
    const lasts = typeof body.expires_in === "number" ? body.expires_in : ACCESS_TOKEN_S;
    return {
      accessToken,
      refreshToken,
      stripeAccountId,
      livemode: body.livemode,
      expiresAt: asked + lasts * 1000,
    };
  }

  return {
    offers: (mode) => config[mode] !== undefined,
    installUrl(mode, state, redirectUri) {
      const m = config[mode];
      if (!m) throw new Error(`no Stripe App for ${mode} accounts`);
      const url = new URL(m.installUrl);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("state", state);
      return url.toString();
    },
    exchange: (mode, code) => token(mode, { grant_type: "authorization_code", code }),
    refresh: (mode, refreshToken) =>
      token(mode, { grant_type: "refresh_token", refresh_token: refreshToken }),
    webhookSecret: (mode) => config[mode]?.webhookSecret,
  };
}
