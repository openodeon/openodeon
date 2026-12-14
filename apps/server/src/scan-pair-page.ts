/**
 * `GET /scan/pair/{token}`: the address of a check-in invite link. Staff send it to the person
 * who will scan; this page hands it to openodeon Scan through the app's URL scheme, which pairs
 * the phone, and says what to do when the app is not there. One link, no script, no lookup: the
 * page does not say whether the invite still works, the app does when it pairs. Text comes from
 * the admin catalog in the browser's language, as the Go page's does.
 *
 * Not a universal link or an Android app link, for the Go page's reason: every install of the
 * server has its own hostname. The https address also tells the app where the server is: the
 * API's base is everything before `/scan/pair/`, then `/v1`.
 */
import { PAIRING_TOKEN_PREFIX } from "@openodeon/core";
import { msg } from "@openodeon/i18n";
import { CHECKIN_INVITE_PATH } from "@openodeon/schema";
import type { Hono } from "hono";
import { page, translator } from "./go-page.ts";
import { esc } from "./html.ts";

/** The URL scheme openodeon Scan registers on both platforms. */
export const SCAN_SCHEME = "openodeon-scan";

const M = {
  title: msg("admin.scan.page.title", "Pair openodeon Scan"),
  intro: msg(
    "admin.scan.page.intro",
    "This link pairs this phone with an event in openodeon Scan, the check-in app for iOS and Android. It works once.",
  ),
  open: msg("admin.scan.page.open", "Open in openodeon Scan"),
  missing: msg(
    "admin.scan.page.missing",
    "Nothing happens? Install openodeon Scan on this phone, then open the link again, or copy the link and paste it in the app. On a computer, open the link on the phone that will scan.",
  ),
  invalidTitle: msg("admin.scan.page.invalid.title", "This is not an invite link"),
  invalid: msg(
    "admin.scan.page.invalid",
    "The address is incomplete. Ask the person who sent it for the link again.",
  ),
};

/** A pairing token as an address holds it: its prefix, then base64url. */
const TOKEN = new RegExp(`^${PAIRING_TOKEN_PREFIX}[A-Za-z0-9_-]{16,180}$`);

/** The address that opens `link` in openodeon Scan. */
export const scanAppUrl = (link: string) =>
  `${SCAN_SCHEME}://pair?link=${encodeURIComponent(link)}`;

export function scanPairPage(
  app: Hono,
  o: {
    /** `ODEON_BASE_URL`: links are made on it, and handed to the app as made. */
    baseUrl: string;
  },
) {
  app.get(`${CHECKIN_INVITE_PATH}/:token`, (c) => {
    const t = translator(c);
    const token = c.req.param("token");
    if (!TOKEN.test(token)) {
      return page(c, t, t.t(M.invalidTitle), `<p>${esc(t.t(M.invalid))}</p>`, 404);
    }
    const link = `${o.baseUrl.replace(/\/+$/, "")}${CHECKIN_INVITE_PATH}/${token}`;
    return page(
      c,
      t,
      t.t(M.title),
      `<p>${esc(t.t(M.intro))}</p>
<p><a class="button" href="${esc(scanAppUrl(link))}">${esc(t.t(M.open))}</a></p>
<p class="note">${esc(t.t(M.missing))}</p>`,
      200,
    );
  });
}
