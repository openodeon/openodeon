import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { adminStatic } from "../src/admin-static.ts";

function app(withBuild = true) {
  const dir = mkdtempSync(join(tmpdir(), "admin-dist-"));
  if (withBuild) {
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "index.html"), '<div id="root"></div>');
    writeFileSync(join(dir, "assets", "index-abc.js"), "console.log(1)".repeat(200));
    writeFileSync(join(dir, "assets", "index-abc.js.gz"), gzipSync("console.log(1)".repeat(200)));
    writeFileSync(
      join(dir, "preview.html"),
      "<!doctype html><html><head></head><body></body></html>",
    );
    writeFileSync(
      join(dir, "app-preview.html"),
      "<!doctype html><html><head></head><body></body></html>",
    );
    const wasm = new Uint8Array(4096).fill(7);
    writeFileSync(join(dir, "assets", "core_bg-abc.wasm"), wasm);
    writeFileSync(join(dir, "assets", "core_bg-abc.wasm.gz"), gzipSync(wasm));
  }
  const a = new Hono();
  a.route("/admin", adminStatic(dir, { origin: "https://odeon.example/" }));
  return a;
}

describe("the admin at /admin", () => {
  it("serves index.html uncached, with a Content-Security-Policy", async () => {
    const res = await app().request("/admin/");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("frame-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    // Images, media and connections from the admin's own origin only, whatever `ODEON_BASE_URL`
    // names: the admin reads media files by their path.
    expect(csp.split("; ")).toEqual(
      expect.arrayContaining([
        "default-src 'self'",
        "img-src 'self' data: blob:",
        "connect-src 'self'",
      ]),
    );
    expect(csp).not.toContain("odeon.example");
    expect(await res.text()).toContain("root");
    expect((await app().request("/admin")).status).toBe(308);
  });

  it("falls back to the app for routes, 404s missing files and escapes", async () => {
    const a = app();
    const deep = await a.request("/admin/o/fest/e/x/members");
    expect(deep.headers.get("content-type")).toContain("text/html");
    expect((await a.request("/admin/assets/missing.js")).status).toBe(404);
    expect((await a.request("/admin/..%2f..%2fetc%2fpasswd")).status).toBe(404);
    expect((await a.request("/admin/%E0%A4%A")).status).toBe(404);
  });
});
