/**
 * Media beyond the generic resource routes of content.ts. Registered before them, so
 * `/media/unused` is not read as `/media/{id}`.
 *
 *   POST /v1/media/upload                  multipart upload (`file`, optional `alt`, `credit`)
 *   POST /v1/media/upload-links            an address that takes a file, for a client that cannot upload
 *   PUT  /v1/media/upload-links/file       the file, for the holder of such an address (`token`)
 *   POST /v1/media/import                  the server fetches a URL into the library
 *   GET  /v1/media/unused                  live media nothing refers to
 *   POST /v1/media/unused/delete           delete those of `ids` still unused
 *   GET  /v1/media/{id}/usage              where an item is used
 *
 * Public, for anyone holding a media item's `url` (no session; cacheable as immutable):
 *
 *   GET  /v1/media-files/{org}/{id}/{signature}             the original file
 *   GET  /v1/media-files/{org}/{id}/{signature}/{variant}   a resized image
 *
 * A width off the ladder is answered with a permanent redirect to the ladder width's URL, so a
 * cache in front holds each render under one URL only.
 *
 * The list, get, update (alt text, credit), delete and restore of media stay content.ts's.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  ATTACHMENT_TYPES,
  formatVariant,
  LIST_LIMIT_DEFAULT,
  mediaOperations,
  parseVariant,
  ServiceError,
  UNUSED_LIMIT_DEFAULT,
  VARIANT_QUALITIES,
  VARIANT_QUALITY_DEFAULT,
  VARIANT_SIZES,
} from "@openodeon/core";
import { Media } from "@openodeon/schema";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { whole } from "../body.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errorSchema, errors, fail } from "./errors.ts";
import { etagHeader, withLimitDefault } from "./openapi.ts";
import { callerOf } from "./org.ts";

const IMMUTABLE = "public, max-age=31536000, immutable";
/** Multipart framing around the file. */
const MULTIPART_OVERHEAD = 1024 * 1024;
const JSON_MAX = 1024 * 1024;

/**
 * Headers of every public media response: never run as a page, embeddable from any origin.
 *
 * SVG is stored as uploaded, not sanitized: a sanitized SVG can change meaning between sanitizer
 * versions. These headers make it safe instead. A browser that navigates to one downloads it
 * rather than running it on this origin, which holds the session cookie, and an SVG in `<img>`
 * never runs scripts.
 */
function publicHeaders(c: Context, contentType: string) {
  c.header("content-type", contentType);
  c.header("cache-control", IMMUTABLE);
  c.header("x-content-type-options", "nosniff");
  c.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  c.header("cross-origin-resource-policy", "cross-origin");
  c.header("access-control-allow-origin", "*");
  if (ATTACHMENT_TYPES.includes(contentType)) c.header("content-disposition", "attachment");
}

/**
 * The part of a file a `Range` header asks for: one range of bytes, `a-b`, `a-` or `-n`. Null for
 * no header and for anything else (several ranges, another unit), which is answered with the
 * whole file, as the header allows. `"unsatisfiable"` when the range starts past the end.
 */
export function byteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "unsatisfiable" | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") {
    const last = Number(m[2]);
    if (last === 0) return "unsatisfiable";
    return { start: Math.max(0, size - last), end: size - 1 };
  }
  const start = Number(m[1]);
  if (start >= size) return "unsatisfiable";
  const end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  return end < start ? null : { start, end };
}

const notModified = (c: Context, etag: string) => {
  const h = c.req.header("if-none-match");
  return !!h && h.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
};

const textField = (name: string) =>
  z
    .string()
    .optional()
    .openapi({
      description: `The ${name} as JSON, \`{ "<locale>": "<text>" }\`.`,
      example: '{"en":"The main stage at night"}',
    });

function parseText(raw: unknown, field: "alt" | "credit") {
  if (raw === undefined || raw === "") return undefined;
  let v: unknown;
  try {
    v = JSON.parse(String(raw));
  } catch {
    throw new ServiceError("invalid_body", 400, { field });
  }
  const r = Media.schema.shape[field].safeParse(v);
  if (!r.success) throw new ServiceError("invalid_body", 400, { field });
  return r.data;
}

const fileResponses = {
  304: { description: "Not modified (If-None-Match)", headers: etagHeader },
  404: {
    description: "No such item, a wrong signature, or a deleted item (`not_found`)",
    content: { "application/json": { schema: errorSchema } },
  },
};

