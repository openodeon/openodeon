import { expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";

const base = {
  ODEON_CONFIG_VERSION: "1",
  ODEON_DATABASE_URL: "postgres://u:p@db/odeon",
  ODEON_BASE_URL: "http://localhost:3000",
  ODEON_AUTH_SECRET: "s".repeat(32),
  ODEON_SECRETS_KEY: "k".repeat(32),
};

it("requires a secrets key of its own, and reads the previous ones", () => {
  const { ODEON_SECRETS_KEY: _, ...without } = base;
  expect(() => loadConfig(without)).toThrow(/ODEON_SECRETS_KEY/);
  expect(() => loadConfig({ ...base, ODEON_SECRETS_KEY: "short" })).toThrow(/ODEON_SECRETS_KEY/);
  expect(() => loadConfig({ ...base, ODEON_SECRETS_KEY: base.ODEON_AUTH_SECRET })).toThrow(
    /must differ from ODEON_AUTH_SECRET/,
  );
  expect(loadConfig(base).secrets).toEqual({ current: "k".repeat(32), previous: [] });
  const previous = `${"p".repeat(32)}, ${"q".repeat(32)}`;
  expect(loadConfig({ ...base, ODEON_SECRETS_KEY_PREVIOUS: previous }).secrets.previous).toEqual([
    "p".repeat(32),
    "q".repeat(32),
  ]);
  expect(() => loadConfig({ ...base, ODEON_SECRETS_KEY_PREVIOUS: "short" })).toThrow(
    /ODEON_SECRETS_KEY_PREVIOUS/,
  );
  expect(() =>
    loadConfig({
      ...base,
      ODEON_SECRETS_KEY_PREVIOUS: `${"p".repeat(32)},${base.ODEON_AUTH_SECRET}`,
    }),
  ).toThrow(/must not hold ODEON_AUTH_SECRET/);
});

it("requires the S3 settings when the s3 driver is chosen", () => {
  expect(() => loadConfig({ ...base, ODEON_FILES_DRIVER: "s3" })).toThrow(/ODEON_S3_BUCKET/);
});

it("uses SMTP only when configured", () => {
  expect(
    loadConfig({ ...base, ODEON_SMTP_URL: "smtp://mail:25", ODEON_MAIL_FROM: "a@b.test" }).mail,
  ).toEqual({
    kind: "smtp",
    url: "smtp://mail:25",
    from: "a@b.test",
  });
  expect(() => loadConfig({ ...base, ODEON_SMTP_URL: "smtp://mail:25" })).toThrow(
    /ODEON_MAIL_FROM/,
  );
});

it("sets the live channel's limits", () => {
  expect(loadConfig(base).live).toEqual({ maxSubscribers: 10_000, debounceMs: 1000 });
  const c = loadConfig({ ...base, ODEON_LIVE_MAX_SUBSCRIBERS: "50", ODEON_LIVE_DEBOUNCE_MS: "0" });
  expect(c.live).toEqual({ maxSubscribers: 50, debounceMs: 0 });
  expect(() => loadConfig({ ...base, ODEON_LIVE_DEBOUNCE_MS: "-1" })).toThrow(/ODEON_LIVE/);
});

it("shares feed responses for 30 s by default", () => {
  expect(loadConfig(base).feedCache).toEqual({
    ttlMs: 30_000,
    maxEntries: 1000,
    maxBytes: 64 * 1024 * 1024,
  });
  // The lifetime does not follow the debounce: a change drops its feed's responses by itself.
  expect(loadConfig({ ...base, ODEON_LIVE_DEBOUNCE_MS: "300" }).feedCache?.ttlMs).toBe(30_000);
  const c = loadConfig({
    ...base,
    ODEON_FEED_CACHE_TTL_MS: "0",
    ODEON_FEED_CACHE_MAX_ENTRIES: "10",
    ODEON_FEED_CACHE_MAX_BYTES: "1024",
  });
  expect(c.feedCache).toEqual({ ttlMs: 0, maxEntries: 10, maxBytes: 1024 });
  expect(loadConfig({ ...base, ODEON_FEED_CACHE_TTL_MS: "" }).feedCache?.ttlMs).toBe(30_000);
  expect(loadConfig({ ...base, ODEON_FEED_CACHE_TTL_MS: "1500" }).feedCache?.ttlMs).toBe(1500);
  expect(() => loadConfig({ ...base, ODEON_FEED_CACHE_TTL_MS: "60001" })).toThrow(
    /ODEON_FEED_CACHE_TTL_MS/,
  );
  expect(loadConfig({ ...base, ODEON_FEED_SHARE: "false" }).feedCache).toBeNull();
  expect(() => loadConfig({ ...base, ODEON_FEED_SHARE: "no" })).toThrow(/ODEON_FEED_SHARE/);
});

it("reads the website routing settings", () => {
  const c = loadConfig(base);
  expect(c.site).toEqual({ baseDomain: null, url: null, ipv4: [], ipv6: [] });
  expect(c.trustedProxies).toContain("127.0.0.0/8");
  expect(c.trustedProxies).toContain("fc00::/7");
  const set = loadConfig({
    ...base,
    ODEON_SITE_BASE_DOMAIN: "sites.example.org",
    ODEON_SITE_IPV4: "203.0.113.7, 203.0.113.8",
    ODEON_SITE_IPV6: "2001:db8::7",
    ODEON_TRUSTED_PROXIES: "10.1.0.0/16, 2001:db8::1",
  });
  expect(set.site).toEqual({
    baseDomain: "sites.example.org",
    url: null,
    ipv4: ["203.0.113.7", "203.0.113.8"],
    ipv6: ["2001:db8::7"],
  });
  expect(set.trustedProxies).toEqual(["10.1.0.0/16", "2001:db8::1"]);
  expect(() => loadConfig({ ...base, ODEON_SITE_BASE_DOMAIN: "Sites.Example.org" })).toThrow(
    /ODEON_SITE_BASE_DOMAIN/,
  );
  expect(loadConfig({ ...base, ODEON_SITE_URL: "http://localhost:3001" }).site.url).toBe(
    "http://localhost:3001",
  );
  expect(() => loadConfig({ ...base, ODEON_SITE_URL: "localhost:3001" })).toThrow(/ODEON_SITE_URL/);
  expect(() => loadConfig({ ...base, ODEON_SITE_IPV4: "2001:db8::7" })).toThrow(/ODEON_SITE_IPV4/);
  expect(() => loadConfig({ ...base, ODEON_SITE_IPV6: "203.0.113.7" })).toThrow(/ODEON_SITE_IPV6/);
  expect(() => loadConfig({ ...base, ODEON_TRUSTED_PROXIES: "10.0.0.0/33" })).toThrow(
    /ODEON_TRUSTED_PROXIES/,
  );
  expect(() => loadConfig({ ...base, ODEON_TRUSTED_PROXIES: "proxy.local" })).toThrow(
    /ODEON_TRUSTED_PROXIES/,
  );
});

it("takes a map tile source as an https URL or a path", () => {
  expect(loadConfig(base).mapTiles).toEqual({ source: null });
  expect(loadConfig({ ...base, ODEON_MAP_TILES_SOURCE: "" }).mapTiles.source).toBeNull();
  for (const source of [
    "https://build.example/20261114.pmtiles",
    "/srv/tiles/planet.pmtiles",
    "tiles/fr.pmtiles",
  ]) {
    expect(loadConfig({ ...base, ODEON_MAP_TILES_SOURCE: source }).mapTiles.source).toBe(source);
  }
  for (const source of ["http://build.example/x.pmtiles", "s3://bucket/x.pmtiles", "https://"]) {
    expect(() => loadConfig({ ...base, ODEON_MAP_TILES_SOURCE: source }), source).toThrow(
      /ODEON_MAP_TILES_SOURCE/,
    );
  }
});

it("sends a moved organization's apps on for at least the apps' support window", () => {
  expect(loadConfig(base).movedMonths).toBe(24);
  expect(loadConfig({ ...base, ODEON_MOVED_MONTHS: "36" }).movedMonths).toBe(36);
  expect(() => loadConfig({ ...base, ODEON_MOVED_MONTHS: "12" })).toThrow(/ODEON_MOVED_MONTHS/);
});

it("has a Stripe App per mode only with all of its settings", () => {
  expect(loadConfig(base).stripeApp).toBeNull();
  const live = {
    ODEON_STRIPE_APP_INSTALL_URL:
      "https://marketplace.stripe.com/oauth/v2/authorize?client_id=ca_1",
    ODEON_STRIPE_APP_SECRET_KEY: "rk_live_abc",
    ODEON_STRIPE_APP_WEBHOOK_SECRET: "whsec_abc",
  };
  expect(loadConfig({ ...base, ...live }).stripeApp).toEqual({
    live: {
      installUrl: live.ODEON_STRIPE_APP_INSTALL_URL,
      secretKey: "rk_live_abc",
      webhookSecret: "whsec_abc",
    },
  });
  expect(() => loadConfig({ ...base, ...live, ODEON_STRIPE_APP_WEBHOOK_SECRET: "" })).toThrow(
    /ODEON_STRIPE_APP_WEBHOOK_SECRET/,
  );
  // A key of the other mode would exchange nothing.
  expect(() =>
    loadConfig({ ...base, ...live, ODEON_STRIPE_APP_SECRET_KEY: "sk_test_abc" }),
  ).toThrow(/ODEON_STRIPE_APP_SECRET_KEY/);
  expect(() => loadConfig({ ...base, ODEON_STRIPE_APP_TEST_SECRET_KEY: "sk_test_abc" })).toThrow(
    /ODEON_STRIPE_APP_TEST_INSTALL_URL/,
  );
});

it("has link logos only with a logo.dev publishable key", () => {
  expect(loadConfig(base).logoDevToken).toBeNull();
  expect(loadConfig({ ...base, ODEON_LOGO_DEV_TOKEN: "" }).logoDevToken).toBeNull();
  expect(loadConfig({ ...base, ODEON_LOGO_DEV_TOKEN: "pk_AbCdEf123456-_" }).logoDevToken).toBe(
    "pk_AbCdEf123456-_",
  );
  // A secret key would be published in every snapshot.
  expect(() => loadConfig({ ...base, ODEON_LOGO_DEV_TOKEN: "sk_AbCdEf123456" })).toThrow(
    /ODEON_LOGO_DEV_TOKEN/,
  );
});

it("records the admin's sessions only with a PostHog project and its address", () => {
  expect(loadConfig(base).replay).toBeNull();
  expect(
    loadConfig({
      ...base,
      ODEON_REPLAY_POSTHOG_KEY: "phc_AbCdEf123456",
      ODEON_REPLAY_POSTHOG_HOST: "https://eu.i.posthog.com/",
    }).replay,
  ).toEqual({
    key: "phc_AbCdEf123456",
    host: "https://eu.i.posthog.com",
    origins: ["https://eu.i.posthog.com", "https://eu-assets.i.posthog.com"],
  });
  // A PostHog of one's own serves everything from one host.
  expect(
    loadConfig({
      ...base,
      ODEON_REPLAY_POSTHOG_KEY: "phc_AbCdEf123456",
      ODEON_REPLAY_POSTHOG_HOST: "https://posthog.example",
    }).replay?.origins,
  ).toEqual(["https://posthog.example"]);
  expect(() => loadConfig({ ...base, ODEON_REPLAY_POSTHOG_KEY: "phc_AbCdEf123456" })).toThrow(
    /ODEON_REPLAY_POSTHOG_HOST/,
  );
  // A personal API key reads the project's data.
  expect(() =>
    loadConfig({
      ...base,
      ODEON_REPLAY_POSTHOG_KEY: "phx_AbCdEf123456",
      ODEON_REPLAY_POSTHOG_HOST: "https://eu.i.posthog.com",
    }),
  ).toThrow(/ODEON_REPLAY_POSTHOG_KEY/);
});

it("makes media URLs on the API's address unless another origin is named", () => {
  expect(loadConfig(base).media.baseUrl).toBe("http://localhost:3000");
  const media = { ...base, ODEON_MEDIA_BASE_URL: "https://media.example.test" };
  expect(loadConfig(media).media.baseUrl).toBe("https://media.example.test");
  expect(loadConfig({ ...base, ODEON_MEDIA_BASE_URL: "" }).media.baseUrl).toBe(
    "http://localhost:3000",
  );
  for (const bad of [
    "https://media.example.test/files",
    "https://media.example.test?x=1",
    "ftp://media.example.test",
  ]) {
    expect(() => loadConfig({ ...base, ODEON_MEDIA_BASE_URL: bad })).toThrow(
      /ODEON_MEDIA_BASE_URL/,
    );
  }
});

it("limits sign-in unless told not to", () => {
  expect(loadConfig(base).signInLimits).toBe(true);
  expect(loadConfig({ ...base, ODEON_SIGN_IN_LIMITS: "false" }).signInLimits).toBe(false);
  expect(() => loadConfig({ ...base, ODEON_SIGN_IN_LIMITS: "off" })).toThrow(
    /ODEON_SIGN_IN_LIMITS/,
  );
});
