import { isIP } from "node:net";
import {
  createKeyring,
  SECRETS_KEY_MIN_LENGTH,
  type Keyring,
  type StripeAppConfig,
} from "@openodeon/core";
import { logoDevTokenSchema } from "@openodeon/schema";
import { z, ZodError } from "zod";
import { DEFAULT_TRUSTED_PROXIES, trustedProxyList } from "./client-address.ts";
import type { Logger } from "./log.ts";

/**
 * How long a computed feed response is served again at most. A change of its feed drops it at
 * once; this bounds what no change announces (a suspension, a deleted edition, the event's
 * locales).
 */
const FEED_CACHE_TTL_MS = 30_000;

const optional = z
  .string()
  .optional()
  .transform((v) => (v === "" ? undefined : v));

const list = (v: string) =>
  v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** A comma-separated list of IP addresses of one family. */
const addresses = (family: 4 | 6) =>
  z
    .string()
    .optional()
    .transform((v) => list(v ?? ""))
    .refine((all) => all.every((a) => isIP(a) === family), `must list IPv${family} addresses`);

const env = z
  .object({
    ODEON_CONFIG_VERSION: z.literal("1"),
    ODEON_DATABASE_URL: z.string().min(1),
    // The database itself, when ODEON_DATABASE_URL is a transaction pooler (PgBouncer) in front of
    // it: the one connection per process that listens for notifications goes there, everything
    // else through the pooler. Unset, or the same address: there is no pooler.
    ODEON_DATABASE_DIRECT_URL: optional,
    // The request pool: connections the API holds at most, and how long one statement of a request
    // may run before Postgres cancels it. Jobs and /readyz have pools of their own.
    ODEON_DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(1000).default(10),
    ODEON_DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1).default(30_000),
    // How many server tasks the install runs side by side: each divides its share of ticketing's
    // concurrent order creations per event by it, so the database sees the same number of
    // waiters on a hot pool of stock however many tasks there are.
    ODEON_SERVER_TASKS: z.coerce.number().int().min(1).max(1000).default(1),
    ODEON_BASE_URL: z.url(),
    // Where media items' `url` and maps' `tilesUrl` are made: an origin that answers this
    // server's /v1/media-files/* and /v1/map-tiles/*, such as a CDN in front of it. Default:
    // ODEON_BASE_URL. An origin only: the admin and the site read the files at the same paths on
    // their own origins.
    ODEON_MEDIA_BASE_URL: optional.pipe(
      z
        .url({ protocol: /^https?$/ })
        .refine((u) => new URL(u).origin === u.replace(/\/$/, ""), "an origin, without a path")
        .optional(),
    ),
    ODEON_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    // Connections the kernel holds for the server before it accepts them. Linux caps it
    // at net.core.somaxconn; a full queue drops new connections, which clients retry after 1, 3,
    // 7, 15, 31 s.
    ODEON_LISTEN_BACKLOG: z.coerce.number().int().min(1).max(1_048_576).default(65_535),
    // Two secrets with different lifetimes (deploy/compose/README.md, "Secrets"). The auth secret
    // signs what is short-lived: rotating it signs everyone out and voids pending links and
    // challenges. The secrets key seals and signs what lasts (stored credentials, media URLs,
    // domain verification tokens); the keys it replaced stay in ODEON_SECRETS_KEY_PREVIOUS
    // (comma-separated, newest first) for as long as anything they made is still used.
    ODEON_AUTH_SECRET: z.string().min(32),
    ODEON_SECRETS_KEY: z.string().min(SECRETS_KEY_MIN_LENGTH),
    ODEON_SECRETS_KEY_PREVIOUS: z
      .string()
      .optional()
      .transform((v) => list(v ?? ""))
      .refine(
        (all) => all.every((k) => k.length >= SECRETS_KEY_MIN_LENGTH),
        `each key must be at least ${SECRETS_KEY_MIN_LENGTH} characters`,
      ),
    ODEON_TRUSTED_ORIGINS: optional,
    // The rate limits of /api/auth and of sign-in (auth.ts). `false` is for a test or development
    // install that signs the same address in many times.
    ODEON_SIGN_IN_LIMITS: z.enum(["true", "false"]).default("true"),
    ODEON_SMTP_URL: optional,
    ODEON_MAIL_FROM: optional,
    ODEON_FILES_DRIVER: z.enum(["local", "s3"]).default("local"),
    ODEON_FILES_DIR: z.string().default("./data/files"),
    // An upload is read into memory whole, a video included, so raising this raises what one
    // upload can hold in memory.
    ODEON_FILES_MAX_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(50 * 1024 * 1024),
    ODEON_S3_ENDPOINT: optional,
    ODEON_S3_REGION: z.string().default("us-east-1"),
    ODEON_S3_BUCKET: optional,
    ODEON_S3_ACCESS_KEY_ID: optional,
    ODEON_S3_SECRET_ACCESS_KEY: optional,
    ODEON_S3_FORCE_PATH_STYLE: z.enum(["true", "false"]).default("true"),
    // Rust core binding: napi (the image's native addon); wasm is a fallback when run from source.
    ODEON_CORE_BINDING: z.enum(["napi", "wasm"]).default("napi"),
    // Background jobs. The server runs the worker in-process unless this is false, for
    // setups that run `node apps/server/src/worker.ts` in a separate container instead.
    ODEON_WORKER_ENABLED: z.enum(["true", "false"]).default("true"),
    // Jobs run at once in each of the worker's two lanes, prompt and bulk. Two is the
    // smallest number that leaves a bulk slot free while one organization runs a long job, which
    // holds one slot at most. The worker's own queries hold up to n + 2 connections more.
    ODEON_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2),
    // Where the source of what this install runs is, for the native apps' source code offer
    // (LICENSE-APP-STORE): set it when the install runs modified code. Default: openodeon's
    // repository at the release's tag, or at the commit while unreleased (ODEON_COMMIT).
    ODEON_SOURCE_URL: optional.pipe(z.url().optional()),
    // The install's commercial license, a token openodeon signs (TRADEMARK.md). With
    // one that gives white_label, the operator may take the "Built with openodeon" attribution
    // off an organization. A token that does not verify or has ended gives nothing; the server
    // still starts, and says so in its log.
    ODEON_LICENSE: optional,
    ODEON_COMMIT: optional.pipe(
      z
        .string()
        .regex(/^[0-9a-f]{40}$/)
        .optional(),
    ),
    // Media variants, rendered in this process and kept in the file store.
    ODEON_MEDIA_RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2),
    // Visitors' countries on the website: the `user-country` CSV of ip-location-db, a
    // path on this host, read into memory on the first page view. Unset, no country is counted.
    ODEON_COUNTRY_DB: optional.pipe(z.string().min(1).optional()),
    // Streets on maps: a clustered PMTiles archive in the Protomaps basemap schema, an
    // https URL read with range requests or a path on this host. Unset, maps have no streets and
    // nothing is fetched from anyone.
    ODEON_MAP_TILES_SOURCE: optional.pipe(
      z
        .string()
        .refine((v) => !/^[a-z][a-z0-9+.-]*:\/\//i.test(v) || /^https:\/\//i.test(v), {
          message: "must be an https URL or a path",
        })
        .refine((v) => !/^https:\/\//i.test(v) || URL.canParse(v), { message: "invalid URL" })
        .optional(),
    ),
    // Build machines (build-wake.ts): the address the server posts to for each build that needs
    // one, the bearer token it sends, and the JSON body, in which `{platform}` becomes `ios` or
    // `android`. Unset, nothing is called and builds wait for an agent started by hand.
    ODEON_BUILD_HOOK_URL: optional.pipe(z.url({ protocol: /^https?$/ }).optional()),
    ODEON_BUILD_HOOK_TOKEN: optional.pipe(z.string().min(1).optional()),
    ODEON_BUILD_HOOK_BODY: optional.pipe(
      z
        .string()
        .refine(
          (v) => {
            try {
              JSON.parse(v.replaceAll("{platform}", "ios"));
              return true;
            } catch {
              return false;
            }
          },
          { message: "must be JSON once {platform} is replaced" },
        )
        .optional(),
    ),
    // CSV and ICS imports: the largest file read, and the most rows (or VEVENTs) in it.
    ODEON_IMPORT_MAX_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(10 * 1024 * 1024),
    ODEON_IMPORT_MAX_ROWS: z.coerce.number().int().positive().max(1_000_000).default(5000),
    // Live channel: SSE streams one process serves at most, and how long feed changes
    // of one scope and collection are gathered into one event.
    ODEON_LIVE_MAX_SUBSCRIBERS: z.coerce.number().int().min(0).default(10_000),
    ODEON_LIVE_DEBOUNCE_MS: z.coerce.number().int().min(0).max(60_000).default(1000),
    // Shared feed responses: identical feed reads in flight share one computation, and a
    // computed response is served again until its feed changes, for this many milliseconds at
    // most (default 30,000; 0 keeps none). `false` turns both off.
    ODEON_FEED_SHARE: z.enum(["true", "false"]).default("true"),
    ODEON_FEED_CACHE_TTL_MS: optional.pipe(
      z.coerce.number<string | undefined>().int().min(0).max(60_000).optional(),
    ),
    ODEON_FEED_CACHE_MAX_ENTRIES: z.coerce.number().int().min(1).default(1000),
    ODEON_FEED_CACHE_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(0)
      .default(64 * 1024 * 1024),
    // Website routing. With a base domain every event answers at {label}.{base domain}.
    // The addresses are what an organizer's A and AAAA records must hold, comma-separated; without
    // them a custom domain's records are compared with those of the event's platform hostname.
    ODEON_SITE_BASE_DOMAIN: optional.pipe(
      z
        .string()
        .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/)
        .optional(),
    ),
    // Where the website answers when an event has no hostname of its own (no base domain, no
    // custom domain): preview links are made on it.
    ODEON_SITE_URL: optional.pipe(z.url({ protocol: /^https?$/ }).optional()),
    ODEON_SITE_IPV4: optional.pipe(addresses(4)),
    ODEON_SITE_IPV6: optional.pipe(addresses(6)),
    // Proxies whose X-Forwarded-For is believed (client-address.ts), as addresses and CIDR ranges.
    // Default: loopback and the private ranges.
    ODEON_TRUSTED_PROXIES: optional.pipe(
      z
        .string()
        .optional()
        .transform((v) => (v === undefined ? DEFAULT_TRUSTED_PROXIES : list(v)))
        .refine((entries) => {
          try {
            trustedProxyList(entries);
            return true;
          } catch {
            return false;
          }
        }, "must list addresses or CIDR ranges"),
    ),
    // Website forms: leading zero bits a post's proof of work needs. 16 is about 65,000
    // hashes; each bit more doubles the work, for an install under attack.
    ODEON_FORMS_POW_BITS: z.coerce.number().int().min(16).max(24).default(16),
    // Devices and push: the proof of work of an app's registration, and how pushes go
    // out (`fake` sends nothing and needs no credentials).
    ODEON_DEVICES_POW_BITS: z.coerce.number().int().min(16).max(24).default(16),
    ODEON_PUSH_TRANSPORT: z.enum(["direct", "fake"]).default("direct"),
    // App links: whether a tap on an app link's App Store button is matched to the
    // app's first launch by the client's address. `false` stops it at once, without a new build:
    // taps are not recorded and the apps' claims get no link. The switch exists because Apple's
    // rule against fingerprinting names the network connection among the signals an app may not
    // use to identify a device. The match keeps no identifier and serves no advertising, and App
    // Review may still object.
    ODEON_APP_LINK_MATCHING: z.enum(["true", "false"]).default("true"),
    // Months a deleted organization's apps are sent to the install it moved to. At least the
    // apps' support window: an app built before the move keeps calling this install that long.
    ODEON_MOVED_MONTHS: z.coerce.number().int().min(24).max(120).default(24),
    // A logo.dev publishable key (`pk_…`). With it the website and the apps show the
    // logo of the site a web link leads to, which visitors' browsers and the apps load from
    // img.logo.dev. Unset: no logos, and nothing asks logo.dev for anything.
    ODEON_LOGO_DEV_TOKEN: optional.pipe(logoDevTokenSchema.optional()),
    // Session replay of the admin, for the operator to see where organizers struggle: a PostHog
    // project token (`phc_…`) and the address of its API (`https://eu.i.posthog.com`). Both or
    // none. With them the admin records the sessions of signed-in members, as they see them
    // except what they type into fields, and sends them to that PostHog. Unset: the admin loads no recorder and nothing
    // reaches PostHog.
    ODEON_REPLAY_POSTHOG_KEY: optional.pipe(
      z
        .string()
        .regex(/^phc_[A-Za-z0-9_-]{8,128}$/)
        .optional(),
    ),
    ODEON_REPLAY_POSTHOG_HOST: optional.pipe(z.url({ protocol: /^https$/ }).optional()),
    // The install's Stripe App (packages/core/src/tickets/stripe-app.ts), which connects a
    // payment account in one step. Per mode, all three or none: the app's install link of that
    // mode, an API key of the operator's Stripe account that exchanges tokens, and the signing
    // secret of the operator's webhook endpoint that listens to connected accounts and sends to
    // {ODEON_BASE_URL}/v1/webhooks/stripe-app. Unset: accounts connect with a restricted key.
    ODEON_STRIPE_APP_INSTALL_URL: optional.pipe(z.url().optional()),
    ODEON_STRIPE_APP_SECRET_KEY: optional.pipe(
      z
        .string()
        .regex(/^[sr]k_live_/)
        .optional(),
    ),
    ODEON_STRIPE_APP_WEBHOOK_SECRET: optional.pipe(z.string().startsWith("whsec_").optional()),
    ODEON_STRIPE_APP_TEST_INSTALL_URL: optional.pipe(z.url().optional()),
    ODEON_STRIPE_APP_TEST_SECRET_KEY: optional.pipe(
      z
        .string()
        .regex(/^[sr]k_test_/)
        .optional(),
    ),
    ODEON_STRIPE_APP_TEST_WEBHOOK_SECRET: optional.pipe(z.string().startsWith("whsec_").optional()),
  })
  .superRefine((e, ctx) => {
    for (const prefix of ["ODEON_STRIPE_APP", "ODEON_STRIPE_APP_TEST"] as const) {
      const keys = [
        `${prefix}_INSTALL_URL`,
        `${prefix}_SECRET_KEY`,
        `${prefix}_WEBHOOK_SECRET`,
      ] as const;
      if (keys.some((k) => e[k]) && !keys.every((k) => e[k])) {
        for (const k of keys.filter((k) => !e[k])) {
          ctx.addIssue({
            code: "custom",
            path: [k],
            message: `required with the other ${prefix}_ settings`,
          });
        }
      }
    }
    for (const [set, other] of [
      ["ODEON_REPLAY_POSTHOG_KEY", "ODEON_REPLAY_POSTHOG_HOST"],
      ["ODEON_REPLAY_POSTHOG_HOST", "ODEON_REPLAY_POSTHOG_KEY"],
      ["ODEON_BUILD_HOOK_TOKEN", "ODEON_BUILD_HOOK_URL"],
      ["ODEON_BUILD_HOOK_BODY", "ODEON_BUILD_HOOK_URL"],
    ] as const) {
      if (e[set] && !e[other]) {
        ctx.addIssue({ code: "custom", path: [other], message: `required with ${set}` });
      }
    }
    // One secret in both places would make rotating the auth secret rotate the secrets key too.
    if (e.ODEON_SECRETS_KEY === e.ODEON_AUTH_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["ODEON_SECRETS_KEY"],
        message: "must differ from ODEON_AUTH_SECRET",
      });
    }
    if (e.ODEON_SECRETS_KEY_PREVIOUS.includes(e.ODEON_AUTH_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["ODEON_SECRETS_KEY_PREVIOUS"],
        message: "must not hold ODEON_AUTH_SECRET",
      });
    }
    if (e.ODEON_SMTP_URL && !e.ODEON_MAIL_FROM) {
      ctx.addIssue({
        code: "custom",
        path: ["ODEON_MAIL_FROM"],
        message: "required with ODEON_SMTP_URL",
      });
    }
    if (e.ODEON_FILES_DRIVER === "s3") {
      for (const k of [
        "ODEON_S3_ENDPOINT",
        "ODEON_S3_BUCKET",
        "ODEON_S3_ACCESS_KEY_ID",
        "ODEON_S3_SECRET_ACCESS_KEY",
      ] as const) {
        if (!e[k])
          ctx.addIssue({
            code: "custom",
            path: [k],
            message: "required when ODEON_FILES_DRIVER=s3",
          });
      }
    }
  });

