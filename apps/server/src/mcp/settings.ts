/**
 * The MCP switch: instance settings the operator writes with `odeon mcp enable|disable`.
 *
 * - `mcp.enabled` (boolean, false on a new install) turns on `/mcp`, the OAuth
 *   provider (`/api/auth/oauth2/*`, the discovery documents, the sign-in and consent pages) and
 *   bearer tokens on `/v1`. One switch for all of it: API clients and MCP clients use the same
 *   tokens. A second key can split them later without a migration.
 * - `mcp.scopes` (array of scopes, or absent or null for no cap) caps every token's scopes.
 * - `mcp.org_default` (boolean, absent: true) is whether an organization without a switch of its
 *   own has MCP while the install has. Each organization's own switch and
 *   scopes are on `organizations` (`@openodeon/core`'s `effectiveMcp`).
 *
 * Read on every request that needs it (one primary-key lookup), so several replicas agree and
 * turning MCP off takes effect at once.
 */
import { readInstanceMcp, type InstanceMcp } from "@openodeon/core";
import type { Db } from "@openodeon/db";

export type McpSettings = InstanceMcp;

export function readMcpSettings(db: Db): Promise<McpSettings> {
  return readInstanceMcp(db);
}
