import {
  createSharedWindowLimiter,
  memberRoom,
  RateLimitUnavailable,
  rolePermissions,
  ROLE_ALIASES,
  ROLES,
  SUPPORT_ROLE,
  type Keyring,
  type SharedWindowLimiter,
  type WindowDecision,
} from "@openodeon/core";
import { createDb } from "@openodeon/db";
import { localeTag } from "@openodeon/schema";
import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getIP, isAPIError } from "better-auth/api";
import type { Context } from "hono";
import { emailOTP, organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";
import type pg from "pg";
import { authAuditHooks } from "./auth-audit.ts";
import { clientAddress } from "./client-address.ts";
import type { Logger } from "./log.ts";
import { oauthPlugin } from "./mcp/oauth.ts";
import { signInLocale, type SendSignInCode } from "./mail.ts";

/** camelCase field name to the snake_case column used in the SQL migrations. */
function snake<const K extends string>(...names: K[]): Record<K, string> {
  return Object.fromEntries(
    names.map((n) => [n, n.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())]),
  ) as Record<K, string>;
}

/**
 * Better Auth's organization roles, derived from the permission matrix in @openodeon/core:
 * `members:manage` grants managing members and invitations, and `settings:manage` updating the
 * organization. No role may delete it: Better Auth's organization delete is off, and only the
 * operator deletes an organization. Content permissions are checked by the services, not by
 * Better Auth. Roles are stored as text in `members.role`, so they need no migration.
 */
const ac = createAccessControl(defaultStatements);

function betterAuthRole(role: string) {
  const perms = rolePermissions(role);
  const members = perms.has("members:manage");
  return ac.newRole({
    organization: perms.has("settings:manage") ? ["update"] : [],
    member: members ? ["create", "update", "delete"] : [],
    invitation: members ? ["create", "cancel"] : [],
    team: [],
    ac: ["read"],
  });
}

const roles = Object.fromEntries(
  [...ROLES, ...Object.keys(ROLE_ALIASES), SUPPORT_ROLE].map((r) => [r, betterAuthRole(r)]),
);

const isSupport = (role: string | undefined) =>
  (role ?? "").split(",").some((r) => r.trim() === SUPPORT_ROLE);

/**
 * Support access is granted by the operator only, time-boxed: no invitation,
 * member or role change through Better Auth may give the role or change a support membership's.
 */
function supportRoleRefused() {
  return new APIError("FORBIDDEN", {
    code: "support_role",
    message: "Support access is granted by the operator only",
  });
}

/**
 * Codes sent and failed checks per email address, and per client address, in `SIGN_IN_WINDOW_MS`.
 * The per-email limit has a cost: anyone who asks for an address's codes five times keeps its
 * owner from signing in until the window ends. Guessing a six-digit code unhindered is worse.
 */
export const SIGN_IN_EMAIL_LIMIT = 5;
export const SIGN_IN_ADDRESS_LIMIT = 20;
export const SIGN_IN_WINDOW_MS = 15 * 60_000;

/**
 * Limits on sign-in codes, in Postgres (`createSharedWindowLimiter`), so every server process
 * counts against the same windows: codes sent and failed checks, per email address and per client
 * address. Better Auth's hooks apply them (`signInLimitPlugin`), so HTTP calls under /api/auth and
 * in-process calls (the OAuth sign-in page) count against the same keys. A check takes its slot
 * before the code is compared, in one statement, so concurrent checks never pass the limit
 * together; a check that does not fail gives it back. A refusal is 429 `rate_limited` with
 * `Retry-After`. When the limiter's query fails the call is refused with 503.
 */
interface SignInLimits {
  /** Counts a code sent. */
  send(key: SignInKey): Promise<WindowDecision>;
  /** Counts a check as failed before it runs; a refused one is given back at once. */
  reserve(key: SignInKey): Promise<WindowDecision>;
  /** Gives back a reserved check that did not fail. */
  release(key: SignInKey): Promise<void>;
}

/** The email address or the client address a count is for. */
type SignInKey = { email: string } | { address: string };

const SEND_PATH = "/email-otp/send-verification-otp";
/** Paths that check a code: signing in, and checking one without signing in. */
const CHECK_PATHS = new Set(["/sign-in/email-otp", "/email-otp/check-verification-otp"]);

