/**
 * The machine-readable list of resources and operations. The `/v1` routes are built from
 * it; MCP tools, the TypeScript SDK and admin forms read the same list:
 *
 * - `resourceOperations()`: every resource with its operations (`Operation` in `../operation.ts`:
 *   zod schemas, the service call that runs each, its route and its preview);
 * - `resourceCatalog()`: the same as plain JSON with JSON Schemas (draft 2020-12), for generators;
 * - `operationOf()`: the operation a tool of the MCP tool list names.
 *
 * A resource's generic operations are made from its definition, here. Every operation names the
 * permission a caller needs to start it and whether an MCP tool must ask for confirmation first
 * (publishing, unpublishing and scheduling, one item or many at once, and deleting do). `purge` is
 * in the catalog for the routes and the SDK; it has no MCP tool (`trash:purge` is no token scope).
 */
import { utcInstant, uuid } from "@openodeon/schema";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { can } from "../access/permissions.ts";
import { appOperations } from "../app/catalog.ts";
import { auditResource } from "../audit/catalog.ts";
import { buildOperations } from "../builds/catalog.ts";
import { importOperations } from "../import/catalog.ts";
import { insightsOperations } from "../insights/catalog.ts";
import { mediaOperations } from "../media/catalog.ts";
import {
  catalogEntry,
  defineOperations,
  groupOf,
  needs,
  type HttpErrorStatus,
  type HttpRoute,
  type Operation,
  type OperationRef,
  type OperationServices,
  type OperationSpec,
  type Preview,
} from "../operation.ts";
import { itemSummary } from "../preview.ts";
import { pushOperations } from "../push/catalog.ts";
import { siteOperations } from "../site/catalog.ts";
import { ticketOperations } from "../tickets/catalog.ts";
import { translationOperations } from "../translation/catalog.ts";
import { valueHash } from "../write/hash.ts";
import {
  publishPermission,
  readPermission,
  writePermission,
  type ResourceDef,
  type ResourceScope,
} from "./define.ts";
import { feedOfWrites, resourceDefs } from "./defs.ts";
import type { Services } from "./index.ts";
import { mapOperations } from "./map-copy.ts";
import {
  bulkResultSchema,
  bulkBodySchema,
  createBodySchema,
  eventInput,
  inEvent,
  LIST_LIMIT_DEFAULT,
  listQuerySchema,
  pageSchema,
  publicationResultSchema,
  publicationSchema,
  reorderSchema,
  resourceSchema,
  scheduleSchema,
  updateSchema,
} from "./schemas.ts";
import type { Resource } from "./service.ts";
import { sessionOperations } from "./session-duplicate.ts";
import { ownerColumns } from "./store.ts";

export interface ResourceInfo {
  name: string;
  entity: string;
  entityType: string;
  scope: ResourceScope;
  /** Input field naming the owner of a new item. */
  parent: { field: string; kind: string } | null;
  /**
   * The feed its writes change (`collection:<key>` for custom collection items): the feed serving
   * it, or for the entries that put an item in editions, the item's.
   */
  feed: string | null;
  /**
   * Data that never becomes public: in no feed and closed to MCP. Its operations name
   * the permission each needs, the resource's own.
   */
  private: boolean;
  translatable: string[];
  hasStatus: boolean;
  hasPosition: boolean;
  /**
   * The generic operations its definition gives it, then its own: media's (`createUploadLink`, `importUrl`,
   * `listUnused`, `deleteUnused`, `listUsage`), maps' (`copy`, `rebuildTiles`) and sessions'
   * (`duplicate`).
   */
  operations: Operation[];
}

type ResourceServices = { services: Services };

/** Entries of a media item's usage a delete preview shows. */
const PREVIEW_USAGE_MAX = 20;

const idInput = z.object({ id: uuid });
const ifMatch = z
  .string()
  .optional()
  .describe("The `updatedAt` read; the write fails with 412 when the item changed since.");
/** The event a resource made in one is created in, as the string the query holds. */
const eventQuery = z.object({ event: z.string().describe("The event (uuid)") });

/** A translator may update the resource's translatable values (custom items: inside `data`). */
const translatorMay = (def: ResourceDef) =>
  def.translatable.length > 0 || def.hooks?.onlyTranslations !== undefined;

