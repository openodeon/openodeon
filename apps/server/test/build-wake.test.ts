/**
 * Waking a build runner: what the server posts, with the install's own body, and that a failure
 * is an answer, never an error.
 */
import { expect, it } from "vitest";
import { buildHookBody, createBuildWake } from "../src/build-wake.ts";
import { loadConfig } from "../src/config.ts";
import { createLogger } from "../src/log.ts";

const log = createLogger(() => {});
const base = {
  ODEON_CONFIG_VERSION: "1",
  ODEON_DATABASE_URL: "postgres://u:p@db/odeon",
  ODEON_BASE_URL: "http://localhost:3000",
  ODEON_AUTH_SECRET: "s".repeat(32),
  ODEON_SECRETS_KEY: "k".repeat(32),
};

it("posts the body with the platform and the bearer token", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const wake = createBuildWake(
    {
      url: "https://ci.test/dispatches",
      token: "t0ken",
      body: '{"ref":"main","inputs":{"instance":"eu","platform":"{platform}"}}',
    },
    log,
    async (url, init) => {
      calls.push({ url, init });
      return new Response(null, { status: 204 });
    },
  );
  expect(await wake("ios")).toBe(true);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe("https://ci.test/dispatches");
  expect(calls[0]!.init.method).toBe("POST");
  expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
    ref: "main",
    inputs: { instance: "eu", platform: "ios" },
  });
  expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer t0ken");
});

it("has a body of its own, and answers false when the call fails", async () => {
  expect(JSON.parse(buildHookBody(null, "android"))).toEqual({ platform: "android" });
  const hook = { url: "https://ci.test/x", token: null, body: null };
  expect(
    await createBuildWake(hook, log, async () => new Response(null, { status: 403 }))("ios"),
  ).toBe(false);
  expect(
    await createBuildWake(hook, log, async () => {
      throw new Error("down");
    })("ios"),
  ).toBe(false);
});

it("is configured by ODEON_BUILD_HOOK_*, the token and the body only with the address", () => {
  expect(loadConfig(base).buildHook).toBeNull();
  expect(
    loadConfig({
      ...base,
      ODEON_BUILD_HOOK_URL: "https://ci.test/x",
      ODEON_BUILD_HOOK_TOKEN: "t",
    }).buildHook,
  ).toEqual({ url: "https://ci.test/x", token: "t", body: null });
  expect(() => loadConfig({ ...base, ODEON_BUILD_HOOK_TOKEN: "t" })).toThrow(
    /ODEON_BUILD_HOOK_URL/,
  );
  expect(() =>
    loadConfig({
      ...base,
      ODEON_BUILD_HOOK_URL: "https://ci.test/x",
      ODEON_BUILD_HOOK_BODY: "{platform",
    }),
  ).toThrow(/ODEON_BUILD_HOOK_BODY/);
});