export interface Config {
  databaseUrl: string;
  /** The database itself: `databaseUrl` unless that is a pooler in front of it. */
  databaseDirectUrl: string;
  /**
   * The request pool's size and statement timeout. `pooled`: `databaseUrl` is a transaction
   * pooler (pools.ts).
   */
  database: { poolSize: number; statementTimeoutMs: number; pooled: boolean };
  /** How many server tasks run side by side (`ODEON_SERVER_TASKS`). */
  serverTasks: number;
  baseUrl: string;
  port: number;
  /** Listen backlog asked of the kernel, which caps it at net.core.somaxconn. */
  listenBacklog: number;
  authSecret: string;
  trustedOrigins: string[];
  coreBinding: "napi" | "wasm";
  worker: { enabled: boolean; concurrency: number };
  media: {
    /** Where media and map tile URLs are made (`ODEON_MEDIA_BASE_URL`, else `baseUrl`). */
    baseUrl: string;
    concurrency: number;
  };
  imports: { maxBytes: number; maxRows: number };
  /** The website visitors' country database, a path; null without one. */
  countryDb: string | null;
  /** Map tiles: the source maps' tile files are cut from, null without one. */
  mapTiles: { source: string | null };
  /** What starts a build machine (`ODEON_BUILD_HOOK_*`), null when nothing does. */
  buildHook: { url: string; token: string | null; body: string | null } | null;
  /** `ODEON_LICENSE`: the install's commercial license token, unchecked. */
  license: string | undefined;
  live: { maxSubscribers: number; debounceMs: number };
  /** Shared feed responses; null when turned off. */
  feedCache: { ttlMs: number; maxEntries: number; maxBytes: number } | null;
  /** Website routing: the base domain of platform hostnames and the install's addresses. */
  site: { baseDomain: string | null; url: string | null; ipv4: string[]; ipv6: string[] };
  /** Proxies whose `X-Forwarded-For` is believed, as addresses and CIDR ranges. */
  trustedProxies: string[];
  /** The rate limits of /api/auth and of sign-in. */
  signInLimits: boolean;
  mail: { kind: "log" } | { kind: "smtp"; url: string; from: string };
  forms: { powBits: number };
  /**
   * `ODEON_SECRETS_KEY` and `ODEON_SECRETS_KEY_PREVIOUS`: seal stored credentials, sign media
   * URLs and domain verification tokens, and key the visitor and tap hashes.
   */
  secrets: Keyring;
  /** Devices and push. */
  push: { powBits: number; transport: "direct" | "fake" };
  /** App links: whether App Store taps are matched to first launches. */
  appLinks: { matching: boolean };
  /** Months a deleted organization's apps are sent to where it moved. */
  movedMonths: number;
  /** Logos beside web links: the install's logo.dev publishable key, null without one. */
  logoDevToken: string | null;
  /** Session replay of the admin: the PostHog project it is sent to, null without one. */
  replay: ReplayConfig | null;
  /** The install's Stripe App, per mode it is set for; null without one. */
  stripeApp: StripeAppConfig | null;
  files:
    | { driver: "local"; dir: string; maxBytes: number }
    | {
        driver: "s3";
        maxBytes: number;
        endpoint: string;
        region: string;
        bucket: string;
        accessKeyId: string;
        secretAccessKey: string;
        forcePathStyle: boolean;
      };
}

