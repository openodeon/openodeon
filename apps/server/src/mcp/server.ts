/**
 * The MCP endpoint: `POST /mcp`, streamable HTTP, served statelessly by the official
 * TypeScript SDK (`createMcpHandler`): every request builds a server for its caller, so any replica
 * answers any request and nothing is kept between them.
 *
 * Per request: MCP must be on (404 otherwise), the bearer token valid for `<base>/mcp` (401 with an
 * RFC 9728 `WWW-Authenticate` challenge otherwise), its user still a member of its organization.
 * The caller then sees only the tools its role and scopes allow, and every call runs through the
 * services with `source: "mcp"`.
 *
 * Audit: a read, a confirmation preview and a refused or failed call append `mcp.call` with the
 * tool and its arguments (cut down like every summary: long strings and lists become their size
 * and hash). A write is recorded by the write path, whose entries name the tool.
 */
import { randomUUID } from "node:crypto";
import {
  auditIn,
  ServiceError,
  summarizeValue,
  type CallerContext,
  type Services,
} from "@openodeon/core";
import { withOrg, type Db } from "@openodeon/db";
import {
  createMcpHandler,
  McpServer,
  type AuthInfo,
  type CallToolResult,
  type StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Logger } from "../log.ts";
import { issueConfirmation, previewOf, redeemConfirmation } from "./confirm.ts";
import {
  blocksText,
  collectionsText,
  CONTENT_DOC,
  contentSchema,
  IMPORT_LINEUP_PROMPT,
  RESOURCE_URIS,
  TRANSLATE_PROMPT,
} from "./content.ts";
import {
  errorBody,
  invokeTool,
  permitted,
  toolsFor,
  validateArgs,
  type McpTool,
  type ToolServices,
} from "./tools.ts";
import { productVersion } from "./version.ts";

/** What the endpoint passes the server factory for a verified token. */
export interface McpCaller {
  ctx: CallerContext;
  clientId: string;
}

const INSTRUCTIONS = `openodeon manages festival and event content: events, editions, sessions, participants and their lineup, places, categories, tags, partners, promos (a sponsor's image with a link, placed in slots per edition), articles, FAQs, media and custom collections, the website (pages built from blocks, drafted then published as versions), plus CSV/ICS imports and translations. Read the resource ${RESOURCE_URIS.docs} first. Ids are uuids; translatable fields are {locale: value} objects. Publishing, unpublishing, scheduling and deleting take two calls: a preview with a confirmation token, then the call with the token. You can do what the person who authorized you can do, narrowed to the scopes they granted.`;

/** A JSON Schema the SDK advertises as is; arguments are checked by the operation's own schema. */
function jsonSchema(schema: Record<string, unknown>): StandardSchemaWithJSON {
  return {
    "~standard": {
      version: 1,
      vendor: "openodeon",
      validate: (value: unknown) => ({ value: value ?? {} }),
      jsonSchema: { input: () => schema, output: () => schema },
    },
  } as unknown as StandardSchemaWithJSON;
}

const result = (value: unknown, isError = false): CallToolResult => {
  const json = JSON.parse(JSON.stringify(value ?? {})) as Record<string, unknown>;
  return {
    content: [{ type: "text", text: JSON.stringify(json) }],
    structuredContent: json,
    ...(isError ? { isError: true } : {}),
  };
};

async function auditCall(
  db: Db,
  ctx: CallerContext,
  tool: string,
  args: Record<string, unknown>,
  outcome: string,
  log: Logger,
) {
  await withOrg(db, ctx.orgId, (tx) =>
    auditIn(tx, ctx, {
      action: "mcp.call",
      summary: { tool, arguments: summarizeValue(args) as Record<string, unknown>, outcome },
    }),
  ).catch((err: unknown) => log.error("mcp.audit_failed", { tool, error: String(err) }));
}

export interface McpServerDeps extends ToolServices {
  log: Logger;
}

async function callTool(
  deps: McpServerDeps,
  caller: McpCaller,
  tool: McpTool,
  raw: Record<string, unknown>,
): Promise<CallToolResult> {
  const ctx: CallerContext = { ...caller.ctx, tool: tool.name, requestId: randomUUID() };
  const { confirmationToken, ...args } = raw;
  const fail = async (err: unknown) => {
    const body = errorBody(err);
    if (!body) {
      deps.log.error("mcp.tool_failed", { tool: tool.name, error: String(err) });
    }
    const error = body ?? { error: { code: "internal" } };
    await auditCall(deps.db, ctx, tool.name, args, String(error.error.code), deps.log);
    return result(error, true);
  };
  // Refused here as well as by the service: a tool the caller cannot use is never run.
  if (!permitted(tool, ctx)) {
    return fail(new ServiceError("forbidden", 403, { permission: tool.permission }));
  }
  try {
    const parsed = validateArgs(tool, args);
    if (!tool.confirm) {
      const out = await invokeTool(deps, tool, ctx, args);
      if (tool.annotations.readOnlyHint) {
        await auditCall(deps.db, ctx, tool.name, args, "ok", deps.log);
      }
      return result(out ?? {});
    }
    const binding = { ctx, clientId: caller.clientId, tool: tool.name, args };
    if (typeof confirmationToken !== "string" || confirmationToken === "") {
      const p = await previewOf(deps, tool, ctx, parsed);
      const issued = await issueConfirmation(deps.db, binding, p.state);
      await auditCall(deps.db, ctx, tool.name, args, "confirmation_required", deps.log);
      return result({
        status: "confirmation_required",
        preview: p.preview,
        confirmationToken: issued.token,
        expiresAt: issued.expiresAt,
      });
    }
    const state = await redeemConfirmation(deps.db, binding, confirmationToken);
    const now = await previewOf(deps, tool, ctx, parsed);
    if (now.state !== state) throw new ServiceError("confirmation_stale", 409);
    const out = await invokeTool(deps, tool, ctx, now.apply);
    return result({ status: "applied", result: out ?? {} });
  } catch (err) {
    return fail(err);
  }
}

