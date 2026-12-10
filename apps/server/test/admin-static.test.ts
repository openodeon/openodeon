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
  it("connects to the install's PostHog when sessions are recorded", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odeon-admin-replay-"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><div id=root></div>");
    const a = new Hono();
    a.route(
      "/admin",
      adminStatic(dir, {
        replay: ["https://eu.i.posthog.com", "https://eu-assets.i.posthog.com"],
      }),
    );
    const csp = (await a.request("/admin/")).headers.get("content-security-policy")!.split("; ");
    expect(csp).toEqual(
      expect.arrayContaining([
        "script-src 'self' 'wasm-unsafe-eval'",
        "connect-src 'self' https://eu.i.posthog.com https://eu-assets.i.posthog.com",
      ]),
    );
  });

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

  it("serves hashed assets as immutable, precompressed when accepted, with 304s", async () => {
    const a = app();
    const plain = await a.request("/admin/assets/index-abc.js");
    expect(plain.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(plain.headers.get("content-encoding")).toBeNull();
    const gz = await a.request("/admin/assets/index-abc.js", {
      headers: { "accept-encoding": "gzip" },
    });
    expect(gz.headers.get("content-encoding")).toBe("gzip");
    expect(gz.headers.get("etag")).not.toBe(plain.headers.get("etag"));
    const again = await a.request("/admin/assets/index-abc.js", {
      headers: { "if-none-match": plain.headers.get("etag")! },
    });
    expect(again.status).toBe(304);
  });

  it("falls back to the app for routes, 404s missing files and escapes", async () => {
    const a = app();
    const deep = await a.request("/admin/o/fest/e/x/members");
    expect(deep.headers.get("content-type")).toContain("text/html");
    expect((await a.request("/admin/assets/missing.js")).status).toBe(404);
    expect((await a.request("/admin/..%2f..%2fetc%2fpasswd")).status).toBe(404);
    expect((await a.request("/admin/%E0%A4%A")).status).toBe(404);
  });

  it("serves the app's phone frame with the preview frames' policy", async () => {
    const [site, phone] = await Promise.all([
      app().request("/admin/preview.html"),
      app().request("/admin/app-preview.html"),
    ]);
    expect(phone.status).toBe(200);
    expect(phone.headers.get("content-security-policy")).toBe(
      site.headers.get("content-security-policy"),
    );
    expect(phone.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect(phone.headers.get("x-frame-options")).toBe(site.headers.get("x-frame-options"));
  });

  it("serves the site editor's preview frame with its own policy, framed by the admin only", async () => {
    const res = await app().request("/admin/preview.html");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    const csp = res.headers.get("content-security-policy")!.split("; ");
    expect(csp).toEqual([
      "default-src 'none'",
      "script-src 'self' https://odeon.example",
      "style-src 'self' https://odeon.example 'unsafe-inline'",
      "img-src 'self' https://odeon.example data: https:",
      "font-src 'self' https://odeon.example",
      "media-src 'self' https://odeon.example https:",
      "frame-src 'none'",
      "connect-src 'self' https://odeon.example",
      "worker-src 'self' https://odeon.example data:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self' https://odeon.example",
    ]);
  });

  it("serves assets to any origin (the opaque-origin frame loads them in CORS mode)", async () => {
    const res = await app().request("/admin/assets/index-abc.js");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const page = await app().request("/admin/");
    expect(page.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("serves WebAssembly as application/wasm, precompressed when accepted", async () => {
    const a = app();
    const plain = await a.request("/admin/assets/core_bg-abc.wasm");
    expect(plain.headers.get("content-type")).toBe("application/wasm");
    expect(plain.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const gz = await a.request("/admin/assets/core_bg-abc.wasm", {
      headers: { "accept-encoding": "gzip" },
    });
    expect(gz.headers.get("content-encoding")).toBe("gzip");
    expect(gz.headers.get("content-type")).toBe("application/wasm");
  });

  it("answers admin_not_built without a build", async () => {
    const res = await app(false).request("/admin/");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "admin_not_built" } });
  });
});
