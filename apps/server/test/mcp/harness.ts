// A real HTTP server on a free port for the MCP tests: MCP clients discover and call it over HTTP,
// so its base URL must be the address it listens on.
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import {
  auth,
  Client,
  StreamableHTTPClientTransport,
  type OAuthClientInformationMixed,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthTokens,
} from "@modelcontextprotocol/client";
import pg from "pg";
import type { MediaOptions } from "../../src/media/index.ts";
import { localFiles, testServer } from "../helpers.ts";

async function freePort(): Promise<number> {
  const s = createNetServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as AddressInfo).port;
  await new Promise((r) => s.close(r));
  return port;
}

export async function startMcpServer(media?: Omit<MediaOptions, "baseUrl" | "secret">) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const s = await testServer(localFiles(4 * 1024 * 1024), {
    baseUrl: base,
    media: { baseUrl: base, ...media },
  });
  const http = serve({ fetch: s.app.fetch, port, hostname: "127.0.0.1" });
  await new Promise<void>((r) => http.once("listening", () => r()));

  /** SQL as the owner, as `odeon` runs it. */
  const owner = async <T extends pg.QueryResultRow = any>(sql: string, params: unknown[] = []) => {
    const c = new pg.Client({ connectionString: s.ownerUrl });
    await c.connect();
    try {
      return await c.query<T>(sql, params);
    } finally {
      await c.end();
    }
  };
  const setMcp = async (enabled: boolean, scopes: string[] | null = null) => {
    await owner(
      `INSERT INTO instance_settings (key, value, updated_at) VALUES ('mcp.enabled', $1, now()), ('mcp.scopes', $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(enabled), JSON.stringify(scopes)],
    );
  };
  return {
    ...s,
    base,
    port,
    owner,
    setMcp,
    close: async () => {
      await new Promise((r) => http.close(r));
      await s.close();
    },
  };
}

export type McpTestServer = Awaited<ReturnType<typeof startMcpServer>>;

/** An MCP client's OAuth state, kept in memory; the authorization URL is captured, not opened. */
export class TestProvider implements OAuthClientProvider {
  info?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = "";
  authorizationUrl?: URL;
  readonly name: string;
  readonly redirect: string;
  constructor(name: string, redirect = "http://127.0.0.1:9/callback") {
    this.name = name;
    this.redirect = redirect;
  }
  get redirectUrl() {
    return this.redirect;
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: this.name,
      redirect_uris: [this.redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  clientInformation() {
    return this.info;
  }
  saveClientInformation(i: OAuthClientInformationMixed) {
    this.info = i;
  }
  tokens() {
    return this.saved;
  }
  saveTokens(t: OAuthTokens) {
    this.saved = t;
  }
  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }
  saveCodeVerifier(v: string) {
    this.verifier = v;
  }
  codeVerifier() {
    return this.verifier;
  }
}

/**
 * The whole authorization: dynamic registration and the authorization URL (through the SDK's
 * `auth`), the authorize endpoint with the user's session, the consent page and its form, then the
 * code exchange with PKCE (the SDK again). Returns the provider holding the tokens.
 */
export async function authorize(
  s: McpTestServer,
  cookie: string,
  o: {
    name?: string;
    scope?: string;
    organization?: string;
    accept?: boolean;
    /** False: stop at the callback, with the code not redeemed. */
    exchange?: boolean;
    /** The resource the token is for: the MCP endpoint (default) or the REST API. */
    resource?: "mcp" | "v1";
    /** The client's redirect URI; a loopback address by default. */
    redirect?: string;
  } = {},
) {
  const provider = new TestProvider(o.name ?? "Test agent", o.redirect);
  const serverUrl = `${s.base}/${o.resource ?? "mcp"}`;
  const first = await auth(provider, { serverUrl, ...(o.scope ? { scope: o.scope } : {}) });
  if (first !== "REDIRECT" || !provider.authorizationUrl) throw new Error(`auth: ${first}`);
  // Node's fetch always sends `Sec-Fetch-Mode: cors`, which Better Auth answers with the redirect
  // as JSON instead of a 302 (a browser navigating gets the 302).
  const authorizeRes = await fetch(provider.authorizationUrl, {
    headers: { cookie, accept: "text/html" },
    redirect: "manual",
  });
  const consentUrl =
    authorizeRes.headers.get("location") ??
    (authorizeRes.status === 200
      ? ((await authorizeRes.clone().json()) as { url?: string }).url
      : undefined);
  if (!consentUrl) {
    throw new Error(`authorize: ${authorizeRes.status} ${await authorizeRes.text()}`);
  }
  const consentPage = new URL(consentUrl, s.base);
  const page = await fetch(consentPage, { headers: { cookie } });
  const html = await page.text();
  if (page.status !== 200) throw new Error(`consent page: ${page.status} ${html}`);
  const organization = o.organization ?? /<option value="([^"]+)" selected>/.exec(html)?.[1] ?? "";
  const form = new URLSearchParams({
    oauth_query: consentPage.search.slice(1),
    organization,
    accept: String(o.accept ?? true),
  });
  const posted = await fetch(`${s.base}/oauth/consent`, {
    method: "POST",
    headers: { cookie, origin: s.base, "content-type": "application/x-www-form-urlencoded" },
    body: form,
    redirect: "manual",
  });
  const callback = posted.headers.get("location");
  if (posted.status !== 303 || !callback) {
    throw new Error(`consent: ${posted.status} ${await posted.text()}`);
  }
  const params = new URL(callback).searchParams;
  if (!params.get("code") || o.exchange === false) return { provider, callback: params, html };
  const done = await auth(provider, {
    serverUrl,
    authorizationCode: params.get("code")!,
    iss: params.get("iss") ?? undefined,
  });
  if (done !== "AUTHORIZED") throw new Error(`exchange: ${done}`);
  return { provider, callback: params, html };
}

/** A connected MCP client using the provider's tokens. */
export async function connect(s: McpTestServer, provider: OAuthClientProvider) {
  const client = new Client({ name: "openodeon-test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), { authProvider: provider }),
  );
  return client;
}

/** A tool call's structured result, or its error body when the call failed. */
export async function call<T = any>(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ ok: boolean; body: T }> {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { type: string; text: string }[])[0]?.text ?? "{}";
  return { ok: !r.isError, body: (r.structuredContent ?? JSON.parse(text)) as T };
}
