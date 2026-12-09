// The site's security headers: public pages, previews and sites with trackers.
import { trackerPolicy, type TrackerPolicy } from "@openodeon/schema";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { adminOrigins, securityHeaders, securityHeadersFor } from "../src/headers.ts";

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self'; media-src 'self' https:; frame-src https:; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors ";
const ADMIN = ["https://admin.example", "http://localhost:3000"];

describe("securityHeadersFor", () => {
  it("public page: the default policy, no framing, HSTS without includeSubDomains", () => {
    expect(securityHeadersFor("/programme", ADMIN)).toEqual({
      "Content-Security-Policy": `${CSP}'none'`,
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Strict-Transport-Security": "max-age=31536000",
    });
  });

  it("preview: the admin's origins may frame it, no X-Frame-Options, no referrer", () => {
    const h = securityHeadersFor("/_/preview/token/programme", ADMIN);
    expect(h["Content-Security-Policy"]).toBe(`${CSP}https://admin.example http://localhost:3000`);
    expect(h["X-Frame-Options"]).toBeUndefined();
    expect(h["Referrer-Policy"]).toBe("no-referrer");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
  });

  it("preview without admin origins may not be framed", () => {
    expect(securityHeadersFor("/_/preview/token/")["Content-Security-Policy"]).toBe(`${CSP}'none'`);
  });

  it("only the preview prefix counts as preview", () => {
    expect(securityHeadersFor("/_/previewer", ADMIN)["X-Frame-Options"]).toBe("DENY");
    expect(securityHeadersFor("/news/_/preview/x", ADMIN)["X-Frame-Options"]).toBe("DENY");
  });
});

describe("a site with trackers", () => {
  const csp = (trackers: TrackerPolicy, path = "/") =>
    securityHeadersFor(path, ADMIN, trackers)["Content-Security-Policy"]!;
  const directive = (policy: string, name: string) =>
    policy.split("; ").find((d) => d.startsWith(`${name} `));

  it("allows the hosts of its trackers for scripts and for what they send, and nothing else", () => {
    const policy = csp(
      trackerPolicy([
        { id: "a", kind: "plausible", value: "festival.example" },
        { id: "b", kind: "metaPixel", value: "123456789012345" },
      ]),
    );
    expect(directive(policy, "script-src")).toBe(
      "script-src 'self' https://connect.facebook.net https://plausible.io",
    );
    expect(directive(policy, "connect-src")).toBe(
      "connect-src 'self' https://connect.facebook.net https://plausible.io https://www.facebook.com",
    );
    expect(policy).not.toContain("unsafe-inline' https:");
    expect(directive(policy, "frame-ancestors")).toBe("frame-ancestors 'none'");
  });

  it("names an organizer's own host for a tool they run themselves", () => {
    const policy = csp(
      trackerPolicy([{ id: "a", kind: "matomo", value: "1", host: "stats.festival.example" }]),
    );
    expect(directive(policy, "script-src")).toBe(
      "script-src 'self' https://stats.festival.example",
    );
  });

  it("opens scripts to inline and any https host for a tag manager, whose tags it cannot name", () => {
    const policy = csp(trackerPolicy([{ id: "a", kind: "gtm", value: "GTM-ABCD123" }]));
    expect(directive(policy, "script-src")).toBe("script-src 'self' 'unsafe-inline' https:");
    expect(directive(policy, "connect-src")).toBe("connect-src 'self' https:");
  });

  it("never changes a preview's policy: a preview loads no tracker", () => {
    const trackers = trackerPolicy([{ id: "a", kind: "gtm", value: "GTM-ABCD123" }]);
    expect(csp(trackers, "/_/preview/token/")).toBe(
      `${CSP}https://admin.example http://localhost:3000`,
    );
  });
});

describe("adminOrigins", () => {
  it("keeps scheme, host and port", () => {
    expect(adminOrigins(["https://admin.example/", " http://localhost:3000/admin "])).toEqual(
      ADMIN,
    );
  });

  it("refuses what is not an http(s) origin", () => {
    for (const bad of ["admin.example", "ftp://x.example", "", "*"]) {
      expect(() => adminOrigins([bad]), bad).toThrow(/not an origin/);
    }
  });
});

describe("the middleware", () => {
  it("sets the headers on every response, a passed-through one included", async () => {
    const app = new Hono();
    app.use(securityHeaders(ADMIN));
    app.get("/a", (c) => c.text("a"));
    // Headers of a response from `fetch` cannot be changed in place.
    app.get("/b", () => Response.redirect("https://x.example/", 302));
    app.get("/_/preview/t/", (c) => c.text("p"));
    for (const path of ["/a", "/b", "/missing"]) {
      const res = await app.request(path);
      expect(res.headers.get("x-frame-options"), path).toBe("DENY");
      expect(res.headers.get("content-security-policy"), path).toBe(`${CSP}'none'`);
    }
    const preview = await app.request("/_/preview/t/");
    expect(preview.headers.get("x-frame-options")).toBeNull();
    expect(preview.headers.get("referrer-policy")).toBe("no-referrer");
  });
});
