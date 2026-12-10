/**
 * Serves the admin, a static single-page app built by `apps/admin` (`vite build`), at /admin. No
 * extra service: the server image carries the built files in `apps/admin/dist`.
 *
 * - Hashed files under `assets/` are cached for a year as immutable; everything else (index.html,
 *   the favicon, theme-init.js) is revalidated on every load, so a new release shows at once.
 * - Paths without a file extension that match no file get index.html: the app's router handles
 *   them (SPA fallback). Missing files with an extension are 404.
 * - A `.br` or `.gz` file written next to an asset at build time is sent when the client accepts it.
 * - HTML responses carry a Content-Security-Policy: scripts and connections only from this origin.
 *   An install with session replay (`ODEON_REPLAY_POSTHOG_KEY`) also connects to its PostHog; the
 *   recorder is part of the admin's own files.
 *   WebAssembly may compile (`'wasm-unsafe-eval'`, the site editor's core), and the admin may frame
 *   its own origin (the editor's preview).
 * - `preview.html` is the site editor's preview frame and `app-preview.html` the app's phone
 *   frame, each loaded in `<iframe sandbox="allow-scripts">`, so its origin is opaque. They have a
 *   policy of their own: the admin's origin may frame it, it runs the renderer's client script and
 *   nothing else, and it connects to the admin's origin only, for a map's style, tiles, glyphs,
 *   sprite and icons. The admin's origin is named beside `'self'`, so the policy does not depend
 *   on how a browser resolves `'self'` in an opaque origin. MapLibre starts its worker from a
 *   `data:` URL in an opaque origin (a worker of another origin is refused), so `worker-src`
 *   allows `data:`.
 * - Files under `assets/` answer with `Access-Control-Allow-Origin: *`: the opaque-origin frame
 *   loads module scripts and fonts in CORS mode. They are public build output.
 *
 * When the admin was not built (a server run from source without `pnpm --filter @openodeon/admin
 * build`), /admin answers 404 `admin_not_built`.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Hono, type Context } from "hono";
import { fail } from "./v1/errors.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json",
  // A map's glyph ranges.
  ".pbf": "application/x-protobuf",
};

const COMPRESSIBLE = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".svg",
  ".txt",
  ".map",
  ".wasm",
  ".pbf",
]);

/** The admin's policy. `replay` is the origins of the install's PostHog, when it has one. */
export function adminCsp(replay: readonly string[] = []): string {
  return [
    "default-src 'self'",
    // WebAssembly compiles (the site editor's core) and nothing else that `unsafe-eval` covers.
    "script-src 'self' 'wasm-unsafe-eval'",
    // Radix and the drag and drop library set inline styles.
    "style-src 'self' 'unsafe-inline'",
    // Media files too: the admin reads them by their path, not at the host their public URL names.
    "img-src 'self' data: blob:",
    "font-src 'self'",
    ["connect-src 'self'", ...replay].join(" "),
    // The site editor's preview, `preview.html`.
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** The preview frames: the site editor's and the app's phone. */
export const PREVIEW_DOCUMENTS: readonly string[] = ["preview.html", "app-preview.html"];

/**
 * The policy of the preview frames. `origin` is the admin's (`ODEON_BASE_URL`), named beside `'self'`.
 * Media come from the API on that origin; images and media of other hosts are those an organizer
 * linked (`https:`).
 */
export function previewCsp(origin: string): string {
  const o = origin ? ` ${origin}` : "";
  return [
    "default-src 'none'",
    `script-src 'self'${o}`,
    `style-src 'self'${o} 'unsafe-inline'`,
    `img-src 'self'${o} data: https:`,
    `font-src 'self'${o}`,
    `media-src 'self'${o} https:`,
    "frame-src 'none'",
    `connect-src 'self'${o}`,
    `worker-src 'self'${o} data:`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors 'self'${o}`,
  ].join("; ");
}

export interface AdminStaticOptions {
  /** The origin of `ODEON_BASE_URL`, for the policy of the preview frames. */
  origin?: string;
  /** The origins of the install's PostHog, when the admin's sessions are recorded. */
  replay?: readonly string[];
}

export const DEFAULT_ADMIN_DIR = fileURLToPath(new URL("../../admin/dist/", import.meta.url));

interface Found {
  path: string;
  size: number;
  mtimeMs: number;
}

async function file(path: string): Promise<Found | null> {
  try {
    const s = await stat(path);
    return s.isFile() ? { path, size: s.size, mtimeMs: s.mtimeMs } : null;
  } catch {
    return null;
  }
}

export function adminStatic(dir: string = DEFAULT_ADMIN_DIR, options: AdminStaticOptions = {}) {
  const root = normalize(dir.endsWith(sep) ? dir : dir + sep);
  const origin = options.origin ? new URL(options.origin).origin : "";
  const csp = adminCsp(options.replay);
  const app = new Hono();

  const send = async (c: Context, rel: string, fallback: boolean): Promise<Response> => {
    const target = normalize(join(root, rel));
    if (!target.startsWith(root)) return fail(c, 404, "not_found");
    let found = rel && !rel.endsWith("/") ? await file(target) : null;
    let ext = extname(target);
    if (!found) {
      if (!fallback || (ext && ext !== ".html")) return fail(c, 404, "not_found");
      found = await file(join(root, "index.html"));
      if (!found) return fail(c, 404, "admin_not_built");
      ext = ".html";
    }
    const immutable = rel.startsWith("assets/");
    const headers: Record<string, string> = {
      "content-type": TYPES[ext] ?? "application/octet-stream",
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "x-content-type-options": "nosniff",
      vary: "accept-encoding",
    };
    if (immutable) headers["access-control-allow-origin"] = "*";
    if (PREVIEW_DOCUMENTS.includes(rel)) {
      headers["content-security-policy"] = previewCsp(origin);
      headers["referrer-policy"] = "same-origin";
      headers["x-frame-options"] = "SAMEORIGIN";
    } else if (ext === ".html") {
      headers["content-security-policy"] = csp;
      headers["referrer-policy"] = "same-origin";
      headers["x-frame-options"] = "DENY";
    }
    let body = found;
    if (COMPRESSIBLE.has(ext)) {
      const accept = c.req.header("accept-encoding") ?? "";
      for (const [enc, suffix] of [
        ["br", ".br"],
        ["gzip", ".gz"],
      ] as const) {
        if (!accept.includes(enc)) continue;
        const pre = await file(found.path + suffix);
        if (pre) {
          body = pre;
          headers["content-encoding"] = enc;
          break;
        }
      }
    }
    // One tag per representation: the compressed file has its own.
    const etag = `W/"${body.size.toString(16)}-${Math.floor(found.mtimeMs).toString(16)}"`;
    headers.etag = etag;
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers });
    headers["content-length"] = String(body.size);
    if (c.req.method === "HEAD") return new Response(null, { status: 200, headers });
    const stream = Readable.toWeb(createReadStream(body.path)) as ReadableStream;
    return new Response(stream, { status: 200, headers });
  };

  app.get("/", (c) => c.redirect("/admin/", 308));
  app.get("/*", async (c) => {
    let rel: string;
    try {
      rel = decodeURIComponent(c.req.path.replace(/^\/admin\/?/, ""));
    } catch {
      return fail(c, 404, "not_found");
    }
    return send(c, rel === "" ? "index.html" : rel, true);
  });
  return app;
}
