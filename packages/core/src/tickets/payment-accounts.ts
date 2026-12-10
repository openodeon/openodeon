/**
 * A payment account's credentials: what reaches its Stripe account. The account itself is a
 * resource (`payment-accounts`); the credentials are not. There are two ways to connect one:
 *
 * - through the install's Stripe App (`stripe-app.ts`), when the install has one for the
 *   account's mode: the organizer installs the app on their Stripe account in one step, and the
 *   credentials are the app's access and refresh tokens for it. The app's own webhook endpoint
 *   delivers the account's events, so the account is connected at once;
 * - with a restricted key and a webhook endpoint of the account's own, as below.
 *
 * Connecting one way replaces the other.
 *
 * They are sealed (secrets.ts) with the organization and the account as additional data, in
 * `payment_account_credentials`, and never leave the server through the API: reads answer what
 * identifies them (the key's last four characters and mode, how the webhook was made) and the
 * address the account's webhook must send to. Writing or removing them needs
 * `credentials:manage`, which no token holds, so no MCP tool or API client reaches them; reading
 * what identifies them and checking the connection need `tickets:write`. Neither the log nor the
 * audit log gets a secret.
 *
 * A key's are set in two parts. The key first: a restricted key of the account's mode (`rk_live_` for
 * a live account, `rk_test_` for a test one); a secret key (`sk_`) is refused. Then the webhook,
 * one of two ways:
 *
 * - automatic (`setupWebhook`): the server creates the endpoint in Stripe with the key, which the
 *   organizer chose to give `Webhook Endpoints: Write`, and keeps the signing secret Stripe answers
 *   and the endpoint's id. Removing the webhook, the credentials or the account deletes that
 *   endpoint in Stripe when it can, never holding the removal up;
 * - manual: the organizer creates the endpoint in Stripe's dashboard and pastes its `whsec_`
 *   signing secret.
 *
 * The account is connected, so its sales may open and its webhook is taken, once both parts are
 * set. The webhook address is `{ODEON_BASE_URL}/v1/webhooks/stripe/{account id}`: one endpoint per
 * account, whatever the events that use it.
 *
 * The Stripe App's access token lasts an hour. `freshAppToken` answers one that still holds,
 * refreshing it first when it is about to lapse: under the row's lock and in a transaction of its
 * own, since a refresh token works once and the next one must not be lost to a rollback or to a
 * second server task refreshing beside it. When the organizer uninstalls the app in Stripe, the
 * app's webhook says so and the credentials are removed (`removeStripeAppConnection`).
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import { uuid, webhookAddressProblem, type WebhookSetup } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import type { SecretBox } from "../secrets.ts";
import { trimInstant, isoSql } from "../time.ts";
import { runRead, runWrite } from "../write/path.ts";
import {
  PaymentProviderError,
  REQUIRED_WEBHOOK_EVENTS,
  type PaymentConnection,
  type PaymentCredentials,
  type PaymentKey,
  type PaymentProviderClient,
  type PaymentProviders,
} from "./provider.ts";
import { stripeAppRedirectUri, stripeAppWebhookUrl, type StripeAppTokens } from "./stripe-app.ts";

/** The additional data the credentials of account `accountId` are sealed with. */
export const paymentCredentialContext = (orgId: string, accountId: string) =>
  `payment:${orgId}:${accountId}`;

export const paymentCredentialsInputSchema = z
  .object({
    restrictedKey: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe("A Stripe restricted key of the account's mode: `rk_live_...` or `rk_test_...`."),
    webhookSecret: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe(
        "The signing secret of a webhook endpoint made in Stripe's dashboard: `whsec_...`. Needs a key, given now or before.",
      ),
  })
  .strict()
  .meta({ id: "PaymentCredentialsInput" });

export const stripeAppStartSchema = z
  .object({
    url: z.string().describe("Where the organizer installs the app on their Stripe account."),
  })
  .meta({ id: "StripeAppStart" });

