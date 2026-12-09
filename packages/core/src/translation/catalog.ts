/**
 * The translation operations: units, the glossary and the overrides of interface strings, each
 * with its permission, its input and output schemas, the service call that runs it and its route.
 * `/v1` routes and MCP's translation tools ("fetch missing or outdated fields in batches, write
 * translations in bulk, manage the glossary, override interface strings") are built from this
 * list. The export and the import of a file have routes of their own in the server: their body or
 * response is the file.
 */
import { uuid } from "@openodeon/schema";
import { z } from "zod";
import { defineOperations, type Operation, type TranslationServices } from "../operation.ts";
import { listSchema } from "../page.ts";
import { LIST_LIMIT_DEFAULT } from "../resources/schemas.ts";
import { valueHash } from "../write/hash.ts";
import {
  glossaryCreateSchema,
  glossaryHitSchema,
  glossaryListSchema,
  glossaryMatchSchema,
  glossaryPageSchema,
  glossaryTermSchema,
  glossaryUpdateSchema,
} from "./glossary.ts";
import {
  catalogMessageSchema,
  messagesQuerySchema,
  overrideKeySchema,
  overrideListSchema,
  overrideSchema,
  overrideValueSchema,
} from "./overrides.ts";
import {
  exportQuerySchema,
  importQuerySchema,
  importResultSchema,
  importStatusSchema,
  progressQuerySchema,
  progressSchema,
  unitPageSchema,
  unitQuerySchema,
  writeInputSchema,
  writeResultSchema,
} from "./schemas.ts";

export type TranslationOperation = Operation<{ translation: TranslationServices }>;

/** A string override's key in a path, and its event in the query, as the strings they are. */
const overrideParams = ["catalog", "locale", "messageId"];
const overrideEvent = z.object({ event: z.string().describe("The event (uuid).") });

const idInput = z.object({ id: uuid });
const exportOutput = z.object({ body: z.string(), contentType: z.string(), filename: z.string() });

let cached: TranslationOperation[] | null = null;

