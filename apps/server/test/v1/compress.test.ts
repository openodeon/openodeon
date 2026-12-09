/**
 * Compression of the sync reads with bounded memory: the same responses as Hono's
 * `compress()`, with at most a fixed number of compressions at once.
 */
import { Hono } from "hono";
import { compress } from "hono/compress";
import { describe, expect, it } from "vitest";
import { boundedCompress, limiter } from "../../src/v1/compress.ts";

function apps() {
  const routes = (app: Hono) => {
    app.get("/json", (c) => c.json({ name: "a".repeat(64), proto: 1 }));
    app.get("/big", (c) => c.json({ items: Array.from({ length: 500 }, (_, i) => ({ i })) }));
    app.get("/tagged", (c) => {
      c.header("etag", '"abc"');
      c.header("vary", "X-Odeon-Client");
      return c.body(JSON.stringify({ x: 1 }), 200, { "content-type": "application/json" });
    });
    app.get("/sized", (c) =>
      c.body("{}", 200, { "content-type": "application/json", "content-length": "2" }),
    );
    app.get("/encoded", (c) =>
      c.body(new Uint8Array([1, 2, 3]), 200, {
        "content-type": "application/json",
        "content-encoding": "gzip",
      }),
    );
    app.get("/notransform", (c) =>
      c.body("{}", 200, { "content-type": "application/json", "cache-control": "no-transform" }),
    );
    app.get("/png", (c) => c.body(new Uint8Array(2000), 200, { "content-type": "image/png" }));
    app.get("/empty", (c) => c.body(null, 304));
    return app;
  };
  const before = new Hono();
  before.use("*", compress());
  const after = new Hono();
  after.use("*", boundedCompress());
  return { before: routes(before), after: routes(after) };
}

describe("boundedCompress", () => {
  it("answers exactly as compress() did: encoding, headers and bytes", async () => {
    const { before, after } = apps();
    const paths = [
      "/json",
      "/big",
      "/tagged",
      "/sized",
      "/encoded",
      "/notransform",
      "/png",
      "/empty",
    ];
    const encodings = [
      undefined,
      "gzip",
      "gzip, deflate, br",
      "deflate",
      "gzip;q=0.5, deflate",
      "gzip;q=0.8, deflate;q=0.8",
      "*",
      "br",
    ];
    for (const path of paths) {
      for (const accept of encodings) {
        const headers: Record<string, string> = accept ? { "accept-encoding": accept } : {};
        const want = await before.request(path, { headers });
        const got = await after.request(path, { headers });
        const what = `${path} ${accept}`;
        expect(got.status, what).toBe(want.status);
        for (const name of ["content-encoding", "content-type", "etag", "vary", "content-length"])
          expect(got.headers.get(name), `${name} ${what}`).toBe(want.headers.get(name));
        const [g, w] = [await got.arrayBuffer(), await want.arrayBuffer()];
        expect(Buffer.from(g).equals(Buffer.from(w)), what).toBe(true);
      }
    }
  });

  it("runs at most `concurrency` compressions at once, whatever is ready", async () => {
    const run = limiter(3);
    let now = 0;
    let peak = 0;
    const order: number[] = [];
    await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        run(async () => {
          now++;
          peak = Math.max(peak, now);
          await new Promise((r) => setTimeout(r, 1));
          order.push(i);
          now--;
        }),
      ),
    );
    expect(peak).toBe(3);
    expect(order).toHaveLength(200);
    // A failing task frees its slot.
    await expect(run(() => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await run(async () => 1)).toBe(1);
  });

  it("answers a herd of identical requests ready in the same tick", async () => {
    const { after } = apps();
    const res = await Promise.all(
      Array.from({ length: 2000 }, () =>
        after.request("/json", { headers: { "accept-encoding": "gzip" } }),
      ),
    );
    expect(res.every((r) => r.status === 200 && r.headers.get("content-encoding") === "gzip")).toBe(
      true,
    );
  });
});