export const paymentCredentialsSchema = z
  .object({
    connected: z
      .boolean()
      .describe(
        "Whether sales may open: the Stripe App is installed, or the key and the webhook's signing secret are both set.",
      ),
    connection: z
      .enum(["none", "key", "app"])
      .describe(
        "How the account reaches Stripe: with a restricted key (`key`), through the install's Stripe App (`app`), or not yet (`none`).",
      ),
    stripeAccountId: z
      .string()
      .optional()
      .describe("The Stripe account the app is installed on (`acct_...`), when `app`."),
    stripeApp: z
      .boolean()
      .describe("Whether the install has a Stripe App that takes accounts of this mode."),
    keySet: z.boolean().describe("Whether a restricted key is set."),
    keyLast4: z.string().optional().describe("The last four characters of the restricted key."),
    keyMode: z
      .enum(["live", "test"])
      .optional()
      .describe("The key's mode, from its prefix: always the account's."),
    webhook: z
      .enum(["none", "automatic", "manual"])
      .describe(
        "How the webhook endpoint was made: by the server (`automatic`), in Stripe's dashboard (`manual`), or not yet (`none`, no signing secret).",
      ),
    webhookEndpointId: z
      .string()
      .optional()
      .describe("The Stripe id of the endpoint the server made, when `automatic`."),
    updatedAt: z.string().optional().describe("When they were last set."),
    lastCheck: z
      .object({ at: z.string(), ok: z.boolean() })
      .optional()
      .describe("The last connection check since they were last set: when, and whether it passed."),
    webhookUrl: z
      .string()
      .describe("The address the account's webhook endpoint must send to, in Stripe."),
    webhookEvents: z
      .array(z.string())
      .describe("The events the endpoint must send. Thin event destinations are refused."),
  })
  .meta({ id: "PaymentCredentials" });
export type PaymentCredentialsView = z.infer<typeof paymentCredentialsSchema>;

export interface PaymentAccountService {
  /** What identifies the credentials, and the webhook address. Needs `tickets:write`. */
  getCredentials(ctx: CallerContext, accountId: string): Promise<PaymentCredentialsView>;
  /**
   * Sets the key, a manual webhook's signing secret, or both, keeping the part not given. Needs
   * `credentials:manage`.
   */
  putCredentials(
    ctx: CallerContext,
    accountId: string,
    input: unknown,
  ): Promise<PaymentCredentialsView>;
  /** Removes them, and the endpoint the server made. 404 when none are set. */
  removeCredentials(ctx: CallerContext, accountId: string): Promise<void>;
  /**
   * Where the organizer installs the Stripe App, to come back with a code. Needs
   * `credentials:manage`. 409 `stripe_app_unavailable` when the install has none for the mode.
   */
  startStripeApp(ctx: CallerContext, accountId: string): Promise<{ url: string }>;
  /** The account a `state` of `startStripeApp` names, when it is the caller's and still holds. */
  stripeAppStateAccount(ctx: CallerContext, state: string): string | null;
  /**
   * Exchanges the code Stripe sent the organizer back with and connects the account `state`
   * names, replacing a key's connection. Needs `credentials:manage`. 400 `invalid_state`; 422
   * `stripe_app_refused` when Stripe refuses the code, `stripe_app_mode_mismatch` when the app
   * was installed in the other mode than the account's; 502 `payment_provider_unavailable`.
   */
  finishStripeApp(
    ctx: CallerContext,
    input: { code: string; state: string },
  ): Promise<{ accountId: string }>;
  /** Creates the account's webhook endpoint in Stripe with its key. Needs `credentials:manage`. */
  setupWebhook(ctx: CallerContext, accountId: string): Promise<PaymentCredentialsView>;
  /** Forgets the webhook's signing secret, and deletes the endpoint the server made. */
  removeWebhook(ctx: CallerContext, accountId: string): Promise<PaymentCredentialsView>;
  /**
   * Checks the key with the provider (`PaymentProviderClient.verifyConnection`), and records when
   * and whether it passed. Needs `tickets:write`. 409 `payment_account_not_connected` without a
   * key, `credentials_unreadable` when it was sealed with a key the install no longer has.
   */
  verify(ctx: CallerContext, accountId: string): Promise<PaymentConnection>;
}

interface AccountRow {
  id: string;
  name: string;
  mode: "live" | "test";
  provider: "stripe";
}

async function requireAccount(tx: Tx, accountId: string): Promise<AccountRow> {
  if (!uuid.safeParse(accountId).success) throw new ServiceError("not_found", 404);
  const [row] = (
    await tx.execute(sql`SELECT id, name, mode, provider FROM payment_accounts
      WHERE id = ${accountId} AND deleted_at IS NULL`)
  ).rows as unknown as AccountRow[];
  if (!row) throw new ServiceError("not_found", 404);
  return row;
}

interface CredentialRow {
  sealed: string;
  public: { keyLast4?: string; keyMode?: "live" | "test" };
  webhook: WebhookSetup | null;
  webhook_endpoint_id: string | null;
  connection: "key" | "app";
  stripe_account_id: string | null;
  token_expires_at: string | null;
  checked_at: string | null;
  check_ok: boolean | null;
  updated_at: string;
}

async function credentialRow(
  tx: Tx,
  accountId: string,
  lock = false,
): Promise<CredentialRow | undefined> {
  return (
    (
      await tx.execute(sql`SELECT sealed, public, webhook, webhook_endpoint_id, connection,
          stripe_account_id, ${isoSql("token_expires_at")} AS token_expires_at,
          ${isoSql("checked_at")} AS checked_at, check_ok, ${isoSql("updated_at")} AS updated_at
        FROM payment_account_credentials WHERE payment_account_id = ${accountId}
        ${lock ? sql`FOR UPDATE` : sql``}`)
    ).rows as unknown as CredentialRow[]
  )[0];
}

