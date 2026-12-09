/**
 * The build agent's token is checked before the body is read: a caller without one is
 * refused, whatever it sent.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { testServer } from "../helpers.ts";

let s: Awaited<ReturnType<typeof testServer>>;

beforeAll(async () => {
  s = await testServer();
});
afterAll(() => s?.close());

it("refuses a call with a wrong agent token before validating its body", async () => {
  for (const path of ["/v1/build-agent/jobs/b1/status", "/v1/build-agent/builds/b1/review"]) {
    const res = await s.request(path, {
      method: "POST",
      headers: { authorization: "Bearer odeon_ba_wrong" },
      json: { state: 5 },
    });
    expect(res.status, path).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "agent_unauthorized" } });
  }
});
