/** Waking a build runner: what the server posts. */
import { expect, it } from "vitest";
import { createBuildWake } from "../src/build-wake.ts";
import { createLogger } from "../src/log.ts";

const log = createLogger(() => {});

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