/** What a key's row seals: the key, and the webhook's signing secret once there is one. */
interface StoredCredentials {
  restrictedKey: string;
  webhookSecret?: string;
}

/** What the Stripe App's row seals. */
interface StoredAppTokens {
  accessToken: string;
  refreshToken: string;
}

function unseal<T>(box: SecretBox, orgId: string, accountId: string, row: CredentialRow): T | null {
  const opened = box.open(row.sealed, paymentCredentialContext(orgId, accountId));
  return opened === null ? null : (JSON.parse(opened) as T);
}

/** A key's credentials; null when they do not open, or the row is the Stripe App's. */
function openRow(
  box: SecretBox,
  orgId: string,
  accountId: string,
  row: CredentialRow,
): StoredCredentials | null {
  return row.connection === "key" ? unseal<StoredCredentials>(box, orgId, accountId, row) : null;
}

/** How long before it lapses an access token is replaced. */
const TOKEN_MARGIN_MS = 5 * 60_000;

/** The opened credentials of an account, and when the Stripe App's access token lapses. */
export interface OpenedPaymentCredentials {
  credentials: PaymentCredentials;
  /** In milliseconds, for an account connected through the Stripe App. */
  tokenExpiresAt?: number;
}

/**
 * The opened credentials of account `accountId`, for selling and its webhook. Never logged. Null
 * when the account is not connected (no key, no webhook secret yet, or the Stripe App's and the
 * install no longer has the app); 409 `credentials_unreadable` when they do not open. The Stripe
 * App's access token is answered as stored: `freshAppToken` before a call that needs it.
 */
export async function openPaymentCredentials(
  tx: Tx,
  box: SecretBox,
  providers: PaymentProviders,
  orgId: string,
  accountId: string,
): Promise<OpenedPaymentCredentials | null> {
  const row = await credentialRow(tx, accountId);
  if (!row) return null;
  if (row.connection === "app") {
    const webhookSecret = providers.stripeApp?.webhookSecret(await modeOf(tx, accountId));
    if (!webhookSecret) return null;
    const tokens = unseal<StoredAppTokens>(box, orgId, accountId, row);
    if (tokens === null) throw new ServiceError("credentials_unreadable", 409);
    return {
      credentials: { apiKey: tokens.accessToken, webhookSecret },
      tokenExpiresAt: Date.parse(row.token_expires_at!),
    };
  }
  const opened = openRow(box, orgId, accountId, row);
  if (opened === null) throw new ServiceError("credentials_unreadable", 409);
  if (!opened.webhookSecret) return null;
  return { credentials: { apiKey: opened.restrictedKey, webhookSecret: opened.webhookSecret } };
}

async function modeOf(tx: Tx, accountId: string): Promise<"live" | "test"> {
  const [account] = (
    await tx.execute(sql`SELECT mode FROM payment_accounts WHERE id = ${accountId}`)
  ).rows as { mode: "live" | "test" }[];
  return account?.mode ?? "live";
}

/** Whether an access token lapsing at `expiresAt` (milliseconds) must be replaced before use. */
export const appTokenStale = (expiresAt: number, now = Date.now()) =>
  expiresAt - now < TOKEN_MARGIN_MS;

async function sealAppTokens(
  tx: Tx,
  box: SecretBox,
  orgId: string,
  accountId: string,
  tokens: StripeAppTokens,
) {
  const stored: StoredAppTokens = {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
  };
  const sealed = box.seal(JSON.stringify(stored), paymentCredentialContext(orgId, accountId));
  return { sealed, expires: new Date(tokens.expiresAt).toISOString() };
}

/**
 * An access token of the Stripe App for account `accountId` that holds for a few minutes more,
 * refreshed when the stored one does not. Called with nothing locked and outside any
 * transaction: it holds the row's lock across the call to Stripe, so that one caller refreshes
 * and the others read what it stored. Throws `PaymentProviderError`: Stripe's refusal or silence,
 * or 401 when the account is not connected through the app.
 */