function createSignInLimits(limiter: SharedWindowLimiter): SignInLimits {
  const id = (k: SignInKey) =>
    "email" in k ? `e ${k.email.trim().toLowerCase()}` : `a ${k.address}`;
  const limit = (k: SignInKey) => ("email" in k ? SIGN_IN_EMAIL_LIMIT : SIGN_IN_ADDRESS_LIMIT);
  const failed = (k: SignInKey) => `sign-in failed ${id(k)}`;
  return {
    send: (k) => limiter.hit(`sign-in send ${id(k)}`, limit(k), SIGN_IN_WINDOW_MS),
    reserve: async (k) => {
      const d = await limiter.hit(failed(k), limit(k), SIGN_IN_WINDOW_MS);
      if (!d.ok) await limiter.release(failed(k));
      return d;
    },
    release: (k) => limiter.release(failed(k)),
  };
}

/**
 * Better Auth's own limiter (per client address and path, all of /api/auth over HTTP) on the same
 * table. The sign-in paths are left to `SignInLimits`, which also sees in-process calls. Better
 * Auth's in-memory storage counts per process, and its `database` storage needs a table of its
 * own shape, so it gets this one, whose `consume` is one atomic statement.
 */
function rateLimitStorage(limiter: SharedWindowLimiter) {
  return {
    consume: async (key: string, rule: { window: number; max: number }) => {
      const d = await limiter.hit(`better-auth ${key}`, rule.max, rule.window * 1000);
      return d.ok
        ? { allowed: true, retryAfter: null }
        : { allowed: false, retryAfter: d.retryAfter };
    },
  };
}

function signInRefused(retryAfter: number) {
  return new APIError(
    "TOO_MANY_REQUESTS",
    { code: "rate_limited", message: "Too many sign-in attempts", retryAfter },
    { "retry-after": String(retryAfter) },
  );
}

/**
 * Headers for a call to Better Auth: `X-Forwarded-For` holds the one client address
 * `clientAddress` found, or is absent. Better Auth's limiter, its sessions and `SignInLimits` read
 * the address from it.
 */
export function authHeaders(c: Context): Headers {
  const headers = new Headers(c.req.raw.headers);
  const address = clientAddress(c);
  if (address) headers.set("x-forwarded-for", address);
  else headers.delete("x-forwarded-for");
  return headers;
}

