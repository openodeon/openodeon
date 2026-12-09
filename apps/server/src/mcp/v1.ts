/**
 * `GET /v1/instance/mcp`: whether MCP and API clients are on, and the operator's scope allow-list
 *. Read-only for any signed-in member, so the admin can say whether connecting an agent
 * works; only the operator changes it (`odeon mcp enable|disable`). `organization` is what applies
 * to the active organization under the install's switch.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { effectiveMcp, mcpSetting } from "@openodeon/core";
import { schema } from "@openodeon/db";
import { eq } from "drizzle-orm";
import { access } from "../v1/access.ts";
import type { V1Env } from "../v1/env.ts";
import { errors } from "../v1/errors.ts";
import type { Container } from "../container.ts";
import { OAUTH_SCOPES } from "./oauth.ts";
import { readMcpSettings } from "./settings.ts";
import { productVersion } from "./version.ts";

const mcpStatusSchema = z
  .object({
    enabled: z.boolean().describe("MCP at `/mcp`, the OAuth provider and bearer tokens on `/v1`"),
    scopes: z
      .array(z.string())
      .nullable()
      .describe("Scopes every token is capped to; null when the operator set no cap"),
    scopesSupported: z.array(z.string()).describe("Scopes a client may ask for"),
    organization: z
      .object({
        enabled: z
          .boolean()
          .describe("Whether MCP and API clients work for the active organization"),
        scopes: z
          .array(z.string())
          .nullable()
          .describe("Scopes its tokens are capped to; null for no cap"),
      })
      .describe(
        "The active organization's switch under the install's, which the operator sets per organization",
      ),
    version: z.string().describe("The server's product version, as the MCP server reports it"),
  })
  .openapi("McpStatus");

export function mcpStatusRoute(app: OpenAPIHono<V1Env>, deps: Pick<Container, "db">) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/mcp",
      operationId: "instance.mcp",
      tags: ["instance"],
      summary: "Whether MCP and API clients are enabled on this install",
      description:
        "Set by the operator with `odeon mcp enable [--scopes ...]` and `odeon mcp disable`, and per organization with `--org`. Any member may read it.",
      // The admin says whether connecting an agent works, to any member.
      ...access.anyMember,
      responses: {
        200: {
          description: "The MCP switch",
          content: { "application/json": { schema: mcpStatusSchema } },
        },
        ...errors(401, 403),
      },
    }),
    async (c) => {
      const s = await readMcpSettings(deps.db);
      const [org] = await deps.db
        .select({
          enabled: schema.organizations.mcpEnabled,
          scopes: schema.organizations.mcpScopes,
        })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, c.get("orgId")))
        .limit(1);
      return c.json(
        {
          enabled: s.enabled,
          scopes: s.scopes,
          scopesSupported: OAUTH_SCOPES,
          organization: effectiveMcp(s, mcpSetting(org?.enabled ?? null, org?.scopes ?? null)),
          version: productVersion(),
        },
        200,
      );
    },
  );
}