/** What a purge does, in every resource's route. */
const PURGE_NOTE =
  "Removes the item's row and everything it held; it cannot be restored. Its entries in editions " +
  "and the rows that belong to it go with it. The feeds keep serving its tombstone. " +
  "409 `not_deleted` unless it is deleted, `in_use` while another row points at it, and " +
  "`page_live` for a page the live site still shows. Not a token scope: no MCP tool. ";

function operationsOf(def: ResourceDef): Operation[] {
  const read = readPermission(def);
  const write = writePermission(def);
  const publish = publishPermission(def);
  const base = `/${def.name}`;
  const item = `${base}/{id}`;
  const resource = resourceSchema(def);
  const service = (s: ResourceServices) => s.services.resource(def.name);
  // A resource made in an event: the service takes the event as the items' parent.
  const parent = inEvent(def) ? def.parent!.field : null;
  /**
   * The route of an operation. `name` is the SDK's method, which is the operation's except where
   * the SDK already had another (`bulk`).
   */
  const route = (
    name: string,
    method: HttpRoute["method"],
    path: string,
    status: HttpRoute["status"],
    summary: string,
    errors: HttpErrorStatus[],
    request: Pick<HttpRoute, "params" | "query" | "limitDefault" | "body" | "ifMatch" | "etag">,
  ): HttpRoute => ({
    method,
    path,
    status,
    tag: def.name,
    operationId: `${groupOf(def.name)}.${name}`,
    summary: `${summary} (${def.entity.name})`,
    response: summary,
    errors,
    ...request,
  });

  /** One item as it is now; applying pins the version shown. */
  const itemPreview =
    (name: "delete" | "publish" | "unpublish" | "schedule") =>
    async (
      s: OperationServices,
      ctx: CallerContext,
      a: Record<string, unknown>,
      action: string,
    ): Promise<Preview> => {
      const found = (await service(s).get(ctx, String(a.id))) as Resource & Record<string, unknown>;
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (name === "publish") changes.status = { from: found.status, to: "published" };
      if (name === "unpublish") changes.status = { from: found.status, to: "draft" };
      if (name === "schedule") {
        changes.status = { from: found.status, to: "published" };
        changes.publishedAt = { from: found.publishedAt ?? null, to: a.publishedAt };
      }
      // Deleting media empties the fields that show it: the preview says where it is used.
      const usage =
        def.name === "media" && name === "delete" && can(ctx, "content:read")
          ? await s.media.listUsage(ctx, String(a.id), { limit: PREVIEW_USAGE_MAX })
          : null;
      return {
        preview: {
          action,
          resource: def.name,
          items: [itemSummary(found)],
          ...(name === "delete" ? { deletes: true } : { changes }),
          ...(usage ? { usedBy: usage.items, usedByMore: usage.nextCursor !== null } : {}),
        },
        state: valueHash(found.updatedAt),
        apply: { ...a, ifMatch: a.ifMatch ?? found.updatedAt },
      };
    };

  const ops: OperationSpec<ResourceServices>[] = [
    {
      name: "list",
      permission: read,
      input: listQuerySchema(def, ownerColumns(def)),
      output: pageSchema(def),
      http: route("list", "get", base, 200, "List", [400, 401, 403], {
        query: true,
        limitDefault: LIST_LIMIT_DEFAULT,
      }),
      run: (s, ctx, a) => service(s).list(ctx, a),
    },
    {
      name: "get",
      permission: read,
      input: idInput,
      output: resource,
      http: route("get", "get", item, 200, "Get one", [401, 403, 404], {
        params: ["id"],
        etag: true,
      }),
      run: (s, ctx, a) => service(s).get(ctx, a.id),
    },
    {
      name: "create",
      permission: write,
      input: parent ? createBodySchema(def).extend({ event: eventInput }) : createBodySchema(def),
      output: resource,
      http: route("create", "post", base, 201, "Create", [400, 401, 403, 409, 413, 422], {
        ...(parent ? { query: eventQuery, body: createBodySchema(def) } : { body: true }),
        etag: true,
      }),
      run: (s, ctx, a) => {
        if (!parent) return service(s).create(ctx, a);
        const { event, ...rest } = a;
        return service(s).create(ctx, { ...rest, [parent]: event });
      },
    },
    {
      name: "update",
      permission: write,
      alsoAllowed: translatorMay(def) ? ["translations:write"] : [],
      input: z.object({ id: uuid, ifMatch, changes: updateSchema(def) }),
      output: resource,
      http: route(
        "update",
        "patch",
        item,
        200,
        "Update (merge patch)",
        [400, 401, 403, 404, 409, 412, 413, 422],
        { params: ["id"], body: "changes", ifMatch: true, etag: true },
      ),
      run: (s, ctx, a) => service(s).update(ctx, a.id, a.changes, { ifMatch: a.ifMatch }),
    },
    {
      name: "delete",
      permission: write,
      confirm: true,
      input: z.object({ id: uuid, ifMatch }),
      output: null,
      http: route(
        "delete",
        "delete",
        item,
        204,
        "Delete (kept as a tombstone)",
        [401, 403, 404, 409, 412],
        { params: ["id"], ifMatch: true },
      ),
      run: (s, ctx, a) => service(s).delete(ctx, a.id, { ifMatch: a.ifMatch }),
      preview: itemPreview("delete"),
    },
  ];
  if (def.restore !== false) {
    ops.push({
      name: "restore",
      permission: write,
      input: idInput,
      output: resource,
      http: route(
        "restore",
        "post",
        `${item}/restore`,
        200,
        "Restore a deleted item",
        [401, 403, 404, 409, 412, 422],
        { params: ["id"], ifMatch: true },
      ),
      run: (s, ctx, a) => service(s).restore(ctx, a.id, { ifMatch: a.ifMatch }),
    });
  }
  if (def.purge !== false) {
    ops.push({
      name: "purge",
      permission: "trash:purge",
      input: idInput,
      output: null,
      http: route(
        "purge",
        "post",
        `${item}/purge`,
        204,
        "Remove a deleted item for good",
        [401, 403, 404, 409],
        { params: ["id"] },
      ),
      run: (s, ctx, a) => service(s).purge(ctx, a.id),
    });
  }
  if (def.hasPosition) {
    ops.push({
      name: "reorder",
      permission: write,
      input: reorderSchema,
      output: pageSchema(def),
      http: route(
        "reorder",
        "post",
        `${base}/reorder`,
        200,
        "Set positions",
        [400, 401, 403, 404, 409, 413],
        { body: true },
      ),
      run: (s, ctx, a) => service(s).reorder(ctx, a.items),
    });
  }
  if (def.hasStatus) {
    for (const [name, summary] of [
      ["publish", "Publish now"],
      ["unpublish", "Back to draft"],
    ] as const) {
      ops.push({
        name,
        permission: publish,
        confirm: true,
        input: z.object({ id: uuid, ifMatch }),
        output: resource,
        http: route(name, "post", `${item}/${name}`, 200, summary, [401, 403, 404, 412], {
          params: ["id"],
          ifMatch: true,
        }),
        run: (s, ctx, a) => service(s)[name](ctx, a.id, { ifMatch: a.ifMatch }),
        preview: itemPreview(name),
      });
    }
    ops.push({
      name: "schedule",
      permission: publish,
      confirm: true,
      input: z.object({ id: uuid, ifMatch, publishedAt: utcInstant }),
      output: resource,
      http: route(
        "schedule",
        "post",
        `${item}/schedule`,
        200,
        "Publish at a time",
        [400, 401, 403, 404, 412],
        { params: ["id"], body: scheduleSchema, ifMatch: true },
      ),
      run: (s, ctx, a) => service(s).schedule(ctx, a.id, a.publishedAt, { ifMatch: a.ifMatch }),
      preview: itemPreview("schedule"),
    });
    ops.push({
      name: "publication",
      permission: publish,
      confirm: true,
      input: publicationSchema,
      output: publicationResultSchema(def),
      http: route(
        "publication",
        "post",
        `${base}/publication`,
        200,
        "Publish, unpublish or schedule many at once",
        [400, 401, 403, 404, 412, 413],
        { body: true },
      ),
      run: (s, ctx, a) => service(s).publication(ctx, a),
      // Every item, read as it is now; applying pins the versions shown, item by item.
      async preview(s, ctx, a, action) {
        const asked = Array.isArray(a.items) ? (a.items as { id: string; ifMatch?: string }[]) : [];
        const items: (Resource & Record<string, unknown>)[] = [];
        for (const i of asked) {
          items.push(
            (await service(s).get(ctx, String(i.id))) as Resource & Record<string, unknown>,
          );
        }
        const to = a.action === "unpublish" ? "draft" : "published";
        return {
          preview: {
            action,
            resource: def.name,
            items: items.map(itemSummary),
            changes: {
              status: { to },
              ...(a.action === "schedule" ? { publishedAt: { to: a.publishedAt } } : {}),
            },
          },
          state: valueHash(items.map((i) => [i.id, i.updatedAt])),
          apply: {
            ...a,
            items: asked.map((i, k) => ({ id: i.id, ifMatch: i.ifMatch ?? items[k]!.updatedAt })),
          },
        };
      },
    });
  }
  ops.push({
    name: "bulkUpsert",
    permission: write,
    alsoAllowed: translatorMay(def) ? ["translations:write"] : [],
    input: parent ? bulkBodySchema(def).extend({ event: eventInput }) : bulkBodySchema(def),
    output: bulkResultSchema,
    http: route(
      "bulk",
      "post",
      `${base}/bulk`,
      200,
      "Create or update many, idempotently",
      [400, 401, 403, 409, 413, 422],
      parent ? { query: eventQuery, body: bulkBodySchema(def) } : { body: true },
    ),
    run: (s, ctx, a) => {
      if (!parent) return service(s).bulkUpsert(ctx, a);
      const { event, ...b } = a as {
        event: string;
        source?: string;
        items: Record<string, unknown>[];
      };
      return service(s).bulkUpsert(ctx, {
        ...b,
        items: b.items.map((i) => ({ ...i, [parent]: event })),
      });
    },
  });
  const own = def.operations ? ops.filter((o) => def.operations!.includes(o.name)) : ops;
  return defineOperations("resource", own).map((o) => ({
    ...o,
    resource: def.name,
    http: {
      ...o.http,
      description:
        (o.name === "purge" ? PURGE_NOTE : "") +
        needs(o, { translatable: "fields", and: o.name === "purge" ? write : undefined }),
    },
  }));
}