export async function freshAppToken(
  db: Db,
  box: SecretBox,
  providers: PaymentProviders,
  orgId: string,
  accountId: string,
  now: () => number = Date.now,
): Promise<string> {
  const gone = () => new PaymentProviderError(401, "stripe_app_not_connected");
  return withOrg(db, orgId, async (tx) => {
    const row = await credentialRow(tx, accountId, true);
    if (!row || row.connection !== "app") throw gone();
    const tokens = unseal<StoredAppTokens>(box, orgId, accountId, row);
    if (!tokens) throw gone();
    if (!appTokenStale(Date.parse(row.token_expires_at!), now())) return tokens.accessToken;
    const mode = await modeOf(tx, accountId);
    const app = providers.stripeApp;
    if (!app?.offers(mode)) throw gone();
    const next = await app.refresh(mode, tokens.refreshToken);
    const { sealed, expires } = await sealAppTokens(tx, box, orgId, accountId, next);
    await tx.execute(sql`UPDATE payment_account_credentials
      SET sealed = ${sealed}, key_id = ${box.keyId}, token_expires_at = ${expires}::timestamptz
      WHERE payment_account_id = ${accountId}`);
    return next.accessToken;
  });
}

/**
 * The organizer uninstalled the Stripe App on `stripeAccountId`: account `accountId` is no longer
 * connected through it. Whether it was.
 */
export async function removeStripeAppConnection(
  db: Db,
  orgId: string,
  accountId: string,
  stripeAccountId: string,
): Promise<boolean> {
  return withOrg(db, orgId, async (tx) => {
    const gone = await tx.execute(sql`DELETE FROM payment_account_credentials
      WHERE payment_account_id = ${accountId} AND connection = 'app'
        AND stripe_account_id = ${stripeAccountId}`);
    return (gone.rowCount ?? 0) > 0;
  });
}

/**
 * For an account about to be removed for good: what deletes the webhook endpoint the server made
 * for it, to run once the removal is committed (best effort: a failure is ignored). Null when
 * there is none, or its key no longer opens.
 */
export async function automaticWebhookRemoval(
  tx: Tx,
  box: SecretBox,
  providers: PaymentProviders,
  orgId: string,
  accountId: string,
): Promise<(() => Promise<void>) | null> {
  const row = await credentialRow(tx, accountId);
  if (!row?.webhook_endpoint_id) return null;
  const opened = openRow(box, orgId, accountId, row);
  const [account] = (
    await tx.execute(sql`SELECT provider FROM payment_accounts WHERE id = ${accountId}`)
  ).rows as { provider: "stripe" }[];
  if (!opened || !account) return null;
  const provider = providers[account.provider];
  const endpointId = row.webhook_endpoint_id;
  return () =>
    provider.deleteWebhookEndpoint({ apiKey: opened.restrictedKey }, endpointId).catch(() => {});
}

/** The part of `input` given, checked against an account of `mode`. */
function parseInput(input: unknown, mode: "live" | "test"): StoredCredentialsInput {
  const parsed = paymentCredentialsInputSchema.safeParse(input ?? {});
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  const { restrictedKey, webhookSecret } = parsed.data;
  if (restrictedKey === undefined && webhookSecret === undefined) {
    throw new ServiceError("invalid_body", 400, { field: "restrictedKey" });
  }
  if (restrictedKey !== undefined) {
    if (!restrictedKey.startsWith("rk_")) {
      throw new ServiceError("restricted_key_required", 422, { field: "restrictedKey" });
    }
    if (!restrictedKey.startsWith(`rk_${mode}_`)) {
      throw new ServiceError("key_mode_mismatch", 422, { field: "restrictedKey", mode });
    }
  }
  if (webhookSecret !== undefined && !webhookSecret.startsWith("whsec_")) {
    throw new ServiceError("invalid_webhook_secret", 422, { field: "webhookSecret" });
  }
  return {
    ...(restrictedKey !== undefined ? { restrictedKey } : {}),
    ...(webhookSecret !== undefined ? { webhookSecret } : {}),
  };
}
type StoredCredentialsInput = Partial<StoredCredentials>;

/** A refusal of the provider while setting up the webhook, as the caller's error. */
function webhookError(err: unknown, permission: string): never {
  if (!(err instanceof PaymentProviderError)) throw err;
  if (err.status === 403) throw new ServiceError("webhook_permission_missing", 422, { permission });
  if (err.status === 401) throw new ServiceError("key_invalid", 422);
  if (err.status >= 400 && err.status < 500) {
    // Stripe's own words on why (an address it cannot reach, http in live mode): no secret.
    throw new ServiceError("webhook_refused", 422, {
      ...(err.code ? { providerCode: err.code } : {}),
      ...(err.message ? { providerMessage: err.message.slice(0, 500) } : {}),
    });
  }
  throw new ServiceError("payment_provider_unavailable", 502);
}

