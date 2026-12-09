/**
 * The two pages of the OAuth flow, rendered by the server so the flow works without the
 * admin: sign in with an emailed code, then allow a client to act for you in one organization.
 * Minimal HTML, one form each, labelled controls, no script. Text comes from the admin catalog in
 * the browser's language (Accept-Language), English otherwise.
 *
 * Sign-in calls Better Auth in-process, with the client's address in `X-Forwarded-For`
 * (`authHeaders`): its hooks limit codes sent and failed checks per email address and per client
 * address (`SignInLimits` in auth.ts), the same counts as its HTTP endpoints. A refusal renders the
 * page with 429. A limiter that cannot answer refuses with 503 (`RateLimitUnavailable`).
 *
 * Clients register themselves (dynamic registration) and name themselves, so the consent page also
 * shows where the answer goes: the origin of the signed request's `redirect_uri`, marked when it is
 * not on this computer (loopback).
 *
 * The consent form posts here; the server checks the session, the request's Origin and the user's
 * membership of the chosen organization, then accepts or denies through Better Auth's consent
 * endpoint with that organization as the consent's reference (`consentOrganization`), and
 * redirects to where Better Auth says: the client's redirect URI with a code, or with
 * `access_denied`. Only organizations whose MCP is on (the install's switch, then the
 * organization's) are offered and accepted.
 */
import { createI18n, LAUNCH_LOCALES, msg, type Translator } from "@openodeon/i18n";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { effectiveMcp, mcpSetting, RateLimitUnavailable, type TokenScope } from "@openodeon/core";
import { schema, type Db } from "@openodeon/db";
import { isAPIError } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { authHeaders, type Auth } from "../auth.ts";
import { CONSENT_PATH, consentOrganization, SIGN_IN_PATH } from "./oauth.ts";
import { readMcpSettings } from "./settings.ts";

const M = {
  signInTitle: msg("admin.oauth.signIn.title", "Sign in"),
  signInIntro: msg(
    "admin.oauth.signIn.intro",
    "{client} wants to connect to openodeon. Sign in to continue.",
  ),
  email: msg("admin.oauth.signIn.email", "Email"),
  sendCode: msg("admin.oauth.signIn.sendCode", "Send a code"),
  codeSent: msg("admin.oauth.signIn.codeSent", "We sent a six-digit code to {email}."),
  code: msg("admin.oauth.signIn.code", "Code"),
  verify: msg("admin.oauth.signIn.verify", "Sign in"),
  invalidCode: msg("admin.oauth.signIn.invalidCode", "That code is not valid. Ask for a new one."),
  tooMany: msg(
    "admin.oauth.signIn.tooMany",
    "Too many attempts. Wait a few minutes, then try again.",
  ),
  consentTitle: msg("admin.oauth.consent.title", "Allow access"),
  consentIntro: msg(
    "admin.oauth.consent.intro",
    "{client} wants to act for you ({email}) in openodeon.",
  ),
  redirectLocal: msg(
    "admin.oauth.consent.redirectLocal",
    "Your answer goes to an application on this computer ({origin}).",
  ),
  redirectRemote: msg(
    "admin.oauth.consent.redirectRemote",
    "Your answer goes to {origin}, which is not on this computer. Allow only if you know this address.",
  ),
  organization: msg("admin.oauth.consent.organization", "Organization"),
  scopes: msg("admin.oauth.consent.scopes", "It will be able to:"),
  limit: msg(
    "admin.oauth.consent.limit",
    "It can never do more than your role in the organization allows, and every change it makes is recorded in the audit log.",
  ),
  allow: msg("admin.oauth.consent.allow", "Allow"),
  deny: msg("admin.oauth.consent.deny", "Deny"),
  noOrganization: msg(
    "admin.oauth.consent.noOrganization",
    "You are not a member of any organization, so there is nothing to give access to.",
  ),
  noMcpOrganization: msg(
    "admin.oauth.consent.noMcpOrganization",
    "None of your organizations allows MCP and API clients on this server. Its operator can turn them on.",
  ),
  expired: msg(
    "admin.oauth.expired",
    "This request is no longer valid. Start again from the application.",
  ),
};

