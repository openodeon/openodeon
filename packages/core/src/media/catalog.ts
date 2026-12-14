/**
 * The media operations beyond the generic ones, in the resource catalog's shape, so
 * MCP tools, the SDK and the admin find them next to `media`'s list, get, update and delete:
 *
 * - `createUploadLink`: an address the caller sends a file to itself (`upload-link.ts`);
 * - `importUrl`: the server fetches an image or PDF from a URL into the library;
 * - `listUnused`: live media nothing refers to;
 * - `listUsage`: where one item is used, the other side of `listUnused`;
 * - `deleteUnused`: deletes those of the given ids that are still unused (an MCP tool confirms).
 *
 * Setting alt text and credits is the generic `update`. Multipart upload is an HTTP route only
 * (`POST /v1/media/upload`): a tool call cannot carry the bytes, so an MCP client asks for an
 * upload link and sends the file to it. The server writes the routes of these five beside it,
 * with the limits of an install's media.
 */
import { localeTag, Media, utcInstant, uuid } from "@openodeon/schema";
import { z } from "zod";
import { defineOperations, type Operation } from "../operation.ts";
import { itemSummary } from "../preview.ts";
import { resourceDef } from "../resources/defs.ts";
import type { Services } from "../resources/index.ts";
import { ServiceError } from "../errors.ts";
import { valueHash } from "../write/hash.ts";
import { LIST_LIMIT_MAX, pageSchema, resourceSchema } from "../resources/schemas.ts";
import { DELETE_UNUSED_MAX, UNUSED_LIMIT_MAX, type MediaService } from "./service.ts";

const shape = Media.schema.shape;

export const uploadLinkSchema = z
  .object({
    url: z
      .string()
      .describe(
        "Where to send the file: `PUT` its bytes as the request's body. Anyone holding it adds files to the library until it expires.",
      ),
    expiresAt: utcInstant.describe("When the link stops working. It cannot be revoked before."),
    maxBytes: z.int().describe("The largest file it takes, in bytes."),
  })
  .meta({ id: "MediaUploadLink" });

export const importUrlSchema = z
  .object({
    url: z
      .url({ protocol: /^https?$/ })
      .max(2048)
      .describe(
        "An http(s) URL of a JPEG, PNG, WebP, AVIF, GIF, SVG or PDF. The server fetches it; private and local addresses are refused.",
      ),
    alt: shape.alt,
    credit: shape.credit,
  })
  .meta({ id: "MediaImportUrl" });

export const unusedQuerySchema = z
  .object({
    cursor: z.string().optional().describe("`nextCursor` of the previous page."),
    limit: z.coerce.number().int().min(1).max(UNUSED_LIMIT_MAX).optional(),
  })
  .meta({ id: "MediaUnusedQuery" });

export const deleteUnusedSchema = z
  .object({
    ids: z
      .array(uuid)
      .min(1)
      .max(DELETE_UNUSED_MAX)
      .describe("Media to delete. Those still referenced, or not found, are left alone."),
  })
  .meta({ id: "MediaDeleteUnused" });

export const deleteUnusedResultSchema = z
  .object({
    deleted: z.array(uuid),
    inUse: z.array(uuid),
    notFound: z.array(uuid),
  })
  .meta({ id: "MediaDeleteUnusedResult" });

export const usageQuerySchema = z
  .object({
    id: uuid.describe("The media item."),
    locale: localeTag.optional().describe("Locale of labels that are translated."),
    cursor: z.string().optional().describe("`nextCursor` of the previous page."),
    limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).optional(),
  })
  .meta({ id: "MediaUsageQuery" });