/** One server for one request of one caller: only the tools it may use are registered. */
export function buildServer(deps: McpServerDeps, caller: McpCaller): McpServer {
  const server = new McpServer(
    { name: "openodeon", title: "openodeon", version: productVersion() },
    { instructions: INSTRUCTIONS },
  );
  for (const tool of toolsFor(caller.ctx)) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: jsonSchema(tool.inputSchema),
        // No `outputSchema`: with them `tools/list` is about three times larger, and a client
        // loads the whole list into the model's context. Results are `structuredContent` anyway.
        annotations: { title: tool.title, ...tool.annotations },
      },
      (args: unknown) => callTool(deps, caller, tool, (args ?? {}) as Record<string, unknown>),
    );
  }
  registerContent(server, deps.services, caller.ctx);
  return server;
}

function registerContent(server: McpServer, services: Services, ctx: CallerContext) {
  const json = (uri: URL, text: string) => ({
    contents: [{ uri: uri.href, mimeType: "application/json", text }],
  });
  server.registerResource(
    "content-schema",
    RESOURCE_URIS.schema,
    {
      title: "Content schema",
      description:
        "JSON Schemas of every entity with field metadata (`x-field`), and the resources and operations of the API.",
      mimeType: "application/json",
    },
    (uri) => json(uri, contentSchema()),
  );
  server.registerResource(
    "blocks",
    RESOURCE_URIS.blocks,
    {
      title: "Block catalog",
      description:
        "The page and screen blocks that exist: variants, fallbacks, the JSON Schema of their props and fixtures.",
      mimeType: "application/json",
    },
    (uri) => json(uri, blocksText()),
  );
  server.registerResource(
    "collections",
    RESOURCE_URIS.collections,
    {
      title: "Custom collections",
      description:
        "The organization's custom collections: event, key, name and the JSON Schema of their items.",
      mimeType: "application/json",
    },
    async (uri) => json(uri, await collectionsText(services, ctx)),
  );
  server.registerResource(
    "content-guide",
    RESOURCE_URIS.docs,
    {
      title: "How openodeon content works",
      description: "Hierarchy, locales and fallback, status and scheduling, references, errors.",
      mimeType: "text/markdown",
    },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: CONTENT_DOC }] }),
  );
  server.registerPrompt(
    "import_lineup",
    {
      title: "Import a lineup from a spreadsheet",
      description: "Steps to import participants or a schedule from a CSV file, with a preview.",
      argsSchema: z.object({
        eventId: z.string().describe("The event's uuid"),
        editionId: z.string().describe("The edition's uuid"),
      }),
    },
    (a: { eventId: string; editionId: string }) => ({
      messages: [{ role: "user", content: { type: "text", text: IMPORT_LINEUP_PROMPT(a) } }],
    }),
  );
  server.registerPrompt(
    "translate_content",
    {
      title: "Translate the content into a language",
      description: "Steps to fetch missing and outdated units, translate them and write them back.",
      argsSchema: z.object({
        eventId: z.string().describe("The event's uuid"),
        locale: z.string().describe("Target locale, a BCP 47 tag such as `es`"),
      }),
    },
    (a: { eventId: string; locale: string }) => ({
      messages: [{ role: "user", content: { type: "text", text: TRANSLATE_PROMPT(a) } }],
    }),
  );
}

/** The SDK's stateless handler; `authInfo.extra.caller` carries the verified caller. */
export function createMcpFetch(deps: McpServerDeps) {
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const caller = (authInfo?.extra as { caller?: McpCaller } | undefined)?.caller;
      // The endpoint verifies the token before the SDK sees the request: never reached without one.
      if (!caller) throw new Error("mcp: no verified caller");
      return buildServer(deps, caller);
    },
    { onerror: (err) => deps.log.error("mcp.error", { error: String(err) }) },
  );
  return (request: Request, caller: McpCaller, token: string, expiresAt: number) => {
    const authInfo: AuthInfo = {
      token,
      clientId: caller.clientId,
      scopes: [...(caller.ctx.scopes ?? [])],
      expiresAt,
      extra: { caller },
    };
    return handler.fetch(request, { authInfo });
  };
}
