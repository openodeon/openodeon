import { expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";

const base = {
  ODEON_CONFIG_VERSION: "1",
  ODEON_DATABASE_URL: "postgres://u:p@db/odeon",
  ODEON_BASE_URL: "https://api.example.test",
  ODEON_AUTH_SECRET: "s".repeat(32),
  ODEON_SECRETS_KEY: "k".repeat(32),
};

it("renders at least one variant at once", () => {
  expect(loadConfig(base).media.concurrency).toBe(2);
  expect(() => loadConfig({ ...base, ODEON_MEDIA_RENDER_CONCURRENCY: "0" })).toThrow();
});