export const usageSchema = z
  .object({
    resource: z
      .string()
      .describe(
        "The referring item's resource in the catalog: `sessions`, `collection-items`, `site` for the site document of an event or `app` for its app document",
      ),
    entityType: z
      .string()
      .describe("Its entity type, as the audit log names it: `session`, `collection_item`"),
    id: uuid,
    label: z
      .string()
      .nullable()
      .describe("Its name or title now, as the audit log labels it; null when it has none"),
    kind: z
      .enum(["field", "markdown", "collection"])
      .describe(
        "`field`: a media field (`imageId`); `markdown`: `media:<id>` in a markdown text; `collection`: a value a custom collection's schema marks `x-odeon-ref: media`",
      ),
    field: z
      .string()
      .describe(
        "The field: `imageId`, `bio`, `data` for a custom item, `blocks` for a page whose blocks name it, or `liveVersion` for a site whose published version shows it",
      ),
    fieldLabelId: z
      .string()
      .nullable()
      .describe("Message id of the field's label in the admin catalog; null for a custom item"),
    path: z
      .string()
      .nullable()
      .describe(
        'For a custom item, the SQL/JSON path of the value in `data`: `$."logo"`, `$."gallery"[*]`',
      ),
    fieldTitle: z
      .string()
      .nullable()
      .describe("For a custom item, the schema's title of the value"),
    locales: z
      .array(z.string())
      .describe(
        "For a markdown field, the locales whose text refers to the item; for a media field per locale (a promo's image), the locales showing it; otherwise empty",
      ),
    eventId: z.uuid().nullable().describe("The event it belongs to"),
    editionId: z.uuid().nullable().describe("The edition it belongs to"),
    collectionId: z.uuid().nullable().describe("The custom collection it belongs to"),
    draft: z.boolean().describe("It has a status and it is `draft`"),
  })
  .meta({ id: "MediaUsage" });

export const usagePageSchema = z
  .object({
    items: z.array(usageSchema),
    nextCursor: z
      .string()
      .nullable()
      .describe("Pass as `cursor` for the next page; null on the last page."),
  })
  .meta({ id: "MediaUsagePage" });

/** The media operations beside `media`'s generic ones. */
export function mediaOperations(): Operation<{ media: MediaService; services: Services }>[] {
  const def = resourceDef("media");
  return defineOperations("resource", [
    {
      resource: "media",
      name: "createUploadLink",
      permission: "media:write",
      input: z.object({}),
      output: uploadLinkSchema,
      http: { method: "post", path: "/media/upload-links", status: 201, custom: true },
      run: ({ media }, ctx) => media.createUploadLink(ctx),
    },
    {
      resource: "media",
      name: "importUrl",
      permission: "media:write",
      input: importUrlSchema,
      output: resourceSchema(def),
      http: { method: "post", path: "/media/import", status: 201, custom: true },
      run: ({ media }, ctx, a) => media.importUrl(ctx, a.url, { alt: a.alt, credit: a.credit }),
    },
    {
      resource: "media",
      name: "listUnused",
      permission: "content:read",
      input: unusedQuerySchema,
      output: pageSchema(def),
      http: { method: "get", path: "/media/unused", status: 200, custom: true },
      run: ({ media }, ctx, a) => media.listUnused(ctx, a),
    },
    {
      resource: "media",
      name: "deleteUnused",
      permission: "media:write",
      confirm: true,
      input: deleteUnusedSchema,
      output: deleteUnusedResultSchema,
      http: { method: "post", path: "/media/unused/delete", status: 200, custom: true },
      run: ({ media }, ctx, a) => media.deleteUnused(ctx, a.ids),
      async preview({ services }, ctx, a, action) {
        const ids = Array.isArray(a.ids) ? (a.ids as string[]) : [];
        const items: Record<string, unknown>[] = [];
        const notFound: string[] = [];
        for (const id of ids) {
          try {
            items.push((await services.resource("media").get(ctx, id)) as Record<string, unknown>);
          } catch (err) {
            if (err instanceof ServiceError && err.code === "not_found") notFound.push(id);
            else throw err;
          }
        }
        return {
          preview: {
            action,
            items: items.map((m) => ({ ...itemSummary(m), contentType: m.contentType })),
            notFound,
            note: "Items found in use when applying are left alone.",
          },
          state: valueHash(items.map((m) => [m.id, m.updatedAt])),
          apply: a,
        };
      },
    },
    {
      resource: "media",
      name: "listUsage",
      permission: "content:read",
      input: usageQuerySchema,
      output: usagePageSchema,
      http: { method: "get", path: "/media/{id}/usage", status: 200, custom: true },
      run: ({ media }, ctx, { id, ...query }) => media.listUsage(ctx, id, query),
    },
  ]);
}