/** Reads and validates the server's environment. Throws a ZodError listing every bad variable. */
function stripeAppOf(e: z.infer<typeof env>): StripeAppConfig | null {
  const live = e.ODEON_STRIPE_APP_INSTALL_URL && {
    installUrl: e.ODEON_STRIPE_APP_INSTALL_URL,
    secretKey: e.ODEON_STRIPE_APP_SECRET_KEY!,
    webhookSecret: e.ODEON_STRIPE_APP_WEBHOOK_SECRET!,
  };
  const test = e.ODEON_STRIPE_APP_TEST_INSTALL_URL && {
    installUrl: e.ODEON_STRIPE_APP_TEST_INSTALL_URL,
    secretKey: e.ODEON_STRIPE_APP_TEST_SECRET_KEY!,
    webhookSecret: e.ODEON_STRIPE_APP_TEST_WEBHOOK_SECRET!,
  };
  if (!live && !test) return null;
  return { ...(live ? { live } : {}), ...(test ? { test } : {}) };
}

export interface ReplayConfig {
  /** The PostHog project token. Public: the admin sends it with every recording. */
  key: string;
  /** The origin of PostHog's API. */
  host: string;
  /** The origins the admin connects to: the API's and the one the project's settings come from. */
  origins: string[];
}

function replayOf(key: string, hostUrl: string): ReplayConfig {
  const host = new URL(hostUrl).origin;
  // PostHog Cloud serves a project's settings from a host beside the API's.
  const cloud = /^https:\/\/(us|eu)\.i\.posthog\.com$/.exec(host);
  return {
    key,
    host,
    origins: cloud ? [host, `https://${cloud[1]}-assets.i.posthog.com`] : [host],
  };
}

