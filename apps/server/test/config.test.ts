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