/** What the consent page says a scope allows. One without a label is shown by its name, never left out. */
function scopeLabel(t: Translator, scope: string): string {
  const label = (SCOPES as Record<string, ReturnType<typeof msg> | undefined>)[scope];
  return label ? t.t(label) : scope;
}

const SCOPES: Record<TokenScope | "offline_access", ReturnType<typeof msg>> = {
  "content:read": msg("admin.oauth.scope.contentRead", "Read content"),
  "content:write": msg("admin.oauth.scope.contentWrite", "Create, change and delete content"),
  "content:publish": msg("admin.oauth.scope.contentPublish", "Publish and unpublish content"),
  "media:write": msg("admin.oauth.scope.mediaWrite", "Add and change media"),
  "translations:write": msg(
    "admin.oauth.scope.translationsWrite",
    "Write translations, the glossary and interface texts",
  ),
  "import:run": msg("admin.oauth.scope.importRun", "Import CSV and ICS files"),
  "audit:read": msg("admin.oauth.scope.auditRead", "Read the audit log"),
  "site:write": msg("admin.oauth.scope.siteWrite", "Change the website's pages, blocks and design"),
  "site:publish": msg("admin.oauth.scope.sitePublish", "Publish the website and roll it back"),
  "app:write": msg("admin.oauth.scope.appWrite", "Change the app's screens, blocks and design"),
  "app:publish": msg(
    "admin.oauth.scope.appPublish",
    "Publish the app, roll it back and change its emergency controls",
  ),
  "forms:read": msg("admin.oauth.scope.formsRead", "Read what visitors send through forms"),
  "forms:write": msg(
    "admin.oauth.scope.formsWrite",
    "Change form settings, mark submissions handled and delete them",
  ),
  "push:write": msg(
    "admin.oauth.scope.pushWrite",
    "Draft push notifications, without sending them",
  ),
  "builds:write": msg(
    "admin.oauth.scope.buildsWrite",
    "Prepare app build requests and read their status",
  ),
  "insights:read": msg(
    "admin.oauth.scope.insightsRead",
    "Read the usage statistics of the apps and the website",
  ),
  "tickets:write": msg(
    "admin.oauth.scope.ticketsWrite",
    "Change ticket types, prices, stock and payment accounts",
  ),
  "orders:read": msg("admin.oauth.scope.ordersRead", "Read orders and buyers' details"),
  "checkin:scan": msg("admin.oauth.scope.checkinScan", "Check tickets in at the door"),
  offline_access: msg("admin.oauth.scope.offlineAccess", "Stay connected without asking again"),
};