export function loadConfig(source: Record<string, string | undefined> = process.env): Config {
  const e = env.parse(source);
  return {
    databaseUrl: e.ODEON_DATABASE_URL,
    databaseDirectUrl: e.ODEON_DATABASE_DIRECT_URL ?? e.ODEON_DATABASE_URL,
    database: {
      poolSize: e.ODEON_DATABASE_POOL_SIZE,
      statementTimeoutMs: e.ODEON_DATABASE_STATEMENT_TIMEOUT_MS,
      pooled:
        e.ODEON_DATABASE_DIRECT_URL !== undefined &&
        e.ODEON_DATABASE_DIRECT_URL !== e.ODEON_DATABASE_URL,
    },
    serverTasks: e.ODEON_SERVER_TASKS,
    baseUrl: e.ODEON_BASE_URL,
    port: e.ODEON_PORT,
    listenBacklog: e.ODEON_LISTEN_BACKLOG,
    authSecret: e.ODEON_AUTH_SECRET,
    trustedOrigins: list(e.ODEON_TRUSTED_ORIGINS ?? ""),
    coreBinding: e.ODEON_CORE_BINDING,
    worker: {
      enabled: e.ODEON_WORKER_ENABLED === "true",
      concurrency: e.ODEON_WORKER_CONCURRENCY,
    },
    media: {
      baseUrl: e.ODEON_MEDIA_BASE_URL ?? e.ODEON_BASE_URL,
      concurrency: e.ODEON_MEDIA_RENDER_CONCURRENCY,
    },
    imports: { maxBytes: e.ODEON_IMPORT_MAX_BYTES, maxRows: e.ODEON_IMPORT_MAX_ROWS },
    countryDb: e.ODEON_COUNTRY_DB ?? null,
    mapTiles: { source: e.ODEON_MAP_TILES_SOURCE ?? null },
    buildHook: e.ODEON_BUILD_HOOK_URL
      ? {
          url: e.ODEON_BUILD_HOOK_URL,
          token: e.ODEON_BUILD_HOOK_TOKEN ?? null,
          body: e.ODEON_BUILD_HOOK_BODY ?? null,
        }
      : null,
    license: e.ODEON_LICENSE,
    live: { maxSubscribers: e.ODEON_LIVE_MAX_SUBSCRIBERS, debounceMs: e.ODEON_LIVE_DEBOUNCE_MS },
    feedCache:
      e.ODEON_FEED_SHARE === "true"
        ? {
            ttlMs: e.ODEON_FEED_CACHE_TTL_MS ?? FEED_CACHE_TTL_MS,
            maxEntries: e.ODEON_FEED_CACHE_MAX_ENTRIES,
            maxBytes: e.ODEON_FEED_CACHE_MAX_BYTES,
          }
        : null,
    site: {
      baseDomain: e.ODEON_SITE_BASE_DOMAIN ?? null,
      url: e.ODEON_SITE_URL ?? null,
      ipv4: e.ODEON_SITE_IPV4,
      ipv6: e.ODEON_SITE_IPV6,
    },
    trustedProxies: e.ODEON_TRUSTED_PROXIES,
    signInLimits: e.ODEON_SIGN_IN_LIMITS === "true",
    forms: { powBits: e.ODEON_FORMS_POW_BITS },
    push: {
      powBits: e.ODEON_DEVICES_POW_BITS,
      transport: e.ODEON_PUSH_TRANSPORT,
    },
    secrets: createKeyring(e.ODEON_SECRETS_KEY, e.ODEON_SECRETS_KEY_PREVIOUS),
    appLinks: { matching: e.ODEON_APP_LINK_MATCHING === "true" },
    movedMonths: e.ODEON_MOVED_MONTHS,
    logoDevToken: e.ODEON_LOGO_DEV_TOKEN ?? null,
    replay:
      e.ODEON_REPLAY_POSTHOG_KEY && e.ODEON_REPLAY_POSTHOG_HOST
        ? replayOf(e.ODEON_REPLAY_POSTHOG_KEY, e.ODEON_REPLAY_POSTHOG_HOST)
        : null,
    stripeApp: stripeAppOf(e),
    mail:
      e.ODEON_SMTP_URL && e.ODEON_MAIL_FROM
        ? { kind: "smtp", url: e.ODEON_SMTP_URL, from: e.ODEON_MAIL_FROM }
        : { kind: "log" },
    files:
      e.ODEON_FILES_DRIVER === "s3"
        ? {
            driver: "s3",
            maxBytes: e.ODEON_FILES_MAX_BYTES,
            endpoint: e.ODEON_S3_ENDPOINT!,
            region: e.ODEON_S3_REGION,
            bucket: e.ODEON_S3_BUCKET!,
            accessKeyId: e.ODEON_S3_ACCESS_KEY_ID!,
            secretAccessKey: e.ODEON_S3_SECRET_ACCESS_KEY!,
            forcePathStyle: e.ODEON_S3_FORCE_PATH_STYLE === "true",
          }
        : { driver: "local", dir: e.ODEON_FILES_DIR, maxBytes: e.ODEON_FILES_MAX_BYTES },
  };
}

/** The configuration of a process that starts: an invalid one is logged and ends the process. */
export function loadConfigOrExit(log: Logger): Config {
  try {
    return loadConfig();
  } catch (err) {
    if (!(err instanceof ZodError)) throw err;
    log.error("config.invalid", {
      issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
    process.exit(1);
  }
}
