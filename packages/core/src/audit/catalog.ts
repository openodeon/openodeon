/**
 * The audit log in the resource catalog: a read-only resource with one
 * operation, `list`, served at `GET /v1/audit` (a route the server writes, `audit.ts`) and needing
 * `audit:read`. It has no service of its own: it runs `listAuditLog`.
 */
import type { ResourceInfo } from "../resources/catalog.ts";
import type { Db } from "@openodeon/db";
import { defineOperations } from "../operation.ts";
import { auditLogPageSchema, auditLogQuerySchema, listAuditLog } from "./index.ts";

export function auditResource(): ResourceInfo {
  return {
    name: "audit",
    entity: "AuditLogEntry",
    entityType: "audit_entry",
    scope: "organization",
    parent: null,
    feed: null,
    private: false,
    translatable: [],
    hasStatus: false,
    hasPosition: false,
    operations: defineOperations<{ db: Db }>("resource", [
      {
        resource: "audit",
        name: "list",
        permission: "audit:read",
        input: auditLogQuerySchema,
        output: auditLogPageSchema,
        http: { method: "get", path: "/audit", status: 200, custom: true },
        run: ({ db }, ctx, a) => listAuditLog(db, ctx, a),
      },
    ]),
  };
}
