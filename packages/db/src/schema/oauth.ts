/** The OAuth provider's tables and MCP confirmation tokens. */
import { boolean, integer, jsonb, pgTable, primaryKey, text, unique } from "drizzle-orm/pg-core";

import { authSessions, organizations, users } from "./auth.ts";
import { tz } from "./columns.ts";

// OAuth provider for MCP and API clients. Better Auth writes these; the server reads
// oauth_access_tokens to check bearer tokens. Instance-level identity tables: no org_id, no RLS.

export const oauthClients = pgTable("oauth_clients", {
  id: text().primaryKey(),
  clientId: text("client_id").notNull().unique(),
  clientSecret: text("client_secret"),
  clientDiscoveryId: text("client_discovery_id"),
  disabled: boolean(),
  skipConsent: boolean("skip_consent"),
  enableEndSession: boolean("enable_end_session"),
  subjectType: text("subject_type"),
  scopes: jsonb().$type<string[]>(),
  clientCredentialsScopes: jsonb("client_credentials_scopes").$type<string[]>(),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  createdAt: tz("created_at"),
  updatedAt: tz("updated_at"),
  name: text(),
  uri: text(),
  icon: text(),
  contacts: jsonb().$type<string[]>(),
  tos: text(),
  policy: text(),
  softwareId: text("software_id"),
  softwareVersion: text("software_version"),
  softwareStatement: text("software_statement"),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  postLogoutRedirectUris: jsonb("post_logout_redirect_uris").$type<string[]>(),
  backchannelLogoutUri: text("backchannel_logout_uri"),
  backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
  tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
  applicationType: text("application_type"),
  jwks: text(),
  jwksUri: text("jwks_uri"),
  grantTypes: jsonb("grant_types").$type<string[]>(),
  responseTypes: jsonb("response_types").$type<string[]>(),
  requirePkce: boolean("require_pkce"),
  dpopBoundAccessTokens: boolean("dpop_bound_access_tokens"),
  referenceId: text("reference_id"),
  metadata: jsonb(),
});

export const oauthResources = pgTable("oauth_resources", {
  id: text().primaryKey(),
  identifier: text().notNull().unique(),
  name: text().notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: jsonb("allowed_scopes").$type<string[]>(),
  customClaims: jsonb("custom_claims"),
  dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required"),
  disabled: boolean(),
  createdAt: tz("created_at"),
  updatedAt: tz("updated_at"),
  policyVersion: integer("policy_version"),
  metadata: jsonb(),
});

export const oauthClientResources = pgTable(
  "oauth_client_resources",
  {
    id: text().primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResources.identifier, { onDelete: "cascade" }),
    metadata: jsonb(),
    createdAt: tz("created_at"),
  },
  (t) => [unique("oauth_client_resources_client_id_resource_id_uidx").on(t.clientId, t.resourceId)],
);

export const oauthRefreshTokens = pgTable("oauth_refresh_tokens", {
  id: text().primaryKey(),
  token: text().notNull().unique(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: "cascade" }),
  sessionId: text("session_id").references(() => authSessions.id, { onDelete: "set null" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  referenceId: text("reference_id"),
  authorizationCodeId: text("authorization_code_id"),
  resources: jsonb().$type<string[]>(),
  requestedUserInfoClaims: jsonb("requested_user_info_claims").$type<string[]>(),
  expiresAt: tz("expires_at").notNull(),
  createdAt: tz("created_at").notNull(),
  revoked: tz("revoked"),
  rotatedAt: tz("rotated_at"),
  rotationReplayResponse: text("rotation_replay_response"),
  rotationReplayExpiresAt: tz("rotation_replay_expires_at"),
  authTime: tz("auth_time"),
  confirmation: jsonb(),
  scopes: jsonb().$type<string[]>().notNull(),
});

export const oauthAccessTokens = pgTable("oauth_access_tokens", {
  id: text().primaryKey(),
  /** sha256 of the token, base64url (apps/server/src/mcp/oauth.ts). */
  token: text().notNull().unique(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: "cascade" }),
  sessionId: text("session_id").references(() => authSessions.id, { onDelete: "set null" }),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  /** The organization the token acts in. */
  referenceId: text("reference_id"),
  authorizationCodeId: text("authorization_code_id"),
  resources: jsonb().$type<string[]>(),
  requestedUserInfoClaims: jsonb("requested_user_info_claims").$type<string[]>(),
  refreshId: text("refresh_id").references(() => oauthRefreshTokens.id, { onDelete: "cascade" }),
  expiresAt: tz("expires_at").notNull(),
  createdAt: tz("created_at").notNull(),
  revoked: tz("revoked"),
  confirmation: jsonb(),
  scopes: jsonb().$type<string[]>().notNull(),
});

export const oauthConsents = pgTable("oauth_consents", {
  id: text().primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: "cascade" }),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  referenceId: text("reference_id"),
  resources: jsonb().$type<string[]>(),
  requestedUserInfoClaims: jsonb("requested_user_info_claims").$type<string[]>(),
  scopes: jsonb().$type<string[]>().notNull(),
  createdAt: tz("created_at").notNull(),
  updatedAt: tz("updated_at").notNull(),
});

export const oauthClientAssertions = pgTable("oauth_client_assertions", {
  id: text().primaryKey(),
  expiresAt: tz("expires_at").notNull(),
});

// MCP confirmation tokens. Tenant table.

export const mcpConfirmations = pgTable(
  "mcp_confirmations",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id),
    tokenHash: text("token_hash").notNull(),
    userId: text("user_id").notNull(),
    clientId: text("client_id").notNull(),
    tool: text().notNull(),
    argsHash: text("args_hash").notNull(),
    stateHash: text("state_hash").notNull(),
    expiresAt: tz("expires_at").notNull(),
    usedAt: tz("used_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.tokenHash] })],
);