export function translationOperations(): TranslationOperation[] {
  cached ??= defineOperations("translation", [
    {
      name: "translations.listUnits",
      permission: "content:read",
      input: unitQuerySchema,
      output: unitPageSchema,
      http: {
        method: "get",
        path: "/translations/units",
        status: 200,
        summary: "Translation units of an event in a locale",
        query: true,
        limitDefault: LIST_LIMIT_DEFAULT,
        errors: [400, 401, 403, 404],
      },
      run: ({ translation }, ctx, a) => translation.translations.units(ctx, a),
    },
    {
      name: "translations.getProgress",
      permission: "content:read",
      input: progressQuerySchema,
      output: progressSchema,
      http: {
        method: "get",
        path: "/translations/progress",
        status: 200,
        summary: "Unit counts per locale and entity type",
        query: true,
        errors: [400, 401, 403, 404],
      },
      run: ({ translation }, ctx, a) => translation.translations.progress(ctx, a),
    },
    {
      name: "translations.updateUnits",
      permission: "translations:write",
      input: writeInputSchema,
      output: writeResultSchema,
      http: {
        method: "post",
        path: "/translations/units",
        status: 200,
        summary: "Write many translations",
        query: ["event"],
        body: true,
        errors: [400, 401, 403, 404, 413],
      },
      run: ({ translation }, ctx, a) => translation.translations.write(ctx, a),
    },
    {
      name: "translations.export",
      permission: "content:read",
      input: exportQuerySchema,
      output: exportOutput,
      http: { method: "get", path: "/translations/export", status: 200, custom: true },
      run: ({ translation }, ctx, a) => translation.translations.export(ctx, a),
    },
    {
      name: "translations.import",
      permission: "translations:write",
      input: importQuerySchema.extend({ content: z.string().describe("The XLIFF or CSV file") }),
      output: importResultSchema,
      http: { method: "post", path: "/translations/import", status: 200, custom: true },
      run: ({ translation }, ctx, { content, ...query }) =>
        translation.translations.import(ctx, query, content),
    },
    {
      name: "translations.getImport",
      permission: "content:read",
      input: idInput,
      output: importStatusSchema,
      http: {
        method: "get",
        path: "/translations/imports/{id}",
        status: 200,
        summary: "A translation import run by a job: progress and report",
        params: ["id"],
        errors: [401, 403, 404],
      },
      run: ({ translation }, ctx, a) => translation.translations.getImport(ctx, a.id),
    },
    {
      name: "glossary.list",
      permission: "content:read",
      input: glossaryListSchema,
      output: glossaryPageSchema,
      http: {
        method: "get",
        path: "/glossary",
        status: 200,
        summary: "List glossary terms",
        query: true,
        limitDefault: LIST_LIMIT_DEFAULT,
        errors: [400, 401, 403],
      },
      run: ({ translation }, ctx, a) => translation.glossary.list(ctx, a),
    },
    {
      name: "glossary.get",
      permission: "content:read",
      input: idInput,
      output: glossaryTermSchema,
      http: {
        method: "get",
        path: "/glossary/{id}",
        status: 200,
        summary: "Get a glossary term",
        params: ["id"],
        errors: [401, 403, 404],
      },
      run: ({ translation }, ctx, a) => translation.glossary.get(ctx, a.id),
    },
    {
      name: "glossary.create",
      permission: "translations:write",
      input: glossaryCreateSchema,
      output: glossaryTermSchema,
      http: {
        method: "post",
        path: "/glossary",
        status: 201,
        summary: "Create a glossary term",
        body: true,
        errors: [400, 401, 403, 409, 413],
      },
      run: ({ translation }, ctx, a) => translation.glossary.create(ctx, a),
    },
    {
      name: "glossary.update",
      permission: "translations:write",
      input: z.object({ id: uuid, changes: glossaryUpdateSchema }),
      output: glossaryTermSchema,
      http: {
        method: "patch",
        path: "/glossary/{id}",
        status: 200,
        summary: "Update a glossary term",
        params: ["id"],
        body: "changes",
        errors: [400, 401, 403, 404, 409, 413],
      },
      run: ({ translation }, ctx, a) => translation.glossary.update(ctx, a.id, a.changes),
    },
    {
      name: "glossary.delete",
      permission: "translations:write",
      confirm: true,
      input: idInput,
      output: null,
      http: {
        method: "delete",
        path: "/glossary/{id}",
        status: 204,
        summary: "Delete a glossary term",
        params: ["id"],
        errors: [401, 403, 404],
      },
      run: ({ translation }, ctx, a) => translation.glossary.delete(ctx, a.id),
      async preview({ translation }, ctx, a, action) {
        const term = (await translation.glossary.get(ctx, a.id)) as Record<string, unknown>;
        return {
          preview: {
            action,
            items: [{ id: term.id, label: term.term, updatedAt: term.updatedAt }],
          },
          state: valueHash(term),
          apply: a,
        };
      },
    },
    {
      name: "glossary.match",
      permission: "content:read",
      input: glossaryMatchSchema,
      output: z.object({ items: z.array(glossaryHitSchema) }),
      http: {
        method: "post",
        path: "/glossary/match",
        status: 200,
        summary: "Glossary terms found in a text",
        body: true,
        errors: [400, 401, 403, 413],
      },
      run: ({ translation }, ctx, a) => translation.glossary.match(ctx, a),
    },
    {
      name: "stringOverrides.list",
      permission: "content:read",
      input: overrideListSchema,
      output: listSchema(overrideSchema),
      http: {
        method: "get",
        path: "/string-overrides",
        status: 200,
        summary: "List an event's string overrides",
        tag: "string-overrides",
        query: true,
        errors: [400, 401, 403, 404],
      },
      run: ({ translation }, ctx, a) => translation.stringOverrides.list(ctx, a),
    },
    {
      name: "stringOverrides.listMessages",
      permission: "content:read",
      input: messagesQuerySchema,
      output: listSchema(catalogMessageSchema),
      http: {
        method: "get",
        path: "/string-overrides/messages",
        status: 200,
        summary: "Messages of a catalog that can be overridden",
        tag: "string-overrides",
        query: true,
        errors: [400, 401, 403, 404],
      },
      run: ({ translation }, ctx, a) => translation.stringOverrides.messages(ctx, a),
    },
    {
      name: "stringOverrides.get",
      permission: "content:read",
      input: overrideKeySchema,
      output: overrideSchema,
      http: {
        method: "get",
        path: "/string-overrides/{catalog}/{locale}/{messageId}",
        status: 200,
        summary: "Get a string override",
        tag: "string-overrides",
        params: overrideParams,
        query: overrideEvent,
        errors: [400, 401, 403, 404],
      },
      run: ({ translation }, ctx, a) => translation.stringOverrides.get(ctx, a),
    },
    {
      name: "stringOverrides.update",
      permission: "translations:write",
      input: overrideKeySchema.extend(overrideValueSchema.shape),
      output: overrideSchema,
      http: {
        method: "put",
        path: "/string-overrides/{catalog}/{locale}/{messageId}",
        status: 200,
        summary: "Set a string override",
        tag: "string-overrides",
        params: overrideParams,
        query: overrideEvent,
        body: z.object({ value: z.string() }),
        errors: [400, 401, 403, 404, 413],
      },
      run: ({ translation }, ctx, { value, ...key }) =>
        translation.stringOverrides.set(ctx, key, { value }),
    },
    {
      name: "stringOverrides.delete",
      permission: "translations:write",
      confirm: true,
      input: overrideKeySchema,
      output: null,
      http: {
        method: "delete",
        path: "/string-overrides/{catalog}/{locale}/{messageId}",
        status: 204,
        summary: "Remove a string override",
        tag: "string-overrides",
        params: overrideParams,
        query: overrideEvent,
        errors: [400, 401, 403, 404],
      },
      run: ({ translation }, ctx, a) => translation.stringOverrides.delete(ctx, a),
      async preview({ translation }, ctx, a, action) {
        const o = (await translation.stringOverrides.get(ctx, a)) as Record<string, unknown>;
        return {
          preview: { action, items: [{ ...a, value: o.value, updatedAt: o.updatedAt }] },
          state: valueHash(o),
          apply: a,
        };
      },
    },
  ]);
  return cached;
}