let cached: ResourceInfo[] | null = null;

/** Every resource and its operations. */
export function resourceOperations(): ResourceInfo[] {
  if (cached) return cached;
  cached ??= resourceDefs.map((def) => ({
    name: def.name,
    entity: def.entity.name,
    entityType: def.entityType,
    scope: def.scope,
    parent: def.parent ? { field: def.parent.field, kind: def.parent.kind } : null,
    feed: feedOfWrites(def),
    private: def.private === true,
    translatable: [...def.translatable],
    hasStatus: def.hasStatus,
    hasPosition: def.hasPosition,
    operations: [
      ...operationsOf(def),
      ...(def.name === "media" ? mediaOperations() : []),
      ...(def.name === "maps" ? mapOperations() : []),
      ...(def.name === "sessions" ? sessionOperations() : []),
    ],
  }));
  // Read-only resources without a resource definition of their own.
  cached.push(auditResource());
  return cached;
}

/** `resourceOperations()` as plain JSON: input and output as JSON Schemas. Deterministic. */
export function resourceCatalog() {
  return {
    catalogVersion: 1,
    resources: resourceOperations().map((r) => ({
      ...r,
      operations: r.operations.map(catalogEntry),
    })),
    // Operations that are not a resource's: imports.
    operations: importOperations().map(catalogEntry),
    translations: translationOperations().map(catalogEntry),
    // The website: the site document, block operations, publishing and versions.
    site: siteOperations().map(catalogEntry),
    // The app: the app document, block operations, publishing, versions and controls.
    app: appOperations().map(catalogEntry),
    // Push reads. Sending is not in the catalog: no tool may send.
    push: pushOperations().map(catalogEntry),
    // Native app builds: drafts and reads. Starting a build is not in the catalog.
    builds: buildOperations().map(catalogEntry),
    // Insights: reading the usage counters.
    insights: insightsOperations().map(catalogEntry),
    // Ticketing: prices on many sessions, copying a catalog. Credentials and orders are not in
    // the catalog.
    tickets: ticketOperations().map(catalogEntry),
  };
}

const keyOf = (ref: OperationRef) =>
  `${ref.kind}/${ref.kind === "resource" ? ref.resource : ""}/${ref.name}`;

let byRef: Map<string, Operation> | null = null;

/** The operation a reference names, as the MCP tool list names each tool's. */
export function operationOf(ref: OperationRef): Operation | undefined {
  byRef ??= new Map(
    [
      ...resourceOperations().flatMap((r) => r.operations),
      ...importOperations(),
      ...translationOperations(),
      ...siteOperations(),
      ...appOperations(),
      ...pushOperations(),
      ...buildOperations(),
      ...insightsOperations(),
      ...ticketOperations(),
    ].map((o) => [keyOf(o as OperationRef), o as Operation]),
  );
  return byRef.get(keyOf(ref));
}
