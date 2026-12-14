/**
 * The OAuth 2.1 authorization server for MCP and API clients: Better Auth's
 * `@better-auth/oauth-provider` plugin, with dynamic client registration (RFC 7591), the
 * authorization code flow with PKCE (S256, required), refresh tokens (`offline_access`, rotated)
 * and RFC 8414 metadata. Its tables are in the schema; Better Auth never creates them.
 *
 * - Access tokens are opaque and stored as a hash we choose (sha256, base64url), so the server
 *   checks a token with one indexed lookup (`verifyAccessToken`) and a revoked or expired token
 *   stops working at once. No JWT plugin, no signing keys to store or rotate. `@better-auth/mcp`
 *   is not used for that reason: it requires the JWT plugin, and it binds tokens to one resource.
 * - Client secrets are sealed with the secrets keyring (`clientSecretStore`), so they outlive a
 *   rotation of the auth secret.
 * - Scopes are the permission names that tokens may hold (`TOKEN_SCOPES`) plus
 *   `offline_access`. No `openid`: this is an OAuth server, not an OpenID provider.
 * - The organization a token acts in is the consent's reference (`referenceId`): the consent page
 *   asks which organization, and authorizing again without a prompt uses the session's active
 *   organization, as the admin does. Membership is checked on every request, not when issued.
 * - Two protected resources: `<base>/mcp` and `<base>/v1`. Every client may ask for either.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { oauthProvider } from "@better-auth/oauth-provider";
import { APIError } from "better-auth/api";
import { createSecretBox, TOKEN_SCOPES, type Keyring } from "@openodeon/core";

export const OAUTH_SCOPES = [...TOKEN_SCOPES, "offline_access"];

/** Paths of the server-rendered pages the provider redirects to (`consent.ts`). */
export const SIGN_IN_PATH = "/oauth/sign-in";
export const CONSENT_PATH = "/oauth/consent";

/** The resources tokens are issued for (RFC 8707 identifiers). */
export function oauthResources(baseUrl: string) {
  const base = baseUrl.replace(/\/+$/, "");
  return { mcp: `${base}/mcp`, v1: `${base}/v1` };
}

/** How tokens are stored: lowercase-free base64url sha256, the same for every token type. */
export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

/**
 * The organization the consent page chose, for the consent call it makes in-process. Better Auth
 * asks `consentReferenceId` for it; outside that call it falls back to the active organization.
 */
export const consentOrganization = new AsyncLocalStorage<string>();

/** camelCase field name to the snake_case column used in the SQL migrations. */
export function snake<const K extends string>(...names: K[]): Record<K, string> {
  return Object.fromEntries(
    names.map((n) => [n, n.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())]),
  ) as Record<K, string>;
}

/** What a client secret is sealed for (`SecretBox` context). */
export const CLIENT_SECRET_CONTEXT = "oauth-client";

/**
 * How client secrets are stored: sealed with the secrets keyring, not with the auth
 * secret Better Auth would use, so rotating `ODEON_AUTH_SECRET` leaves every registered client
 * working. Without the JWT plugin a secret must be readable again (Better Auth signs ID tokens
 * with it), so it is sealed, not hashed.
 */
export function clientSecretStore(secrets: Keyring) {
  const box = createSecretBox(secrets);
  return {
    encrypt: (secret: string) => box.seal(secret, CLIENT_SECRET_CONTEXT),
    decrypt: (stored: string) => {
      const secret = box.open(stored, CLIENT_SECRET_CONTEXT);
      // Sealed under a key no longer in the ring: the client is refused and registers again.
      if (secret === null)
        throw new APIError("UNAUTHORIZED", {
          error: "invalid_client",
          error_description:
            "the client's secret was sealed with a retired secrets key: register again",
        });
      return secret;
    },
  };
}

export function oauthPlugin(o: { baseUrl: string; secrets: Keyring }) {
  const base = o.baseUrl.replace(/\/+$/, "");
  const resources = oauthResources(base);
  return oauthProvider({
    loginPage: `${base}${SIGN_IN_PATH}`,
    consentPage: `${base}${CONSENT_PATH}`,
    scopes: OAUTH_SCOPES,
    clientRegistrationDefaultScopes: OAUTH_SCOPES,
    // No client credentials grant: every token speaks for a person.
    grantTypes: ["authorization_code", "refresh_token"],
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    // Native MCP clients (loopback or custom-scheme callbacks) often omit application_type.
    clientRegistrationDefaultApplicationType: "infer",
    disableJwtPlugin: true,
    storeClientSecret: clientSecretStore(o.secrets),
    storeTokens: { hash: (token) => tokenHash(token) },
    resources: [
      { identifier: resources.mcp, name: "openodeon MCP" },
      { identifier: resources.v1, name: "openodeon API" },
    ],
    enforcePerClientResources: false,
    postLogin: {
      page: `${base}${CONSENT_PATH}`,
      shouldRedirect: () => false,
      consentReferenceId: ({ session }) =>
        consentOrganization.getStore() ??
        ((session as { activeOrganizationId?: string | null }).activeOrganizationId || undefined),
    },
    schema: {
      oauthClient: {
        modelName: "oauth_clients",
        fields: {
          ...snake(
            "clientId",
            "clientSecret",
            "clientDiscoveryId",
            "skipConsent",
            "enableEndSession",
            "subjectType",
            "clientCredentialsScopes",
            "userId",
            "createdAt",
            "updatedAt",
            "softwareId",
            "softwareVersion",
            "softwareStatement",
            "redirectUris",
            "postLogoutRedirectUris",
            "backchannelLogoutUri",
            "backchannelLogoutSessionRequired",
            "tokenEndpointAuthMethod",
            "applicationType",
            "jwksUri",
            "grantTypes",
            "responseTypes",
            "dpopBoundAccessTokens",
            "referenceId",
          ),
          requirePKCE: "require_pkce",
        },
      },
      oauthResource: {
        modelName: "oauth_resources",
        fields: snake(
          "accessTokenTtl",
          "refreshTokenTtl",
          "signingAlgorithm",
          "signingKeyId",
          "allowedScopes",
          "customClaims",
          "dpopBoundAccessTokensRequired",
          "createdAt",
          "updatedAt",
          "policyVersion",
        ),
      },
      oauthClientResource: {
        modelName: "oauth_client_resources",
        fields: snake("clientId", "resourceId", "createdAt"),
      },
      oauthRefreshToken: {
        modelName: "oauth_refresh_tokens",
        fields: snake(
          "clientId",
          "sessionId",
          "userId",
          "referenceId",
          "authorizationCodeId",
          "requestedUserInfoClaims",
          "expiresAt",
          "createdAt",
          "rotatedAt",
          "rotationReplayResponse",
          "rotationReplayExpiresAt",
          "authTime",
        ),
      },
      oauthAccessToken: {
        modelName: "oauth_access_tokens",
        fields: snake(
          "clientId",
          "sessionId",
          "userId",
          "referenceId",
          "authorizationCodeId",
          "requestedUserInfoClaims",
          "refreshId",
          "expiresAt",
          "createdAt",
        ),
      },
      oauthConsent: {
        modelName: "oauth_consents",
        fields: snake(
          "clientId",
          "userId",
          "referenceId",
          "requestedUserInfoClaims",
          "createdAt",
          "updatedAt",
        ),
      },
      oauthClientAssertion: {
        modelName: "oauth_client_assertions",
        fields: snake("expiresAt"),
      },
    },
  });
}
