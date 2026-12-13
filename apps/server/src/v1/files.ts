/**
 * Raw file storage of the active organization: what imports read (`fileId` of POST /v1/imports),
 * and what the generic `POST /v1/media` describes. Media uploads have their own routes (media.ts).
 *
 *   POST /v1/files        the body is the file
 *   GET  /v1/files/{id}   the file, served so that it never runs as a page of this origin
 *
 * Bytes of a type the media library holds are checked as a media upload is: the type is
 * the sniffed one, an image must decode and stay within the pixel limit (its size and ThumbHash
 * are kept with the file), and an SVG must declare no entities. Such a file needs `media:write`. Any other file is an import's: it keeps the
 * request's `Content-Type`, unless that names a library type, and needs `import:run`. So a file
 * whose type is a library type is always one the server sniffed and inspected.
 */
import { createHash, randomUUID } from "node:crypto";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { assertStorageRoom, auditIn, MEDIA_TYPES, requirePermission } from "@openodeon/core";
import { schema, withOrg } from "@openodeon/db";
import { eq } from "drizzle-orm";
import { bodyLimit } from "hono/body-limit";
import { inspect } from "../media/inspect.ts";
import { sniff } from "../media/sniff.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";
import { etagHeader } from "./openapi.ts";
import { callerOf } from "./org.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const binary = z.string().openapi({ format: "binary" });

/**
 * Types a file is served with. They are inert where a page of this origin could load them: a
 * script or a stylesheet with any of them is refused under `nosniff`. Anything else is served as
 * `application/octet-stream`.
 */
const SERVED_TYPES: ReadonlySet<string> = new Set([
  ...MEDIA_TYPES,
  "text/csv",
  "text/calendar",
  "text/plain",
  "application/json",
]);

const storedFileSchema = z
  .object({
    id: z.uuid(),
    contentType: z.string().openapi({
      description:
        "The type sniffed from the bytes for a type the media library holds; otherwise the request's Content-Type, without parameters",
    }),
    size: z.number().int().openapi({ description: "Bytes" }),
    sha256: z.string().openapi({ description: "Lowercase hex sha256 of the bytes" }),
    createdAt: z.string(),
  })
  .openapi("StoredFile");

export function fileRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "db" | "storage" | "config">,
) {
  // The largest file accepted is the configuration's (`ODEON_FILES_MAX_BYTES`).
  app.use("/files", (c, next) =>
    bodyLimit({
      maxSize: deps.config.files.maxBytes,
      onError: (cc) => fail(cc, 413, "payload_too_large"),
    })(c, next),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/files",
      operationId: "files.upload",
      tags: ["files"],
      summary: "Store a file",
      description:
        'Needs `media:write` for bytes of a type the media library holds, `import:run` for any other file. A library file is checked as `POST /v1/media/upload` checks it: its type is sniffed from the bytes, an image must decode (`422 unreadable_image`) and be at most 100 megapixels (`422 image_too_large`), and an SVG declaring entities is `422 unsupported_type`. Any other file keeps its `Content-Type` (`application/octet-stream` when absent, or when it names a library type the bytes are not). Imports read it by id (`fileId`); `POST /v1/media` describes a library file. `403 limit_reached` with `limit: "storage_bytes"` when the file would take the organization past its storage limit.',
      // Either permission lets the bytes in; which one the file needs is known once they are read.
      ...access.member("import:run", "media:write"),
      request: {
        body: {
          required: true,
          content: { "application/octet-stream": { schema: binary } },
        },
      },
      responses: {
        201: {
          description: "The stored file",
          content: { "application/json": { schema: storedFileSchema } },
        },
        ...errors(400, 401, 403, 413, 422),
      },
    }),
    (async (c: any) => {
      const orgId = c.get("orgId") as string;
      const caller = callerOf(c);
      const body = new Uint8Array(await c.req.arrayBuffer());
      if (body.byteLength === 0) return fail(c, 400, "empty_body");
      let contentType: string;
      let size: { width?: number; height?: number; thumbhash?: string } = {};
      if (sniff(body)) {
        requirePermission(caller, "media:write");
        const found = await inspect(body);
        contentType = found.contentType;
        size = { width: found.width, height: found.height, thumbhash: found.thumbhash };
      } else {
        requirePermission(caller, "import:run");
        const claimed = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
        contentType =
          claimed && !MEDIA_TYPES.includes(claimed) ? claimed : "application/octet-stream";
      }
      const id = randomUUID();
      const key = `${orgId}/${id}`;
      const sha256 = createHash("sha256").update(body).digest("hex");
      // The organization's storage_bytes limit: checked before the bytes are stored, and again,
      // under the limit's lock, with the record.
      await withOrg(deps.db, orgId, (tx) => assertStorageRoom(tx, orgId, body.byteLength));
      await deps.storage.put(key, body, contentType);
      try {
        const [row] = await withOrg(deps.db, orgId, async (tx) => {
          await assertStorageRoom(tx, orgId, body.byteLength);
          const rows = await tx
            .insert(schema.files)
            .values({
              id,
              orgId,
              key,
              contentType,
              size: body.byteLength,
              sha256,
              width: size.width ?? null,
              height: size.height ?? null,
              thumbhash: size.thumbhash ?? null,
              createdBy: c.get("userId"),
            })
            .returning();
          await auditIn(tx, caller, {
            action: "file.upload",
            entityType: "file",
            entityId: id,
            summary: { contentType, size: body.byteLength, sha256 },
          });
          return rows;
        });
        return c.json(
          {
            id: row!.id,
            contentType: row!.contentType,
            size: row!.size,
            sha256: row!.sha256,
            createdAt: row!.createdAt,
          },
          201,
        );
      } catch (err) {
        await deps.storage.delete(key).catch(() => {});
        throw err;
      }
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/files/{id}",
      operationId: "files.get",
      tags: ["files"],
      summary: "Download a stored file",
      description:
        "Needs `content:read` for a file of a type the media library holds, `import:run` for any other. Always sent as an attachment, with `X-Content-Type-Options: nosniff` and a sandboxing `Content-Security-Policy`. The stored type is sent for library types, CSV, iCalendar, plain text and JSON; `application/octet-stream` for anything else.",
      // Either permission may open a file; which one it needs is known once it is found.
      ...access.member("content:read", "import:run"),
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: {
          description: "The file",
          headers: etagHeader,
          content: { "application/octet-stream": { schema: binary } },
        },
        ...errors(401, 403, 404),
      },
    }),
    (async (c: any) => {
      const caller = callerOf(c);
      const id = c.req.param("id") as string;
      if (!UUID.test(id)) return fail(c, 404, "not_found");
      const [row] = await withOrg(deps.db, c.get("orgId") as string, (tx) =>
        tx.select().from(schema.files).where(eq(schema.files.id, id)).limit(1),
      );
      if (!row) return fail(c, 404, "not_found");
      // A library file is what media items show; any other file is an import's.
      requirePermission(
        caller,
        MEDIA_TYPES.includes(row.contentType) ? "content:read" : "import:run",
      );
      const obj = await deps.storage.get(row.key);
      if (!obj) return fail(c, 404, "not_found");
      // Served from the API origin, next to the admin: never as a page, a script or a stylesheet.
      return c.body(obj.body, 200, {
        "content-type": SERVED_TYPES.has(row.contentType)
          ? row.contentType
          : "application/octet-stream",
        "content-length": String(row.size),
        "content-disposition": "attachment",
        etag: `"${row.sha256}"`,
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "x-content-type-options": "nosniff",
      });
    }) as never,
  );
}
