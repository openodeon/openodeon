/**
 * CSV and ICS imports, on the import service of @openodeon/core:
 *
 *   GET  /v1/imports                  list, newest first (`event`, `cursor`, `limit`)
 *   POST /v1/imports?event=           upload (`content`, or a `fileId` from POST /v1/files) and inspect
 *   GET  /v1/imports/{id}             the import, its file's columns, `?suggest=<target>` for a mapping
 *   PUT  /v1/imports/{id}/mapping     replace the mapping (back to `uploaded`)
 *   POST /v1/imports/{id}/preview     dry run of every row, stored on the import (`previewed`)
 *   POST /v1/imports/{id}/apply       start the `import.apply` job (202, `applying`)
 *   GET  /v1/imports/{id}/items       what applying did, row by row
 *
 * Every route needs `import:run`; previewing and applying also need the content permissions the
 * writes need. The operations are listed in the resource catalog for MCP (`importOperations`).
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  importCreateBodySchema,
  importGetQuerySchema,
  importItemPageSchema,
  importItemsQuerySchema,
  importListQuerySchema,
  importMappingSchema,
  importOperations,
  importPageSchema,
  importResourceSchema,
  LIST_LIMIT_DEFAULT,
} from "@openodeon/core";
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";
import { withLimitDefault } from "./openapi.ts";
import { callerOf } from "./org.ts";

const idParam = z.object({ id: z.string() });
const json = (schema: z.ZodType, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const body = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const op = (name: string) => importOperations().find((o) => o.name === name)!;
const description = (name: string, text: string) => {
  const o = op(name);
  return `${text} Needs \`${o.permission}\`${
    o.alsoRequires?.length
      ? `, and what the rows write needs (\`content:write\`; \`content:publish\` when the mapping publishes)`
      : ""
  }.${o.confirm ? " MCP tools confirm it before applying." : ""}`;
};

export function importRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "imports" | "config">) {
  // The text of a file sent as JSON grows with escaping: allow twice the file limit.
  const createLimit: MiddlewareHandler<V1Env> = (c, next) =>
    bodyLimit({
      maxSize: deps.config.imports.maxBytes * 2 + 64 * 1024,
      onError: (cc) => fail(cc, 413, "payload_too_large"),
    })(c, next);
  const smallLimit = bodyLimit({
    maxSize: 1024 * 1024,
    onError: (c) => fail(c, 413, "payload_too_large"),
  });
  app.use("/imports", createLimit);
  app.use("/imports/*", smallLimit);

  app.openapi(
    createRoute({
      method: "get",
      path: "/imports",
      operationId: "imports.list",
      tags: ["imports"],
      summary: "List imports",
      description: description("imports.list", "Newest first."),
      ...access.member("import:run"),
      request: { query: withLimitDefault(importListQuerySchema, LIST_LIMIT_DEFAULT) },
      responses: { 200: json(importPageSchema, "Imports"), ...errors(400, 401, 403) },
    }),
    async (c) => c.json(await deps.imports.list(callerOf(c), c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/imports",
      operationId: "imports.create",
      tags: ["imports"],
      summary: "Upload a CSV or ICS file to import",
      description: description(
        "imports.create",
        "Reads the file (UTF-8; CSV delimiter and quotes are detected) and proposes a mapping. Error codes: `invalid_encoding`, `encoding_utf16`, `empty_file`, `invalid_csv` (with `line`), `invalid_ics`, `too_many_rows` and `file_too_large` (with `max`).",
      ),
      ...access.member("import:run"),
      request: {
        query: z.object({ event: z.string().describe("The event the rows go to (uuid).") }),
        body: body(importCreateBodySchema),
      },
      responses: {
        201: json(importResourceSchema, "The import, in status `uploaded`"),
        ...errors(400, 401, 403, 409, 413, 422),
      },
    }),
    async (c) =>
      c.json(
        await deps.imports.create(callerOf(c), {
          ...c.req.valid("json"),
          event: c.req.valid("query").event,
        }),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/imports/{id}",
      operationId: "imports.get",
      tags: ["imports"],
      summary: "Get an import",
      description: description(
        "imports.get",
        "With the file's columns and sample values, and the problems of its mapping.",
      ),
      ...access.member("import:run"),
      request: { params: idParam, query: importGetQuerySchema },
      responses: { 200: json(importResourceSchema, "The import"), ...errors(401, 403, 404, 409) },
    }),
    async (c) =>
      c.json(
        await deps.imports.get(callerOf(c), c.req.valid("param").id, c.req.valid("query")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/imports/{id}/mapping",
      operationId: "imports.putMapping",
      tags: ["imports"],
      summary: "Replace an import's mapping",
      description: description(
        "imports.updateMapping",
        "The import goes back to `uploaded` and needs a new preview. Refused once it is applying (`import_locked`).",
      ),
      ...access.member("import:run"),
      request: { params: idParam, body: body(importMappingSchema) },
      responses: {
        200: json(importResourceSchema, "The import"),
        ...errors(400, 401, 403, 404, 409, 413),
      },
    }),
    async (c) =>
      c.json(
        await deps.imports.updateMapping(callerOf(c), c.req.valid("param").id, c.req.valid("json")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/imports/{id}/preview",
      operationId: "imports.preview",
      tags: ["imports"],
      summary: "Preview an import",
      description: description(
        "imports.preview",
        "Runs every row as applying would, writes nothing, and stores the outcome: per row `create`, `update`, `unchanged` or `error` (codes with the column), totals, related items to create, and sample documents. `mapping_invalid` (with `problem` and `field`) when the mapping has problems.",
      ),
      ...access.member("import:run"),
      request: { params: idParam },
      responses: {
        200: json(importResourceSchema, "The import, in status `previewed`"),
        ...errors(401, 403, 404, 409, 422),
      },
    }),
    async (c) => c.json(await deps.imports.preview(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/imports/{id}/apply",
      operationId: "imports.apply",
      tags: ["imports"],
      summary: "Apply an import",
      description: description(
        "imports.apply",
        "Starts the resumable `import.apply` job (progress in `job` and `GET /v1/job-runs/{id}`). Needs a current preview (`preview_required`). Applying an applied or applying import changes nothing; applying a failed one resumes it.",
      ),
      ...access.member("import:run"),
      request: { params: idParam },
      responses: {
        202: json(importResourceSchema, "The import, in status `applying`"),
        ...errors(401, 403, 404, 409),
      },
    }),
    async (c) => c.json(await deps.imports.apply(callerOf(c), c.req.valid("param").id), 202),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/imports/{id}/items",
      operationId: "imports.listItems",
      tags: ["imports"],
      summary: "List what an applied import did",
      description: description(
        "imports.listItems",
        "In row order: for each row of the file (`kind: row`) its outcome (`created`, `updated`, `unchanged`, or `failed` with the codes) and the item, with its current label and whether it still exists or is deleted; and the related items each row created by name (`kind: related`). Filters: `outcome`, `kind`, `resource`.",
      ),
      ...access.member("import:run"),
      request: {
        params: idParam,
        query: withLimitDefault(importItemsQuerySchema, LIST_LIMIT_DEFAULT),
      },
      responses: {
        200: json(importItemPageSchema, "Items, in row order"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(
        await deps.imports.listItems(callerOf(c), c.req.valid("param").id, c.req.valid("query")),
        200,
      ),
  );
}
