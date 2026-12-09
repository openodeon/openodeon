/**
 * The import operations: each with its permission, its input and output schemas and the service
 * call that runs it, which MCP's import tools are built from. The server writes the
 * `/v1/imports` routes with the same schemas: creating an import and reading a file are limited
 * and documented there.
 */
import { uuid } from "@openodeon/schema";
import { z } from "zod";
import { defineOperations, type Operation } from "../operation.ts";
import { valueHash } from "../write/hash.ts";
import { importMappingSchema } from "./mapping.ts";
import {
  importCreateSchema,
  importGetQuerySchema,
  importItemPageSchema,
  importItemsQuerySchema,
  importListQuerySchema,
  importPageSchema,
  importResourceSchema,
} from "./schemas.ts";
import type { ImportService } from "./service.ts";

export type ImportOperation = Operation<{ imports: ImportService }>;

const idInput = z.object({ id: uuid });

let cached: ImportOperation[] | null = null;

export function importOperations(): ImportOperation[] {
  cached ??= defineOperations("operation", [
    {
      name: "imports.list",
      permission: "import:run",
      input: importListQuerySchema,
      output: importPageSchema,
      http: { method: "get", path: "/imports", status: 200, custom: true },
      run: ({ imports }, ctx, a) => imports.list(ctx, a),
    },
    {
      name: "imports.create",
      permission: "import:run",
      input: importCreateSchema,
      output: importResourceSchema,
      http: { method: "post", path: "/imports", status: 201, custom: true },
      run: ({ imports }, ctx, a) => imports.create(ctx, a),
    },
    {
      name: "imports.get",
      permission: "import:run",
      input: idInput.extend(importGetQuerySchema.shape),
      output: importResourceSchema,
      http: { method: "get", path: "/imports/{id}", status: 200, custom: true },
      run: ({ imports }, ctx, a) =>
        imports.get(ctx, a.id, a.suggest ? { suggest: a.suggest } : undefined),
    },
    {
      name: "imports.updateMapping",
      permission: "import:run",
      input: z.object({ id: uuid, mapping: importMappingSchema }),
      output: importResourceSchema,
      http: { method: "put", path: "/imports/{id}/mapping", status: 200, custom: true },
      run: ({ imports }, ctx, a) => imports.updateMapping(ctx, a.id, a.mapping),
    },
    {
      name: "imports.preview",
      permission: "import:run",
      alsoRequires: ["content:write", "content:publish"],
      input: idInput,
      output: importResourceSchema,
      http: { method: "post", path: "/imports/{id}/preview", status: 200, custom: true },
      run: ({ imports }, ctx, a) => imports.preview(ctx, a.id),
    },
    {
      name: "imports.apply",
      permission: "import:run",
      alsoRequires: ["content:write", "content:publish"],
      confirm: true,
      input: idInput,
      output: importResourceSchema,
      http: { method: "post", path: "/imports/{id}/apply", status: 202, custom: true },
      run: ({ imports }, ctx, a) => imports.apply(ctx, a.id),
      async preview({ imports }, ctx, a, action) {
        const imp = await imports.get(ctx, String(a.id));
        const p = imp.preview as Record<string, unknown> | null;
        return {
          preview: {
            action,
            import: {
              id: imp.id,
              status: imp.status,
              kind: imp.kind,
              target: (imp.mapping as { target?: string } | null)?.target ?? null,
              totals: p?.totals ?? null,
              related: p?.related ?? null,
            },
          },
          state: valueHash({ status: imp.status, mapping: imp.mapping, totals: p?.totals ?? null }),
          apply: a,
        };
      },
    },
    {
      name: "imports.listItems",
      permission: "import:run",
      input: idInput.extend(importItemsQuerySchema.shape),
      output: importItemPageSchema,
      http: { method: "get", path: "/imports/{id}/items", status: 200, custom: true },
      run: ({ imports }, ctx, { id, ...query }) => imports.listItems(ctx, id, query),
    },
  ]);
  return cached;
}