export function createPaymentAccountService(
  db: Db,
  box: SecretBox,
  opts: {
    baseUrl: string;
    providers: PaymentProviders;
    log?: (event: string, data: Record<string, unknown>) => void;
    now?: () => number;
  },
): PaymentAccountService {
  const webhookUrl = (accountId: string) =>
    `${opts.baseUrl.replace(/\/+$/, "")}/v1/webhooks/stripe/${accountId}`;
  const providerOf = (account: AccountRow): PaymentProviderClient =>
    opts.providers[account.provider];

  const redirectUri = stripeAppRedirectUri(opts.baseUrl);
  const STATE_CONTEXT = "stripe-app-state";
  const STATE_MS = 15 * 60_000;
  const now = opts.now ?? Date.now;

  /** The account a sealed state names, when it is the caller's and has not lapsed. */
  function stateAccount(ctx: CallerContext, state: string): string | null {
    const opened = state.length <= 2000 ? box.open(state, STATE_CONTEXT) : null;
    if (opened === null) return null;
    const v = JSON.parse(opened) as { o: string; a: string; u: string; e: number };
    return v.o === ctx.orgId && v.u === ctx.userId && v.e > now() ? v.a : null;
  }

  async function view(tx: Tx, accountId: string): Promise<PaymentCredentialsView> {
    const row = await credentialRow(tx, accountId);
    const offered = opts.providers.stripeApp?.offers(await modeOf(tx, accountId)) ?? false;
    const app = row?.connection === "app";
    return {
      connected: app ? offered : Boolean(row?.webhook),
      connection: row?.connection ?? "none",
      ...(row?.stripe_account_id ? { stripeAccountId: row.stripe_account_id } : {}),
      stripeApp: offered,
      keySet: row !== undefined && !app,
      ...(row?.public.keyLast4 ? { keyLast4: row.public.keyLast4 } : {}),
      ...(row?.public.keyMode ? { keyMode: row.public.keyMode } : {}),
      webhook: row?.webhook ?? "none",
      ...(row?.webhook_endpoint_id ? { webhookEndpointId: row.webhook_endpoint_id } : {}),
      ...(row ? { updatedAt: trimInstant(row.updated_at) } : {}),
      ...(row?.checked_at && row.check_ok !== null
        ? { lastCheck: { at: trimInstant(row.checked_at), ok: row.check_ok } }
        : {}),
      webhookUrl: webhookUrl(accountId),
      webhookEvents: [...REQUIRED_WEBHOOK_EVENTS],
    };
  }

  /** Writes the sealed credentials and how the webhook was made; the last check is forgotten. */
  async function store(
    tx: Tx,
    ctx: CallerContext,
    accountId: string,
    creds: StoredCredentials,
    webhook: { setup: WebhookSetup | null; endpointId?: string },
  ) {
    const sealed = box.seal(JSON.stringify(creds), paymentCredentialContext(ctx.orgId, accountId));
    const mode = /^rk_(live|test)_/.exec(creds.restrictedKey)?.[1];
    const pub = { keyLast4: creds.restrictedKey.slice(-4), ...(mode ? { keyMode: mode } : {}) };
    await tx.execute(sql`
      INSERT INTO payment_account_credentials (org_id, payment_account_id, sealed, key_id,
        public, webhook, webhook_endpoint_id, updated_by)
      VALUES (${ctx.orgId}, ${accountId}, ${sealed}, ${box.keyId},
        ${JSON.stringify(pub)}::jsonb, ${webhook.setup}, ${webhook.endpointId ?? null},
        ${ctx.userId})
      ON CONFLICT (org_id, payment_account_id) DO UPDATE SET sealed = excluded.sealed,
        key_id = excluded.key_id, public = excluded.public, webhook = excluded.webhook,
        webhook_endpoint_id = excluded.webhook_endpoint_id, connection = 'key',
        stripe_account_id = NULL, token_expires_at = NULL, checked_at = NULL, check_ok = NULL,
        updated_by = excluded.updated_by, updated_at = now()`);
    return pub;
  }

  /** Writes the Stripe App's tokens in place of whatever connected the account before. */
  async function storeApp(tx: Tx, ctx: CallerContext, accountId: string, tokens: StripeAppTokens) {
    const { sealed, expires } = await sealAppTokens(tx, box, ctx.orgId, accountId, tokens);
    await tx.execute(sql`
      INSERT INTO payment_account_credentials (org_id, payment_account_id, sealed, key_id,
        connection, stripe_account_id, token_expires_at, updated_by)
      VALUES (${ctx.orgId}, ${accountId}, ${sealed}, ${box.keyId}, 'app',
        ${tokens.stripeAccountId}, ${expires}::timestamptz, ${ctx.userId})
      ON CONFLICT (org_id, payment_account_id) DO UPDATE SET sealed = excluded.sealed,
        key_id = excluded.key_id, public = '{}'::jsonb, webhook = NULL,
        webhook_endpoint_id = NULL, connection = 'app',
        stripe_account_id = excluded.stripe_account_id,
        token_expires_at = excluded.token_expires_at, checked_at = NULL, check_ok = NULL,
        updated_by = excluded.updated_by, updated_at = now()`);
  }

  /** Deletes an endpoint the server made, once nothing is locked; a failure is ignored. */
  const dropEndpoint = (account: AccountRow, key: string, endpointId: string) =>
    providerOf(account)
      .deleteWebhookEndpoint({ apiKey: key }, endpointId)
      .catch(() => {});

  return {
    getCredentials(ctx, accountId) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          await requireAccount(tx, accountId);
          return view(tx, accountId);
        },
        "tickets:write",
      );
    },

    async putCredentials(ctx, accountId, input) {
      return runWrite(db, ctx, "credentials:manage", async (w) => {
        const account = await requireAccount(w.tx, accountId);
        const given = parseInput(input, account.mode);
        const row = await credentialRow(w.tx, accountId, true);
        const before = row ? openRow(box, ctx.orgId, accountId, row) : null;
        if (given.webhookSecret !== undefined && row?.webhook === "automatic") {
          // Its endpoint is the server's: removing that webhook first deletes it in Stripe.
          throw new ServiceError("webhook_automatic", 409, { field: "webhookSecret" });
        }
        const restrictedKey = given.restrictedKey ?? before?.restrictedKey;
        if (!restrictedKey) {
          // A row of the Stripe App holds no key: a webhook secret alone has nothing to go with.
          const unreadable = row !== undefined && row.connection === "key";
          throw new ServiceError(
            unreadable ? "credentials_unreadable" : "restricted_key_missing",
            409,
            {
              field: "restrictedKey",
            },
          );
        }
        // A new key keeps the webhook; one that does not open is set up again.
        const webhookSecret = given.webhookSecret ?? before?.webhookSecret;
        const setup: WebhookSetup | null =
          given.webhookSecret !== undefined ? "manual" : webhookSecret ? row!.webhook : null;
        const replaced = row?.connection === "app" ? row.stripe_account_id : null;
        const pub = await store(
          w.tx,
          ctx,
          accountId,
          { restrictedKey, ...(webhookSecret ? { webhookSecret } : {}) },
          {
            setup,
            ...(setup === "automatic" && row?.webhook_endpoint_id
              ? { endpointId: row.webhook_endpoint_id }
              : {}),
          },
        );
        // What identifies them, never a secret.
        w.audit({
          action: "payment_account_credentials.update",
          entityType: "payment_account",
          entityId: accountId,
          summary: {
            ...(given.restrictedKey !== undefined ? pub : {}),
            ...(given.webhookSecret !== undefined ? { webhook: "manual" } : {}),
            ...(replaced ? { replacedStripeApp: replaced } : {}),
          },
        });
        return view(w.tx, accountId);
      });
    },

    async removeCredentials(ctx, accountId) {
      let drop: (() => Promise<void>) | undefined;
      await runWrite(db, ctx, "credentials:manage", async (w) => {
        const account = await requireAccount(w.tx, accountId);
        const row = await credentialRow(w.tx, accountId, true);
        if (!row) throw new ServiceError("not_found", 404);
        const opened = openRow(box, ctx.orgId, accountId, row);
        await w.tx.execute(sql`
          DELETE FROM payment_account_credentials WHERE payment_account_id = ${accountId}`);
        if (row.webhook_endpoint_id && opened) {
          const endpointId = row.webhook_endpoint_id;
          drop = () => dropEndpoint(account, opened.restrictedKey, endpointId);
        }
        w.audit({
          action: "payment_account_credentials.delete",
          entityType: "payment_account",
          entityId: accountId,
          ...(row.webhook_endpoint_id
            ? { summary: { webhookEndpointId: row.webhook_endpoint_id } }
            : {}),
          ...(row.stripe_account_id ? { summary: { stripeAccountId: row.stripe_account_id } } : {}),
        });
      });
      await drop?.();
    },

    async startStripeApp(ctx, accountId) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          const account = await requireAccount(tx, accountId);
          const app = opts.providers.stripeApp;
          if (!app?.offers(account.mode)) throw new ServiceError("stripe_app_unavailable", 409);
          // Sealed, so only this install reads it, and bound to who asked: Stripe hands it back.
          const state = box.seal(
            JSON.stringify({ o: ctx.orgId, a: accountId, u: ctx.userId, e: now() + STATE_MS }),
            STATE_CONTEXT,
          );
          return { url: app.installUrl(account.mode, state, redirectUri) };
        },
        "credentials:manage",
      );
    },

    stripeAppStateAccount: stateAccount,

    async finishStripeApp(ctx, input) {
      const accountId = stateAccount(ctx, input.state);
      if (!accountId) throw new ServiceError("invalid_state", 400);
      const account = await runRead(
        db,
        ctx,
        (tx) => requireAccount(tx, accountId),
        "credentials:manage",
      );
      const app = opts.providers.stripeApp;
      if (!app?.offers(account.mode)) throw new ServiceError("stripe_app_unavailable", 409);
      // Nothing is held while Stripe is asked. A code works once.
      const tokens = await app.exchange(account.mode, input.code).catch((err: unknown) => {
        if (!(err instanceof PaymentProviderError)) throw err;
        // The organizer's browser is only told that Stripe refused: why is for the operator.
        opts.log?.("tickets.stripe_app.refused", {
          accountId,
          mode: account.mode,
          status: err.status,
          providerCode: err.code,
          providerMessage: err.message.slice(0, 500),
        });
        if (err.status >= 400 && err.status < 500) {
          throw new ServiceError("stripe_app_refused", 422, {
            ...(err.code ? { providerCode: err.code } : {}),
            ...(err.message ? { providerMessage: err.message.slice(0, 500) } : {}),
          });
        }
        throw new ServiceError("payment_provider_unavailable", 502);
      });
      if (tokens.livemode !== (account.mode === "live")) {
        throw new ServiceError("stripe_app_mode_mismatch", 422, { mode: account.mode });
      }
      let drop: (() => Promise<void>) | undefined;
      await runWrite(db, ctx, "credentials:manage", async (w) => {
        await requireAccount(w.tx, accountId);
        const row = await credentialRow(w.tx, accountId, true);
        const before = row ? openRow(box, ctx.orgId, accountId, row) : null;
        if (row?.webhook_endpoint_id && before) {
          const endpointId = row.webhook_endpoint_id;
          drop = () => dropEndpoint(account, before.restrictedKey, endpointId);
        }
        await storeApp(w.tx, ctx, accountId, tokens);
        w.audit({
          action: "payment_account_credentials.update",
          entityType: "payment_account",
          entityId: accountId,
          summary: { connection: "app", stripeAccountId: tokens.stripeAccountId },
        });
      });
      await drop?.();
      return { accountId };
    },

    async setupWebhook(ctx, accountId) {
      // Read with nothing held: Stripe is called between the read and the write.
      const start = await runRead(
        db,
        ctx,
        async (tx) => {
          const account = await requireAccount(tx, accountId);
          const row = await credentialRow(tx, accountId);
          if (!row || row.connection === "app") {
            throw new ServiceError("restricted_key_missing", 409, { field: "restrictedKey" });
          }
          const opened = openRow(box, ctx.orgId, accountId, row);
          if (!opened) throw new ServiceError("credentials_unreadable", 409);
          return { account, row, key: opened.restrictedKey };
        },
        "credentials:manage",
      );
      const { account, row } = start;
      const provider = providerOf(account);
      const key: PaymentKey = { apiKey: start.key };
      const url = webhookUrl(accountId);

      const listed = await provider
        .listWebhookEndpoints(key)
        .catch((err: unknown) => webhookError(err, "webhook_endpoints_read"));
      const ours = row.webhook === "automatic" ? row.webhook_endpoint_id : null;
      const foreign = listed.find(
        (e) => e.id !== ours && e.url.replace(/\/+$/, "") === url.replace(/\/+$/, ""),
      );
      if (foreign) {
        // Stripe never answers an existing endpoint's secret: only one made now can be used.
        throw new ServiceError("webhook_exists", 409, { endpointId: foreign.id });
      }
      // The endpoint made before, wherever it sends now (the install's address may have changed).
      if (ours && listed.some((e) => e.id === ours)) {
        await provider
          .deleteWebhookEndpoint(key, ours)
          .catch((err: unknown) => webhookError(err, "webhook_endpoints_write"));
      }
      const made = await provider
        .createWebhookEndpoint(key, {
          url,
          events: REQUIRED_WEBHOOK_EVENTS,
          description: `openodeon: payment account ${account.name} (${accountId})`,
        })
        .catch((err: unknown) => webhookError(err, "webhook_endpoints_write"));

      try {
        return await runWrite(db, ctx, "credentials:manage", async (w) => {
          await requireAccount(w.tx, accountId);
          const now = await credentialRow(w.tx, accountId, true);
          if (!now || now.sealed !== row.sealed) {
            // Changed meanwhile (another setup, a new key, a removal): this endpoint is not kept.
            throw new ServiceError("credentials_changed", 409);
          }
          await store(
            w.tx,
            ctx,
            accountId,
            { restrictedKey: start.key, webhookSecret: made.secret },
            { setup: "automatic", endpointId: made.id },
          );
          w.audit({
            action: "payment_account_webhook.create",
            entityType: "payment_account",
            entityId: accountId,
            summary: {
              webhookEndpointId: made.id,
              url,
              ...(ours ? { replaced: ours } : {}),
            },
          });
          return view(w.tx, accountId);
        });
      } catch (err) {
        await dropEndpoint(account, start.key, made.id);
        throw err;
      }
    },

    async removeWebhook(ctx, accountId) {
      let drop: (() => Promise<void>) | undefined;
      const out = await runWrite(db, ctx, "credentials:manage", async (w) => {
        const account = await requireAccount(w.tx, accountId);
        const row = await credentialRow(w.tx, accountId, true);
        if (!row?.webhook) throw new ServiceError("not_found", 404);
        const opened = openRow(box, ctx.orgId, accountId, row);
        if (!opened) throw new ServiceError("credentials_unreadable", 409);
        await store(w.tx, ctx, accountId, { restrictedKey: opened.restrictedKey }, { setup: null });
        if (row.webhook_endpoint_id) {
          const endpointId = row.webhook_endpoint_id;
          drop = () => dropEndpoint(account, opened.restrictedKey, endpointId);
        }
        w.audit({
          action: "payment_account_webhook.delete",
          entityType: "payment_account",
          entityId: accountId,
          summary: {
            webhook: row.webhook,
            ...(row.webhook_endpoint_id ? { webhookEndpointId: row.webhook_endpoint_id } : {}),
          },
        });
        return view(w.tx, accountId);
      });
      await drop?.();
      return out;
    },

    async verify(ctx, accountId) {
      // The credentials are read in a transaction of their own: the provider is called after it.
      const { account, row, key } = await runRead(
        db,
        ctx,
        async (tx) => {
          const account = await requireAccount(tx, accountId);
          const row = await credentialRow(tx, accountId);
          if (!row) throw new ServiceError("payment_account_not_connected", 409);
          if (row.connection === "app") return { account, row, key: null };
          const opened = openRow(box, ctx.orgId, accountId, row);
          if (!opened) throw new ServiceError("credentials_unreadable", 409);
          return { account, row, key: opened.restrictedKey };
        },
        "tickets:write",
      );
      const record = (ok: boolean, where: ReturnType<typeof sql>) =>
        // When and whether it passed, for the credentials it checked: not audited, as reads are
        // not.
        runWrite(db, ctx, "tickets:write", async (w) => {
          await w.tx.execute(sql`UPDATE payment_account_credentials
            SET checked_at = now(), check_ok = ${ok}
            WHERE payment_account_id = ${accountId} AND ${where}`);
        });
      if (key === null) {
        const expect = { mode: account.mode, webhookUrl: stripeAppWebhookUrl(opts.baseUrl) };
        // A token Stripe no longer refreshes is an access it refuses; its silence tells nothing.
        const token = await freshAppToken(db, box, opts.providers, ctx.orgId, accountId, now).catch(
          (err: unknown) => {
            if (!(err instanceof PaymentProviderError)) throw err;
            if (err.status >= 400 && err.status < 500) return null;
            throw new ServiceError("payment_provider_unavailable", 502);
          },
        );
        const result: PaymentConnection =
          token === null
            ? {
                ok: false,
                problems: ["key_invalid"],
                notes: [],
                livemode: null,
                webhook: { url: expect.webhookUrl, found: false, missingEvents: [] },
                permissions: { missing: [], unchecked: [], webhookWrite: null },
              }
            : await providerOf(account).verifyConnection(
                { apiKey: token },
                { ...expect, webhook: null, app: true },
              );
        await record(result.ok, sql`stripe_account_id = ${row.stripe_account_id}`);
        return result;
      }
      const checked = await providerOf(account).verifyConnection(
        { apiKey: key },
        {
          mode: account.mode,
          webhookUrl: webhookUrl(accountId),
          webhook: row.webhook,
          ...(row.webhook_endpoint_id ? { endpointId: row.webhook_endpoint_id } : {}),
        },
      );
      const result = notPublicWebhook(checked, row.webhook, account.mode);
      await record(result.ok, sql`sealed = ${row.sealed}`);
      return result;
    },
  };
}

/**
 * A manual webhook on an address Stripe cannot reach (a local install testing through `stripe
 * listen`): no endpoint lists it, which is expected, so `webhook_missing` is a note,
 * `webhook_not_public`, and not a problem.
 */
export function notPublicWebhook(
  result: PaymentConnection,
  webhook: "automatic" | "manual" | null,
  mode: "live" | "test",
): PaymentConnection {
  if (
    webhook !== "manual" ||
    !result.problems.includes("webhook_missing") ||
    !webhookAddressProblem(result.webhook.url, mode)
  ) {
    return result;
  }
  const problems = result.problems.filter((p) => p !== "webhook_missing");
  return {
    ...result,
    ok: problems.length === 0,
    problems,
    notes: [...result.notes, "webhook_not_public"],
  };
}
