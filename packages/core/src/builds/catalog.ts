/**
 * Build operations as the resource catalog lists them: what MCP gets a tool for.
 * Preparing and changing a draft, and reading builds, their logs and the app's identity. Starting
 * and cancelling a build, store credentials, agents and rollouts are not here on purpose: no tool
 * may do them, so they are plain routes.
 */
import { uuid } from "@openodeon/schema";
import { z } from "zod";
import { defineOperations, type Operation } from "../operation.ts";
import type { AppIdentityService } from "./apps.ts";
import {
  appIdentitySchema,
  buildDraftInputSchema,
  buildDraftUpdateSchema,
  buildListQuerySchema,
  buildLogPageSchema,
  buildLogQuerySchema,
  buildPageSchema,
  buildSchema,
} from "./schemas.ts";
import type { BuildService } from "./service.ts";

export type BuildOperation = Operation<{
  builds: { builds: BuildService; apps: AppIdentityService };
}>;

const byId = z.object({ id: uuid });

let cached: BuildOperation[] | null = null;

export function buildOperations(): BuildOperation[] {
  cached ??= defineOperations("builds", [
    {
      name: "builds.prepare",
      permission: "builds:write",
      input: buildDraftInputSchema,
      output: buildSchema,
      http: { method: "post", path: "/builds", status: 201, custom: true },
      run: ({ builds }, ctx, a) => builds.builds.createDraft(ctx, a),
    },
    {
      name: "builds.updateDraft",
      permission: "builds:write",
      input: buildDraftUpdateSchema.extend({ id: uuid }),
      output: buildSchema,
      http: { method: "patch", path: "/builds/{id}", status: 200, custom: true },
      run: ({ builds }, ctx, { id, ...patch }) => builds.builds.updateDraft(ctx, id, patch),
    },
    {
      name: "builds.list",
      permission: "content:read",
      input: buildListQuerySchema,
      output: buildPageSchema,
      http: { method: "get", path: "/builds", status: 200, custom: true },
      run: ({ builds }, ctx, a) => builds.builds.list(ctx, a),
    },
    {
      name: "builds.get",
      permission: "content:read",
      input: byId,
      output: buildSchema,
      http: { method: "get", path: "/builds/{id}", status: 200, custom: true },
      run: ({ builds }, ctx, a) => builds.builds.get(ctx, a.id),
    },
    {
      name: "builds.listLogs",
      permission: "content:read",
      input: buildLogQuerySchema.extend({ id: uuid }),
      output: buildLogPageSchema,
      http: { method: "get", path: "/builds/{id}/logs", status: 200, custom: true },
      run: ({ builds }, ctx, { id, ...query }) => builds.builds.logs(ctx, id, query),
    },
    {
      name: "appIdentity.get",
      permission: "content:read",
      input: z.object({ event: uuid.describe("The event whose apps these are.") }),
      output: appIdentitySchema,
      http: { method: "get", path: "/app-identity", status: 200, custom: true },
      run: ({ builds }, ctx, a) => builds.apps.getIdentity(ctx, a.event),
    },
  ]);
  return cached;
}
