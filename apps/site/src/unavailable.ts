/**
 * The page of a suspended organization's site: a neutral "temporarily unavailable" page
 * with status 503 and nothing of the organization's (no name, no theme, no logo), in the visitor's
 * language from `Accept-Language`. Never stored by a cache.
 */
import { createI18n, msg } from "@openodeon/i18n";
import type { Context } from "hono";
import { NO_STORE } from "./cache.ts";

const M = {
  title: msg("site.unavailable.title", "Temporarily unavailable"),
  body: msg(
    "site.unavailable.body",
    "This website is not available at the moment. Please come back later.",
  ),
};

const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The visitor's first language tag, when it is one. */
export function acceptedLocale(header: string | undefined): string {
  const first = (header ?? "").split(",")[0]?.split(";")[0]?.trim() ?? "";
  return /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(first) ? first : "en";
}

export function unavailablePage(c: Context): Response {
  const locale = acceptedLocale(c.req.header("accept-language"));
  const { t } = createI18n("site", locale);
  const lang = escape(locale);
  const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(t(M.title))}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#fafafa;color:#222}main{max-width:32rem;padding:2rem;text-align:center}h1{font-size:1.5rem}</style>
</head>
<body><main><h1>${escape(t(M.title))}</h1><p>${escape(t(M.body))}</p></main></body>
</html>
`;
  return c.body(html, 503, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": NO_STORE,
    "retry-after": "300",
    "x-robots-tag": "noindex",
  });
}
