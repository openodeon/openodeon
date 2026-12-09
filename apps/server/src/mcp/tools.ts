/**
 * MCP tools: the committed list `apps/server/mcp/tools.json`, generated from the resource
 * catalog by codegen, and how a call runs. Every tool names an operation of @openodeon/core and
 * runs it as the `/v1` route of that operation does, with a caller context built from the token,
 * so permissions, row-level security, audit entries and translation tracking are the API's.
 */
import { readFileSync } from "node:fs";
import {
  effectivePermissions,
  invoke,
  isPermission,
  operationOf,
  ServiceError,
  type CallerContext,
  type Operation,
  type OperationRef,
  type OperationServices,
  type Permission,
} from "@openodeon/core";
import { ZodError } from "zod";

export interface McpTool {
  name: string;
  title: string;
  description: string;
  /** The operation of @openodeon/core the tool runs. */
  operation: OperationRef;
  permission: string;
  alsoAllowed: string[];
  confirm: boolean;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean };
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown> | null;
  deprecated?: string;
}

export interface McpToolList {
  toolsVersion: number;
  scopes: string[];
  tools: McpTool[];
}

let cached: McpToolList | null = null;

/** The committed tool list. */
export function toolList(): McpToolList {
  cached ??= JSON.parse(
    readFileSync(new URL("../../mcp/tools.json", import.meta.url), "utf8"),
  ) as McpToolList;
  return cached;
}

/** Whether a caller may use a tool: its permission, or one it also accepts. */
export function permitted(tool: McpTool, caller: Pick<CallerContext, "role" | "scopes">): boolean {
  const perms = effectivePermissions(caller.role, caller.scopes);
  return [tool.permission, ...tool.alsoAllowed].some(
    (p) => isPermission(p) && perms.has(p as Permission),
  );
}

/** The tools a caller may use, in list order. */
export function toolsFor(caller: Pick<CallerContext, "role" | "scopes">): McpTool[] {
  return toolList().tools.filter((t) => permitted(t, caller));
}

/** The services the tools' operations run on. */
export type ToolServices = OperationServices;

/** A tool's operation, with its input schema, its `run` and its preview. */
export function operationOfTool(tool: McpTool): Operation {
  const op = operationOf(tool.operation);
  if (!op) throw new ServiceError("unknown_tool", 404);
  return op;
}

/** Runs a tool's operation once (no confirmation step). `args` is the tool's input. */
export function invokeTool(
  deps: ToolServices,
  tool: McpTool,
  ctx: CallerContext,
  args: Record<string, unknown>,
): Promise<unknown> {
  return invoke(operationOfTool(tool), deps, ctx, args);
}

/** Checks a call's arguments against the operation's input schema; throws a ZodError. */
export function validateArgs(
  tool: McpTool,
  args: Record<string, unknown>,
): Record<string, unknown> {
  return operationOfTool(tool).input.parse(args) as Record<string, unknown>;
}

/** An error as a tool reports it: `{ error: { code, ...details } }`, never prose. */
export function errorBody(err: unknown): { error: Record<string, unknown> } | null {
  if (err instanceof ServiceError) return { error: { ...err.details, code: err.code } };
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    const field = issue?.path.map(String).join(".");
    return { error: { code: "invalid_arguments", ...(field ? { field } : {}) } };
  }
  return null;
}