function translator(c: Context): Translator {
  const wanted = (c.req.header("accept-language") ?? "")
    .split(",")
    .map((p) => p.split(";")[0]!.trim().toLowerCase().split("-")[0]!)
    .filter(Boolean);
  const locale = wanted.find((l) => (LAUNCH_LOCALES as readonly string[]).includes(l)) ?? "en";
  return createI18n("admin", locale);
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

function page(
  c: Context,
  t: Translator,
  title: string,
  body: string,
  status: 200 | 400 | 429 = 200,
) {
  c.header(
    "content-security-policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  );
  c.header("x-frame-options", "DENY");
  // The address holds the signed OAuth query, so no other site gets it as a referrer. Not
  // `no-referrer`: a browser then sends `Origin: null` with the page's own form, which
  // `sameOrigin` refuses.
  c.header("referrer-policy", "same-origin");
  c.header("cache-control", "no-store");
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
label{display:block;font-weight:600;margin:1rem 0 .25rem}
input,select{width:100%;box-sizing:border-box;font:inherit;padding:.5rem;border:1px solid #888;border-radius:6px}
button{font:inherit;padding:.5rem 1rem;margin:1rem .5rem 0 0;border-radius:6px;border:1px solid #1d1d1b;background:#1d1d1b;color:#fff;cursor:pointer}
button.secondary{background:#fff;color:#1d1d1b}
:focus-visible{outline:3px solid #2557d6;outline-offset:2px}
.note{color:#555;font-size:.9rem}
.remote{border-left:4px solid #b3261e;padding:.5rem .75rem;background:#fdecea}
@media (prefers-color-scheme:dark){body{background:#151514;color:#eee}main{background:#222}input,select{background:#151514;color:#eee}button.secondary{background:#222;color:#eee;border-color:#eee}.note{color:#bbb}.remote{background:#3a1715;border-color:#f2b8b5}}
</style>
</head>
<body><main>${body}</main></body>
</html>`,
    status,
  );
}

/** The authorize request's own parameters, from the signed query Better Auth sent to a page. */
function authorizeQuery(signed: string): string {
  const q = new URLSearchParams(signed);
  for (const k of ["sig", "exp", "ba_iat", "ba_pl", "ba_param"]) q.delete(k);
  return q.toString();
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Where a redirect URI leads: its origin, or its scheme for an app's own scheme, and whether that
 * is this computer (an `http` loopback address). Null when it is not a URL.
 */
function redirectTarget(uri: string | null): { origin: string; loopback: boolean } | null {
  if (!uri || !URL.canParse(uri)) return null;
  const u = new URL(uri);
  const web = u.protocol === "http:" || u.protocol === "https:";
  return {
    origin: web ? u.origin : `${u.protocol}${u.host ? `//${u.host}` : ""}`,
    loopback: u.protocol === "http:" && (LOOPBACK.has(u.hostname) || u.hostname.startsWith("127.")),
  };
}

async function clientName(db: Db, clientId: string | null): Promise<string> {
  if (!clientId) return "";
  const [row] = await db
    .select({ name: schema.oauthClients.name })
    .from(schema.oauthClients)
    .where(eq(schema.oauthClients.clientId, clientId))
    .limit(1);
  return row?.name || clientId;
}

export function mountPages(app: Hono, o: { auth: Auth; db: Db; baseUrl: string }) {
  const { auth, db } = o;
  const base = o.baseUrl.replace(/\/+$/, "");
  const origin = new URL(base).origin;
  /** The page's signed OAuth query, as it came in the URL or the form. */
  const queryOf = (c: Context, form?: Record<string, unknown>) =>
    typeof form?.oauth_query === "string" ? form.oauth_query : new URL(c.req.url).search.slice(1);
  const sameOrigin = (c: Context) => {
    const o2 = c.req.header("origin");
    return !o2 || o2 === origin;
  };

  function signInForm(
    t: Translator,
    client: string,
    query: string,
    email?: string,
    error?: string,
  ) {
    const hidden = `<input type="hidden" name="oauth_query" value="${esc(query)}">`;
    if (email === undefined) {
      return `<h1>${esc(t.t(M.signInTitle))}</h1>
<p>${esc(t.t(M.signInIntro, { client }))}</p>
${error ? `<p role="alert">${esc(error)}</p>` : ""}
<form method="post" action="${SIGN_IN_PATH}">${hidden}
<label for="email">${esc(t.t(M.email))}</label>
<input id="email" name="email" type="email" autocomplete="email" required autofocus>
<button type="submit">${esc(t.t(M.sendCode))}</button>
</form>`;
    }
    return `<h1>${esc(t.t(M.signInTitle))}</h1>
${error ? `<p role="alert">${esc(error)}</p>` : `<p>${esc(t.t(M.codeSent, { email }))}</p>`}
<form method="post" action="${SIGN_IN_PATH}">${hidden}
<input type="hidden" name="email" value="${esc(email)}">
<label for="otp">${esc(t.t(M.code))}</label>
<input id="otp" name="otp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required autofocus>
<button type="submit">${esc(t.t(M.verify))}</button>
</form>`;
  }

  app.get(SIGN_IN_PATH, async (c) => {
    const t = translator(c);
    const query = queryOf(c);
    const client = await clientName(db, new URLSearchParams(query).get("client_id"));
    return page(c, t, t.t(M.signInTitle), signInForm(t, client, query));
  });

  app.post(SIGN_IN_PATH, async (c) => {
    const t = translator(c);
    if (!sameOrigin(c)) return page(c, t, t.t(M.signInTitle), `<p>${esc(t.t(M.expired))}</p>`, 400);
    const form = await c.req.parseBody();
    const query = queryOf(c, form);
    const email = typeof form.email === "string" ? form.email.trim() : "";
    const client = await clientName(db, new URLSearchParams(query).get("client_id"));
    if (!email) return page(c, t, t.t(M.signInTitle), signInForm(t, client, query), 400);
    const forwarded = authHeaders(c);
    const tooMany = (retryAfter: number | undefined, codeForm: boolean) => {
      if (retryAfter) c.header("retry-after", String(retryAfter));
      const form = codeForm
        ? signInForm(t, client, query, email, t.t(M.tooMany))
        : signInForm(t, client, query, undefined, t.t(M.tooMany));
      return page(c, t, t.t(M.signInTitle), form, 429);
    };
    /** Better Auth's refusal by `SignInLimits` (auth.ts), thrown by its hook. */
    const refusal = (e: unknown) => {
      if (isAPIError(e) && e.statusCode === 503) throw new RateLimitUnavailable(e);
      return isAPIError(e) && e.statusCode === 429
        ? { retryAfter: (e.body as { retryAfter?: number } | undefined)?.retryAfter }
        : null;
    };
    if (typeof form.otp !== "string") {
      try {
        await auth.api.sendVerificationOTP({
          body: { email, type: "sign-in" },
          headers: forwarded,
        });
      } catch (e) {
        const r = refusal(e);
        if (r) return tooMany(r.retryAfter, false);
      }
      return page(c, t, t.t(M.signInTitle), signInForm(t, client, query, email));
    }
    let res: Response;
    try {
      res = await auth.api.signInEmailOTP({
        body: { email, otp: form.otp.trim() },
        headers: forwarded,
        asResponse: true,
      });
    } catch (e) {
      const r = refusal(e);
      if (r) return tooMany(r.retryAfter, true);
      throw e;
    }
    if (res.status === 503) throw new RateLimitUnavailable(new Error("sign-in limits"));
    if (res.status === 429)
      return tooMany(Number(res.headers.get("retry-after")) || undefined, true);
    if (!res.ok) {
      return page(
        c,
        t,
        t.t(M.signInTitle),
        signInForm(t, client, query, email, t.t(M.invalidCode)),
        400,
      );
    }
    const headers = new Headers({
      location: `/api/auth/oauth2/authorize?${authorizeQuery(query)}`,
    });
    for (const cookie of res.headers.getSetCookie()) headers.append("set-cookie", cookie);
    return new Response(null, { status: 303, headers });
  });

  app.get(CONSENT_PATH, async (c) => {
    const t = translator(c);
    const query = queryOf(c);
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.redirect(`${SIGN_IN_PATH}?${query}`, 303);
    const params = new URLSearchParams(query);
    const client = await clientName(db, params.get("client_id"));
    const memberships = await db
      .select({
        id: schema.organizations.id,
        name: schema.organizations.name,
        mcpEnabled: schema.organizations.mcpEnabled,
        mcpScopes: schema.organizations.mcpScopes,
      })
      .from(schema.members)
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.members.organizationId))
      .where(eq(schema.members.userId, session.user.id))
      .orderBy(schema.organizations.name);
    if (memberships.length === 0) {
      return page(c, t, t.t(M.consentTitle), `<p>${esc(t.t(M.noOrganization))}</p>`);
    }
    const settings = await readMcpSettings(db);
    const orgs = memberships.filter(
      (o) => effectiveMcp(settings, mcpSetting(o.mcpEnabled, o.mcpScopes)).enabled,
    );
    if (orgs.length === 0) {
      return page(c, t, t.t(M.consentTitle), `<p>${esc(t.t(M.noMcpOrganization))}</p>`);
    }
    const active = (session.session as { activeOrganizationId?: string | null })
      .activeOrganizationId;
    // The query Better Auth signed after checking the redirect URI against the client's.
    const target = (await verifyOAuthQueryParams(query, (await auth.$context).secret))
      ? redirectTarget(params.get("redirect_uri"))
      : null;
    if (!target) return page(c, t, t.t(M.consentTitle), `<p>${esc(t.t(M.expired))}</p>`, 400);
    const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);
    const body = `<h1>${esc(t.t(M.consentTitle))}</h1>
<p>${esc(t.t(M.consentIntro, { client, email: session.user.email }))}</p>
${
  target.loopback
    ? `<p class="note">${esc(t.t(M.redirectLocal, { origin: target.origin }))}</p>`
    : `<p class="remote" role="note"><strong>${esc(t.t(M.redirectRemote, { origin: target.origin }))}</strong></p>`
}
<form method="post" action="${CONSENT_PATH}">
<input type="hidden" name="oauth_query" value="${esc(query)}">
<label for="organization">${esc(t.t(M.organization))}</label>
<select id="organization" name="organization">${orgs
      .map(
        (org) =>
          `<option value="${esc(org.id)}"${org.id === active ? " selected" : ""}>${esc(org.name)}</option>`,
      )
      .join("")}</select>
${scopes.length ? `<p id="scopes-label"><strong>${esc(t.t(M.scopes))}</strong></p><ul aria-labelledby="scopes-label">${scopes.map((s) => `<li>${esc(scopeLabel(t, s))}</li>`).join("")}</ul>` : ""}
<p class="note">${esc(t.t(M.limit))}</p>
<button type="submit" name="accept" value="true">${esc(t.t(M.allow))}</button>
<button type="submit" name="accept" value="false" class="secondary">${esc(t.t(M.deny))}</button>
</form>`;
    return page(c, t, t.t(M.consentTitle), body);
  });

  app.post(CONSENT_PATH, async (c) => {
    const t = translator(c);
    const expired = () => page(c, t, t.t(M.consentTitle), `<p>${esc(t.t(M.expired))}</p>`, 400);
    if (!sameOrigin(c)) return expired();
    const form = await c.req.parseBody();
    const query = queryOf(c, form);
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.redirect(`${SIGN_IN_PATH}?${query}`, 303);
    const accept = form.accept === "true";
    const organization = typeof form.organization === "string" ? form.organization : "";
    if (accept) {
      const [member] = await db
        .select({
          mcpEnabled: schema.organizations.mcpEnabled,
          mcpScopes: schema.organizations.mcpScopes,
        })
        .from(schema.members)
        .innerJoin(schema.organizations, eq(schema.organizations.id, schema.members.organizationId))
        .where(
          and(
            eq(schema.members.userId, session.user.id),
            eq(schema.members.organizationId, organization),
          ),
        )
        .limit(1);
      if (!member) return expired();
      const settings = await readMcpSettings(db);
      if (!effectiveMcp(settings, mcpSetting(member.mcpEnabled, member.mcpScopes)).enabled) {
        return expired();
      }
    }
    // Through Better Auth's HTTP handler: its consent step resumes the authorize request, which
    // needs a request object, so it cannot be called as `auth.api.oauth2Consent`.
    const res = await consentOrganization.run(organization, () =>
      auth.handler(
        new Request(`${base}/api/auth/oauth2/consent`, {
          method: "POST",
          headers: {
            cookie: c.req.header("cookie") ?? "",
            origin,
            accept: "application/json",
            "content-type": "application/json",
          },
          body: JSON.stringify({ accept, oauth_query: query }),
        }),
      ),
    );
    const r = (await res.json().catch(() => null)) as { url?: string } | null;
    if (!res.ok || !r?.url) return expired();
    return c.redirect(r.url, 303);
  });
}
