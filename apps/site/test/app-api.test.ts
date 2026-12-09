import { describe, expect, it } from "vitest";
import { relayAppApi, type AppApiRequest } from "../src/app-api.ts";

const request = (over: Partial<AppApiRequest> = {}): AppApiRequest => ({
  method: "GET",
  pathAndQuery: "/_/api/v1/snapshots/current?event=e1&surface=app",
  headers: new Headers({
    "x-odeon-client": "ios/1.0 (build 1; proto 1; caps x)",
    "x-odeon-event": "e1",
    cookie: "session=secret",
  }),
  body: null,
  forwardedFor: "203.0.113.9",
  proto: "https",
  host: "festival.example",
  ...over,
});

describe("the apps' API on an event's names", () => {
  it("passes an app's request to the server without the prefix, with its headers and the client's address", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const res = await relayAppApi("http://server:3000/", request(), async (url, init) => {
      seen.push({ url, init });
      return new Response('{"name":"x"}', {
        status: 200,
        headers: { "content-type": "application/json", "content-encoding": "gzip" },
      });
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"name":"x"}');
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(seen[0]!.url).toBe("http://server:3000/v1/snapshots/current?event=e1&surface=app");
    const h = seen[0]!.init.headers as Headers;
    expect(h.get("x-odeon-client")).toContain("ios/1.0");
    expect(h.get("x-odeon-event")).toBe("e1");
    expect(h.get("x-forwarded-for")).toBe("203.0.113.9");
    expect(h.get("x-forwarded-host")).toBe("festival.example");
    expect(h.get("cookie")).toBeNull();
    expect(seen[0]!.init.redirect).toBe("manual");
  });

  it("answers the server's redirect as it is: the moved answer reaches the app", async () => {
    const res = await relayAppApi(
      "http://server:3000",
      request(),
      async () =>
        new Response('{"error":{"code":"event_moved"}}', {
          status: 308,
          headers: { location: "https://new.example/v1/snapshots/current?event=e1" },
        }),
    );
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://new.example/v1/snapshots/current?event=e1");
  });

  it("refuses every path an app does not call", async () => {
    for (const path of [
      "/_/api/v1/me",
      "/_/api/api/auth/sign-in",
      "/_/api/v1/instance",
      "/_/api/",
    ]) {
      const res = await relayAppApi("http://server:3000", request({ pathAndQuery: path }), () => {
        throw new Error("not asked");
      });
      expect(res.status, path).toBe(404);
    }
  });

  it("passes a device call's method and body", async () => {
    let body = "";
    const res = await relayAppApi(
      "http://server:3000",
      request({
        method: "POST",
        pathAndQuery: "/_/api/v1/devices",
        body: new Response('{"a":1}').body,
      }),
      async (_url, init) => {
        body = await new Response(init.body).text();
        return new Response(null, { status: 201 });
      },
    );
    expect(res.status).toBe(201);
    expect(body).toBe('{"a":1}');
  });
});