/** `SignInLimits` as Better Auth hooks: they see HTTP and in-process calls alike. */
function signInLimitPlugin(limits: SignInLimits | null, log: Logger | undefined) {
  const keysOf = (
    ctx: { body?: unknown; headers?: Headers; request?: Request },
    options: BetterAuthOptions,
  ) => {
    const keys: SignInKey[] = [];
    const headers = ctx.request ?? ctx.headers;
    const address = headers ? getIP(headers, options) : null;
    if (address) keys.push({ address });
    const email = (ctx.body as { email?: unknown } | undefined)?.email;
    if (typeof email === "string" && email) keys.push({ email });
    return keys;
  };
  /** Runs `f`; a limiter that cannot answer refuses the call with 503. */
  const guarded = async <T>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      if (!(e instanceof RateLimitUnavailable)) throw e;
      log?.error("auth.rate_limit_unavailable", { error: String(e.cause) });
      throw new APIError("SERVICE_UNAVAILABLE", {
        code: "database_unavailable",
        message: "Sign-in is unavailable, try again later",
      });
    }
  };
  const isCheck = (path: string | undefined) => CHECK_PATHS.has(path ?? "");
  return {
    id: "odeon-sign-in-limits",
    hooks: {
      before: [
        {
          matcher: (ctx) => limits !== null && (ctx.path === SEND_PATH || isCheck(ctx.path)),
          handler: createAuthMiddleware(async (ctx) => {
            if (!limits) return;
            const keys = keysOf(ctx, ctx.context.options);
            if (ctx.path === SEND_PATH) {
              await guarded(async () => {
                for (const key of keys) {
                  const d = await limits.send(key);
                  if (!d.ok) throw signInRefused(d.retryAfter);
                }
              });
              return;
            }
            const taken: SignInKey[] = [];
            try {
              await guarded(async () => {
                for (const key of keys) {
                  const d = await limits.reserve(key);
                  if (!d.ok) throw signInRefused(d.retryAfter);
                  taken.push(key);
                }
              });
            } catch (e) {
              await Promise.all(taken.map((k) => limits.release(k).catch(() => {})));
              throw e;
            }
          }),
        },
      ],
      after: [
        {
          matcher: (ctx) => limits !== null && isCheck(ctx.path),
          handler: createAuthMiddleware(async (ctx) => {
            // A failed check keeps its slot; a refused one took none, or gave it back.
            if (!limits || isAPIError(ctx.context.returned)) return;
            await guarded(async () => {
              for (const key of keysOf(ctx, ctx.context.options)) await limits.release(key);
            });
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

/**
 * Whether an address without an account may sign in, which makes its account: only while an
 * invitation to it is open. Everyone else who signs in has an account already: instance admins
 * get theirs from `odeon admin add`, an organization's first owner from the operator.
 */
async function invited(pool: pg.Pool, email: string): Promise<boolean> {
  const r = await pool.query(
    `SELECT 1 FROM invitations
     WHERE lower(email) = lower($1) AND status = 'pending' AND expires_at > now() LIMIT 1`,
    [email],
  );
  return r.rowCount === 1;
}

export interface AuthOptions {
  pool: pg.Pool;
  baseUrl: string;
  secret: string;
  /**
   * The install's secrets keyring (`ODEON_SECRETS_KEY`, `ODEON_SECRETS_KEY_PREVIOUS`): seals the
   * secrets of OAuth clients, which must outlive a rotation of `secret`.
   */
  secrets: Keyring;
  trustedOrigins: string[];
  sendSignInCode: SendSignInCode;
  /** Where a failure to audit an auth change is logged. */
  log?: Logger;
  /**
   * The rate limits of /api/auth and of sign-in (`SignInLimits`), in Postgres. Default: on.
   */
  signInLimits?: boolean;
}

/**
 * Better Auth's own caps (100 members, 100 open invitations by default) are lifted: the
 * organization's `members` limit is the only one, and absent means none.
 */
const BETTER_AUTH_CAP = 1_000_000;

/** The refusal past `members`, as Better Auth answers (`{ code, message }`) with the limit named. */
function membersLimitReached() {
  return new APIError("FORBIDDEN", {
    code: "limit_reached",
    message: "The organization has reached its members limit",
    limit: "members",
  });
}

/**
 * The session cookie's name over https: `__Host-` makes the browser keep it only with `Secure`,
 * `Path=/` and no `Domain`, so no other host or path can set or shadow it.
 */
export const SESSION_COOKIE = "__Host-odeon_session";
/** Its name over plain http (development), where browsers refuse a `__Host-` cookie. */
export const SESSION_COOKIE_HTTP = "odeon_session";

/**
 * Better Auth's cookie settings for a server at `baseUrl`. Better Auth would prefix a secure
 * cookie with `__Secure-`; these names carry `__Host-` instead, so its own prefix is off and
 * `Secure` is set here.
 */
export function authCookies(baseUrl: string) {
  const https = new URL(baseUrl).protocol === "https:";
  return {
    useSecureCookies: false,
    cookiePrefix: https ? "__Host-odeon" : "odeon",
    cookies: { session_token: { name: https ? SESSION_COOKIE : SESSION_COOKIE_HTTP } },
    defaultCookieAttributes: https ? { secure: true, path: "/" } : {},
  };
}

/**
 * Better Auth on the app role's pool. Table and column names match the schema (packages/db/migrations):
 * plural snake_case tables, and `auth_sessions` so the login session table is never confused with the
 * event `sessions` table. Better Auth never creates or alters tables here: migrations own the schema.
 */
export function createAuth(o: AuthOptions) {
  const db = createDb(o.pool);
  const limited = o.signInLimits ?? true;
  const limiter = createSharedWindowLimiter({ db, secret: o.secret });
  const auth = betterAuth({
    baseURL: o.baseUrl,
    basePath: "/api/auth",
    secret: o.secret,
    trustedOrigins: o.trustedOrigins,
    database: o.pool,
    telemetry: { enabled: false },
    advanced: authCookies(o.baseUrl),
    rateLimit: {
      enabled: limited,
      customStorage: rateLimitStorage(limiter),
      // `SignInLimits` counts these, on HTTP and in-process calls alike.
      customRules: Object.fromEntries([SEND_PATH, ...CHECK_PATHS].map((p) => [p, false])),
    },
    // Sign-ins, organization, member and invitation changes go to the audit log.
    hooks: authAuditHooks(o.pool, o.log),
    // No open sign-up: an account is made only for an invited address (`invited`). Every way
    // Better Auth makes one passes here, so a guessed code makes none either.
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (!(await invited(o.pool, user.email))) {
              throw new APIError("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid OTP" });
            }
          },
        },
      },
    },
    user: {
      modelName: "users",
      fields: snake("emailVerified", "createdAt", "updatedAt"),
      // The admin language, separate from the event's content locales. Set with
      // /api/auth/update-user, read back with the session and GET /v1/me.
      additionalFields: {
        adminLocale: {
          type: "string",
          required: false,
          input: true,
          fieldName: "admin_locale",
          validator: { input: localeTag },
        },
      },
    },
    session: {
      modelName: "auth_sessions",
      fields: snake("expiresAt", "createdAt", "updatedAt", "ipAddress", "userAgent", "userId"),
    },
    account: {
      modelName: "accounts",
      fields: snake(
        "accountId",
        "providerId",
        "userId",
        "accessToken",
        "refreshToken",
        "idToken",
        "accessTokenExpiresAt",
        "refreshTokenExpiresAt",
        "createdAt",
        "updatedAt",
      ),
    },
    verification: {
      modelName: "verifications",
      fields: snake("expiresAt", "createdAt", "updatedAt"),
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 5,
        // Only a hash is stored: the database never holds a code that signs someone in.
        storeOTP: "hashed",
        // In the account's admin language, or the browser's for an address without one. A code
        // of another type signs nobody in and no screen takes it, so it is not mailed.
        // An address that may not sign in (`maySignIn`) is sent nothing, and the call answers
        // as for any other: it does not tell which addresses have an account.
        sendVerificationOTP: async (msg, ctx) => {
          if (msg.type !== "sign-in") return;
          const r = await o.pool.query<{ admin_locale: string | null }>(
            "SELECT admin_locale FROM users WHERE email = $1",
            [msg.email],
          );
          if (r.rowCount === 0 && !(await invited(o.pool, msg.email))) return;
          const locale = signInLocale(
            r.rows[0]?.admin_locale,
            ctx?.request?.headers.get("accept-language") ?? "",
          );
          await o.sendSignInCode({ ...msg, locale });
        },
      }),
      organization({
        ac,
        roles,
        // Only instance admins (instance_admins, added by `odeon init`) may create organizations.
        allowUserToCreateOrganization: async (user) => {
          const r = await o.pool.query("SELECT 1 FROM instance_admins WHERE user_id = $1", [
            user.id,
          ]);
          return r.rowCount === 1;
        },
        // An organization is deleted by the operator alone (`instance.deleteOrganization`), which
        // suspends it and exports it first: Better Auth's own delete answers 404.
        disableOrganizationDeletion: true,
        membershipLimit: BETTER_AUTH_CAP,
        invitationLimit: BETTER_AUTH_CAP,
        // The members limit (members plus open invitations), on every way into an organization
        // Better Auth offers: an invitation, and a member added directly. Accepting an invitation
        // adds nothing: it was counted when it was made. The operator's owner invitations
        // are written by the organization service, not here, and are never refused.
        organizationHooks: {
          beforeCreateInvitation: async ({ invitation }) => {
            if (isSupport(invitation.role)) throw supportRoleRefused();
            if (!(await memberRoom(db, invitation.organizationId, null))) {
              throw membersLimitReached();
            }
          },
          beforeAddMember: async ({ member, user }) => {
            if (isSupport(member.role)) throw supportRoleRefused();
            if (!(await memberRoom(db, member.organizationId, user.email ?? null))) {
              throw membersLimitReached();
            }
          },
          beforeUpdateMemberRole: async ({ member, newRole }) => {
            if (isSupport(newRole) || isSupport(member.role)) throw supportRoleRefused();
          },
        },
        schema: {
          session: { fields: snake("activeOrganizationId") },
          organization: { modelName: "organizations", fields: snake("createdAt") },
          member: {
            modelName: "members",
            fields: snake("organizationId", "userId", "createdAt"),
            // When a support access membership ends; the admin shows it.
            additionalFields: {
              supportExpiresAt: {
                type: "date",
                required: false,
                input: false,
                fieldName: "support_expires_at",
              },
            },
          },
          invitation: {
            modelName: "invitations",
            fields: snake("organizationId", "expiresAt", "createdAt", "inviterId"),
          },
        },
      }),
      // OAuth 2.1 provider for MCP and API clients. Its endpoints answer
      // 404 while MCP is off (mcp/index.ts gates them).
      oauthPlugin({ baseUrl: o.baseUrl, secrets: o.secrets }),
      signInLimitPlugin(limited ? createSignInLimits(limiter) : null, o.log),
    ],
  });
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
