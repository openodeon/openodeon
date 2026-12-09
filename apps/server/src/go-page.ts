/**
 * `GET /go/{token}`: the address of an app preview link. A link is an ordinary https
 * address so that it survives a chat, a mail and a QR code; this page hands it to openodeon Go
 * through the app's URL scheme, and says what to do when the app is not there. One link, no
 * script, no lookup: the token is checked by its signature alone. Text comes from the admin
 * catalog in the browser's language (Accept-Language), English otherwise, as the OAuth pages do.
 *
 * Not a universal link or an Android app link: those bind an app to hostnames listed at build
 * time, and every install of the server has its own. The https address also tells the app where
 * the server is: the API's base is everything before `/go/`.
 */
import { readPreviewToken, ServiceError } from "@openodeon/core";
import { createI18n, LAUNCH_LOCALES, msg, type Translator } from "@openodeon/i18n";
import type { Context, Hono } from "hono";

/** The URL scheme openodeon Go registers on both platforms. */
export const GO_SCHEME = "openodeon-go";

const M = {
  title: msg("admin.go.page.title", "Preview in openodeon Go"),
  intro: msg(
    "admin.go.page.intro",
    "This link opens the draft of an event's app in openodeon Go, the preview app for iOS and Android.",
  ),
  open: msg("admin.go.page.open", "Open in openodeon Go"),
  missing: msg(
    "admin.go.page.missing",
    "Nothing happens? Install openodeon Go on this phone, then open the link again. On a computer, open the link on your phone, or scan its QR code from openodeon Go.",
  ),
  expiredTitle: msg("admin.go.page.expired.title", "This preview link has expired"),
  expired: msg(
    "admin.go.page.expired",
    "Ask the person who sent it for a new one: they make it from the app editor.",
  ),
  invalidTitle: msg("admin.go.page.invalid.title", "This is not a preview link"),
  invalid: msg(
    "admin.go.page.invalid",
    "The address is incomplete or was not made by this server. Ask for the link again.",
  ),
};

/** The admin catalog in the browser's language, English otherwise. */
export function translator(c: Context): Translator {
  const wanted = (c.req.header("accept-language") ?? "")
    .split(",")
    .map((p) => p.split(";")[0]!.trim().toLowerCase().split("-")[0]!)
    .filter(Boolean);
  const locale = wanted.find((l) => (LAUNCH_LOCALES as readonly string[]).includes(l)) ?? "en";
  return createI18n("admin", locale);
}

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

/** A page that hands its own address to an app: one card, no script, never kept or indexed. */
export function page(
  c: Context,
  t: Translator,
  title: string,
  body: string,
  status: 200 | 404 | 410,
) {
  c.header(
    "content-security-policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  );
  c.header("x-frame-options", "DENY");
  // The address holds the token: it is never sent on, kept or indexed.
  c.header("referrer-policy", "no-referrer");
  c.header("cache-control", "private, no-store");
  c.header("x-robots-tag", "noindex");
  return c.html(
    `<!doctype html>
<html lang="${esc(t.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f6f6f4;color:#1d1d1b}
main{max-width:28rem;margin:3rem auto;padding:1.5rem;background:#fff;border-radius:12px;box-shadow:0 1px 3px #0002}
h1{font-size:1.4rem;margin:0 0 1rem}
a.button{display:inline-block;font:inherit;font-weight:600;padding:.75rem 1.25rem;margin:.5rem 0 1rem;border-radius:8px;background:#1d1d1b;color:#fff;text-decoration:none}
:focus-visible{outline:3px solid #2557d6;outline-offset:2px}
.note{color:#555;font-size:.9rem}
@media (prefers-color-scheme:dark){body{background:#151514;color:#eee}main{background:#222}a.button{background:#eee;color:#151514}.note{color:#bbb}}
</style>
</head>
<body><main><h1>${esc(title)}</h1>${body}</main></body>
</html>`,
    status,
  );
}

/** The address that opens `link` in openodeon Go. */
export const goAppUrl = (link: string) => `${GO_SCHEME}://open?link=${encodeURIComponent(link)}`;

export function goPage(
  app: Hono,
  o: {
    /** `ODEON_AUTH_SECRET`, which signs preview links. */
    secret: string;
    /** `ODEON_BASE_URL`: links are made on it, and handed to the app as made. */
    baseUrl: string;
  },
) {
  app.get("/go/:token", (c) => {
    const t = translator(c);
    const token = c.req.param("token");
    try {
      readPreviewToken(o.secret, token, new Date(), "app");
    } catch (err) {
      if (err instanceof ServiceError && err.code === "preview_token_expired") {
        return page(c, t, t.t(M.expiredTitle), `<p>${esc(t.t(M.expired))}</p>`, 410);
      }
      return page(c, t, t.t(M.invalidTitle), `<p>${esc(t.t(M.invalid))}</p>`, 404);
    }
    const link = `${o.baseUrl.replace(/\/+$/, "")}/go/${token}`;
    return page(
      c,
      t,
      t.t(M.title),
      `<p>${esc(t.t(M.intro))}</p>
<p><a class="button" href="${esc(goAppUrl(link))}">${esc(t.t(M.open))}</a></p>
<p class="note">${esc(t.t(M.missing))}</p>`,
      200,
    );
  });
}
