/**
 * Translation routes: the translation operations of @openodeon/core, registered by
 * `operationRoutes`, and the two whose body or response is a file, written here:
 *
 *   GET  /v1/translations/units          units of an event in a locale (state, entity type, entity)
 *   POST /v1/translations/units?event=   write many translations
 *   GET  /v1/translations/progress       unit counts per locale and entity type
 *   GET  /v1/translations/export         XLIFF 2.0 or CSV of a locale (all, or missing and outdated)
 *   POST /v1/translations/import         XLIFF 2.0 or CSV file: applied at once, or by a job (202)
 *   GET  /v1/translations/imports/{id}   a job import's progress and report
 *
 * `glossary.ts` and `string-overrides.ts` register the operations of their areas.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { ServiceError, translationOperations } from "@openodeon/core";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { inOrder, limitBodies, operationRoutes } from "./operations.ts";
import { callerOf } from "./org.ts";

/** An imported file up to 32 MB. */
const IMPORT_MAX = 32 * 1024 * 1024;

/** The translation operations of one area, by the part of their name before the dot. */
export const operationsOf = (area: string) =>
  translationOperations().filter((o) => o.name.startsWith(`${area}.`));

const IMPORT_TYPES = [
  "application/xliff+xml",
  "application/x-xliff+xml",
  "application/xml",
  "text/xml",
  "text/csv",
  "text/plain",
];

export function translationRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "translation">) {
  limitBodies(app, "/translations", IMPORT_MAX);
  const ops = operationsOf("translations");
  operationRoutes(
    app,
    inOrder(ops, [
      "translations.listUnits",
      "translations.updateUnits",
      "translations.getProgress",
      "translations.getImport",
    ]),
    deps,
  );

  // The export answers with a file and the import takes one as its body: routes of their own.
  const op = (name: string) => ops.find((o) => o.name === name)!;
  const exportOp = op("translations.export");
  const exportQuery = exportOp.input as z.ZodObject;
  app.openapi(
    createRoute({
      method: "get",
      path: "/translations/export",
      operationId: "translations.export",
      tags: ["translations"],
      summary: "Export a locale as XLIFF 2.0 or CSV",
      description: "Needs `content:read`.",
      ...access.member(exportOp.permission),
      request: { query: exportQuery },
      responses: {
        200: {
          description: "The file",
          content: {
            "application/xliff+xml": { schema: z.string() },
            "text/csv": { schema: z.string() },
          },
        },
        ...errors(400, 401, 403, 404),
      },
    }),
    (async (c: any) => {
      const file = (await exportOp.run(deps, callerOf(c), c.req.valid("query"))) as {
        body: string;
        contentType: string;
        filename: string;
      };
      return c.body(file.body, 200, {
        "content-type": file.contentType,
        "content-disposition": `attachment; filename="${file.filename}"`,
      });
    }) as never,
  );

  const importOp = op("translations.import");
  app.openapi(
    createRoute({
      method: "post",
      path: "/translations/import",
      operationId: "translations.import",
      tags: ["translations"],
      summary: "Import an XLIFF 2.0 or CSV file of a locale",
      description:
        "Needs `translations:write`. The body is the file. Up to 500 units are applied at once " +
        "(200, with the report); a larger file is applied by a job (202, then " +
        "`GET /translations/imports/{id}`).",
      ...access.member(importOp.permission),
      request: {
        query: (importOp.input as z.ZodObject).omit({ content: true }),
        body: {
          required: true,
          content: {
            "application/xliff+xml": { schema: z.string() },
            "text/csv": { schema: z.string() },
          },
        },
      },
      responses: {
        200: {
          description: "Applied",
          content: { "application/json": { schema: importOp.output! } },
        },
        202: {
          description: "Stored, applied by a job",
          content: { "application/json": { schema: importOp.output! } },
        },
        ...errors(400, 401, 403, 404, 409, 413),
      },
    }),
    (async (c: any) => {
      const type = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (type && !IMPORT_TYPES.includes(type)) {
        throw new ServiceError("unsupported_media_type", 400, { field: "content-type" });
      }
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(await c.req.arrayBuffer());
      } catch {
        throw new ServiceError("invalid_encoding", 400);
      }
      const r = (await importOp.run(deps, callerOf(c), {
        ...c.req.valid("query"),
        content: text,
      })) as { mode: string };
      return c.json(r, r.mode === "job" ? 202 : 200);
    }) as never,
  );
}