export function mediaRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "media">) {
  const ops = Object.fromEntries(mediaOperations().map((o) => [o.name, o]));
  const jsonLimit = bodyLimit({
    maxSize: JSON_MAX,
    onError: (c) => fail(c, 413, "payload_too_large"),
  });
  const uploadLimit: MiddlewareHandler<V1Env> = (c, next) =>
    bodyLimit({
      maxSize: deps.media.maxBytes + MULTIPART_OVERHEAD,
      // `max` is the largest file in bytes, so a client can say the limit.
      onError: (cc) => fail(cc, 413, "payload_too_large", { max: deps.media.maxBytes }),
    })(c, next);
  app.use("/media/upload", uploadLimit);
  app.use("/media/upload-links/file", (c, next) =>
    bodyLimit({
      maxSize: deps.media.maxBytes,
      onError: (cc) => fail(cc, 413, "payload_too_large", { max: deps.media.maxBytes }),
    })(c, next),
  );
  app.use("/media/import", jsonLimit);
  app.use("/media/unused/delete", jsonLimit);

  app.openapi(
    createRoute({
      method: "post",
      path: "/media/upload",
      operationId: "media.upload",
      tags: ["media"],
      summary: "Upload a file to the media library",
      description:
        "Needs `media:write`. The type is sniffed from the bytes (JPEG, PNG, WebP, AVIF, GIF, SVG, PDF, MP4, WebM); the `Content-Type` of the part is ignored. Images are measured. The same bytes uploaded again reuse the stored file.",
      ...access.member("media:write"),
      request: {
        body: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: z.object({
                file: z.any().openapi({ type: "string", format: "binary" }),
                alt: textField("alternative text"),
                credit: textField("credit"),
              }),
            },
          },
        },
      },
      responses: {
        201: {
          description: "The new media item",
          headers: etagHeader,
          content: { "application/json": { schema: ops.importUrl!.output! } },
        },
        ...errors(400, 401, 403, 413, 422),
      },
    }),
    (async (c: Context<V1Env>) => {
      const form = await c.req.parseBody().catch(() => {
        throw new ServiceError("invalid_body", 400);
      });
      const file = form.file;
      if (!(file instanceof File)) throw new ServiceError("invalid_body", 400, { field: "file" });
      if (file.size > deps.media.maxBytes) {
        return fail(c, 413, "payload_too_large", { max: deps.media.maxBytes });
      }
      const text = { alt: parseText(form.alt, "alt"), credit: parseText(form.credit, "credit") };
      const bytes = new Uint8Array(await file.arrayBuffer());
      const r = await deps.media.service.upload(callerOf(c), bytes, text);
      c.header("etag", `"${r.updatedAt}"`);
      return c.json(r, 201);
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/media/upload-links",
      operationId: "media.createUploadLink",
      tags: ["media"],
      summary: "Make an address that takes a file into the media library",
      description:
        "Needs `media:write`. For a client that cannot send a file with its own credentials, an MCP agent above all: it sends the file to `url` itself (`PUT /v1/media/upload-links/file`). The link lasts 15 minutes, takes any number of files until then and cannot be revoked before; whoever holds it uploads as the member who made it. Audited as `media.upload_link`, without the token.",
      ...access.member(ops.createUploadLink!.permission),
      responses: {
        201: {
          description: "The upload link",
          content: { "application/json": { schema: ops.createUploadLink!.output! } },
        },
        ...errors(401, 403, 409),
      },
    }),
    (async (c: Context<V1Env>) => {
      c.header("cache-control", "private, no-store");
      return c.json(await deps.media.service.createUploadLink(callerOf(c)), 201);
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/media/upload-links/file",
      operationId: "media.uploadWithLink",
      tags: ["media"],
      summary: "Upload a file to the media library, for the holder of an upload link",
      description:
        "Public: the token is the caller's right to upload. The request's body is the file, checked as `POST /v1/media/upload` checks it (the type is sniffed from the bytes, images are measured, the same bytes reuse the stored file), and the answer is the new media item; its alt text and credit are set with `PATCH /v1/media/{id}`. The upload is the member's who made the link, with the role they hold now: `403 not_a_member` once they left the organization, `403 forbidden` once their role lost `media:write`. `401 upload_link_invalid` for a token this install did not sign, `410 upload_link_expired` once its time has passed.",
      ...access.public,
      request: {
        query: z.object({
          token: z.string().openapi({
            description: "`{payload}.{expiry}.{signature}`, from an upload link's `url`",
          }),
        }),
        body: {
          required: true,
          content: {
            "application/octet-stream": {
              schema: z.string().openapi({ format: "binary" }),
            },
          },
        },
      },
      responses: {
        201: {
          description: "The new media item",
          headers: etagHeader,
          content: { "application/json": { schema: ops.importUrl!.output! } },
        },
        ...errors(400, 401, 403, 410, 413, 422, 503),
      },
    }),
    (async (c: any) => {
      // Before the token is read: a refusal says nothing a cache should keep.
      c.header("cache-control", "private, no-store");
      const caller = await deps.media.uploadLinkCaller(c.req.valid("query").token);
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      if (bytes.byteLength === 0) return fail(c, 400, "empty_body");
      const r = await deps.media.service.upload(
        { ...caller, requestId: c.get("requestId") },
        bytes,
      );
      c.header("etag", `"${r.updatedAt}"`);
      return c.json(r, 201);
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/media/import",
      operationId: "media.import",
      tags: ["media"],
      summary: "Add a file from a URL to the media library",
      description:
        "Needs `media:write`. The server fetches the URL: http(s) on ports 80 and 443, public addresses only (after DNS resolution and on every redirect), at most 3 redirects, the upload size limit and 15 seconds. The file is then checked like an upload.",
      ...access.member(ops.importUrl!.permission),
      request: {
        body: { required: true, content: { "application/json": { schema: ops.importUrl!.input } } },
      },
      responses: {
        201: {
          description: "The new media item",
          headers: etagHeader,
          content: { "application/json": { schema: ops.importUrl!.output! } },
        },
        ...errors(400, 401, 403, 413, 422),
      },
    }),
    (async (c: Context<V1Env>) => {
      const body = c.req.valid("json" as never) as {
        url: string;
        alt?: Record<string, string>;
        credit?: Record<string, string>;
      };
      const r = await deps.media.service.importUrl(callerOf(c), body.url, {
        alt: body.alt,
        credit: body.credit,
      });
      c.header("etag", `"${r.updatedAt}"`);
      return c.json(r, 201);
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/media/unused",
      operationId: "media.unused",
      tags: ["media"],
      summary: "List media nothing refers to",
      description:
        "Needs `content:read`. Live media that no live row refers to: no media field of any entity, no `x-odeon-ref: media` value in a custom collection item, and no `media:<id>` in a markdown field, in any locale. Oldest first.",
      ...access.member(ops.listUnused!.permission),
      request: {
        query: withLimitDefault(ops.listUnused!.input as z.ZodObject, UNUSED_LIMIT_DEFAULT),
      },
      responses: {
        200: {
          description: "A page of unused media",
          content: { "application/json": { schema: ops.listUnused!.output! } },
        },
        ...errors(400, 401, 403),
      },
    }),
    (async (c: Context<V1Env>) => {
      const q = c.req.query();
      return c.json(
        await deps.media.service.listUnused(callerOf(c), {
          cursor: q.cursor,
          limit: q.limit === undefined ? undefined : Number(q.limit),
        }),
        200,
      );
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/media/unused/delete",
      operationId: "media.unusedDelete",
      tags: ["media"],
      summary: "Delete unused media",
      description:
        "Needs `media:write`. Deletes (keeps as tombstones) those of `ids` that are still unused, checked again in the same transaction. MCP tools confirm it before applying. `GET /v1/media/{id}/usage` tells where an item left in `inUse` is used.",
      ...access.member(ops.deleteUnused!.permission),
      request: {
        body: {
          required: true,
          content: { "application/json": { schema: ops.deleteUnused!.input } },
        },
      },
      responses: {
        200: {
          description: "What was deleted and what was left",
          content: { "application/json": { schema: ops.deleteUnused!.output! } },
        },
        ...errors(400, 401, 403, 413),
      },
    }),
    (async (c: Context<V1Env>) => {
      const body = c.req.valid("json" as never) as { ids: string[] };
      return c.json(await deps.media.service.deleteUnused(callerOf(c), body.ids), 200);
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/media/{id}/usage",
      operationId: "media.listUsage",
      tags: ["media"],
      summary: "List where a media item is used",
      description:
        "Needs `content:read`. The live rows referring to the item, drafts included, one entry per item and field: a media field of an entity (`kind: field`), `media:<id>` in a markdown field with the locales of the texts (`markdown`), or a value a custom collection's schema marks `x-odeon-ref: media` with its path (`collection`). Each entry has the item's resource, id, label (in `locale` when translated), owner and whether it is a draft. Ordered by resource, item, field and path. Empty exactly when `GET /v1/media/unused` lists the item. An unknown or deleted item is `not_found`, as for `GET /v1/media/{id}`.",
      ...access.member(ops.listUsage!.permission),
      request: {
        params: z.object({ id: z.string().openapi({ description: "The media item's id" }) }),
        query: withLimitDefault(
          (ops.listUsage!.input as z.ZodObject).omit({ id: true }),
          LIST_LIMIT_DEFAULT,
        ),
      },
      responses: {
        200: {
          description: "A page of the items referring to it",
          content: { "application/json": { schema: ops.listUsage!.output! } },
        },
        ...errors(400, 401, 403, 404),
      },
    }),
    (async (c: Context<V1Env>) => {
      const q = c.req.query();
      return c.json(
        await deps.media.service.listUsage(callerOf(c), c.req.param("id")!, {
          locale: q.locale,
          cursor: q.cursor,
          limit: q.limit === undefined ? undefined : Number(q.limit),
        }),
        200,
      );
    }) as never,
  );

  const fileParams = z.object({
    org: z.string().openapi({ description: "The organization's id" }),
    id: z.string().openapi({ description: "The media item's id" }),
    signature: z.string(),
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/media-files/{org}/{id}/{signature}",
      operationId: "mediaFiles.original",
      tags: ["media"],
      summary: "A media item's original file (its `url`)",
      description:
        "Public. Cached as immutable: the URL changes when the file does. SVG and PDF are sent as attachments, and nothing is served as a page of this origin. A `Range` of one span of bytes is answered with `206`, which a browser needs to play a video.",
      ...access.public,
      request: { params: fileParams },
      responses: {
        200: { description: "The file, with the type sniffed at upload", headers: etagHeader },
        206: { description: "The bytes of the `Range` asked for, with `Content-Range`" },
        416: { description: "The `Range` starts past the end of the file" },
        ...fileResponses,
      },
    }),
    (async (c: Context<V1Env>) => {
      const p = c.req.param() as { org: string; id: string; signature: string };
      const m = await deps.media.delivery.find(p.org, p.id, p.signature);
      if (!m) return fail(c, 404, "not_found");
      const etag = `"${m.sha256}"`;
      publicHeaders(c, m.contentType);
      c.header("etag", etag);
      c.header("accept-ranges", "bytes");
      if (notModified(c, etag)) return c.body(null, 304);
      const range = byteRange(c.req.header("range"), m.size);
      if (range === "unsatisfiable") {
        c.header("content-range", `bytes */${m.size}`);
        return c.body(null, 416);
      }
      const obj = await deps.media.delivery.original(m, range ?? undefined);
      if (!obj) return fail(c, 404, "not_found");
      if (range) {
        c.header("content-range", `bytes ${range.start}-${range.end}/${m.size}`);
        c.header("content-length", String(range.end - range.start + 1));
        return c.body(obj.body, 206);
      }
      c.header("content-length", String(m.size));
      return c.body(obj.body, 200);
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/media-files/{org}/{id}/{signature}/{variant}",
      operationId: "mediaFiles.variant",
      tags: ["media"],
      summary: "A resized image of a media item",
      description:
        "Public. `variant` is `w<width>[-h<height>][-cover][-q<quality>].<format>`: " +
        `widths and heights from ${VARIANT_SIZES.join(", ")} (another width is redirected, \`308\`, to the next, or the largest); ` +
        `quality ${VARIANT_QUALITIES.filter((q) => q !== VARIANT_QUALITY_DEFAULT).join(", ")} ` +
        `(${VARIANT_QUALITY_DEFAULT} when absent, never written); format \`avif\`, \`webp\`, \`jpeg\` or \`png\`. ` +
        "Written one way only. Never larger than the original. Rendered once, then read from the file store. Cached as immutable.",
      ...access.public,
      request: {
        params: fileParams.extend({
          variant: z.string().openapi({ example: "w640-h360-cover.webp" }),
        }),
      },
      responses: {
        200: { description: "The image", headers: etagHeader },
        308: {
          description:
            "A width off the ladder: `Location` is the same variant at the ladder width, relative to this URL, with the same query",
          headers: z.object({ location: z.string() }),
        },
        ...fileResponses,
        400: {
          description:
            "Not a variant this server makes (`invalid_variant`), or a file without variants such as a PDF (`no_variants`)",
          content: { "application/json": { schema: errorSchema } },
        },
        502: {
          description: "The image could not be rendered (`variant_failed`)",
          content: { "application/json": { schema: errorSchema } },
        },
      },
    }),
    (async (c: Context<V1Env>) => {
      const p = c.req.param() as { org: string; id: string; signature: string; variant: string };
      // Off the ladder: the one URL of that render, relative so it holds behind a proxy's prefix.
      const v = parseVariant(p.variant);
      const ladder = v && formatVariant(v);
      if (ladder && ladder !== p.variant) {
        c.header("cache-control", IMMUTABLE);
        c.header("access-control-allow-origin", "*");
        c.header("location", `${ladder}${new URL(c.req.url).search}`);
        return c.body(null, 308);
      }
      const m = await deps.media.delivery.find(p.org, p.id, p.signature);
      if (!m) return fail(c, 404, "not_found");
      const r = await deps.media.delivery.variant(m, p.variant);
      if (!r.ok) return fail(c, r.code === "variant_failed" ? 502 : 400, r.code);
      publicHeaders(c, r.contentType);
      c.header("etag", r.etag);
      if (notModified(c, r.etag)) return c.body(null, 304);
      return c.body(whole(r.bytes as Uint8Array<ArrayBuffer>), 200);
    }) as never,
  );
}
