/**
 * The app's operations: each with its permission, its input and output schemas, the service call
 * that runs it, its route and, for the ones an MCP tool confirms first, its preview. `/v1` routes,
 * the OpenAPI document, the SDK and the MCP tools are built from this list.
 */
import {
  App,
  AppControls,
  BLOCK_ID,
  MOMENTS,
  SCREEN_ID,
  THEME_COLOR_KEYS,
  localeTag,
  utcInstant,
  uuid,
} from "@openodeon/schema";
import { z } from "zod";
import type { Permission } from "../access/permissions.ts";
import {
  defineOperations,
  type HttpErrorStatus,
  type HttpRoute,
  type Operation,
  type OperationSpec,
} from "../operation.ts";
import { productOn } from "../preview.ts";
import { versionOf } from "../site/catalog.ts";
import { PREVIEW_LINK_MAX_SECONDS, PREVIEW_LINK_MIN_SECONDS } from "../site/preview-link.ts";
import { valueHash } from "../write/hash.ts";
import { APP_VERSION_LIMIT_MAX, type AppService } from "./service.ts";

export type AppOperation = Operation<{ app: AppService }>;

const event = uuid.describe("The event whose app this is.");
const ifMatch = z
  .string()
  .optional()
  .describe("The `updatedAt` read; the write fails with 412 when the document changed since.");

const appShape = App.schema.shape as unknown as Record<string, z.ZodType>;

export const appResourceSchema = z
  .object({
    ...appShape,
    id: uuid.nullable().describe("Null until the first write: the festival pack's default app."),
    eventId: uuid,
    liveVersion: z
      .int()
      .nullable()
      .describe("The published version apps get; null while the default app is served."),
    updatedAt: utcInstant
      .nullable()
      .describe("Changes with every write of the document. Send it back in `If-Match`."),
    createdAt: utcInstant.nullable(),
  })
  .meta({ id: "AppResource" });

const contrastIssue = z.object({
  text: z.enum(THEME_COLOR_KEYS),
  on: z.enum(THEME_COLOR_KEYS),
  ratio: z.number(),
});

const appUpdatedSchema = appResourceSchema
  .extend({
    warnings: z.object({
      contrast: z
        .array(contrastIssue)
        .describe("Text pairs of the palette under 4.5:1. A warning: the write is stored."),
    }),
  })
  .meta({ id: "AppUpdated" });

/** Any subset of the document's parts; `null` removes an optional one (JSON merge patch). */
export const appUpdateSchema = z
  .object(
    Object.fromEntries(
      Object.entries(appShape)
        .filter(([k]) => k !== "schemaVersion")
        .map(([k, s]) => [
          k,
          s.safeParse(undefined).success ? s.nullable().optional() : s.optional(),
        ]),
    ),
  )
  .meta({ id: "AppUpdate" });

const controlsShape = AppControls.shape as unknown as Record<string, z.ZodType>;

const appControlsResourceSchema = z
  .object({
    ...controlsShape,
    eventId: uuid,
    updatedAt: utcInstant
      .nullable()
      .describe("Changes with every write of the controls. Send it back in `If-Match`."),
  })
  .meta({ id: "AppControlsResource" });

const appControlsUpdateSchema = z
  .object(Object.fromEntries(Object.entries(controlsShape).map(([k, s]) => [k, s.optional()])))
  .meta({ id: "AppControlsUpdate" });

const diffScreen = z.object({ id: z.string(), title: z.string().nullable() });
const ids = z.array(z.string());

const appDiffSchema = z
  .object({
    from: z.int().nullable().describe("The version compared from; null when nothing was live."),
    to: z.int().nullable().describe("The version compared to; null for the draft."),
    hash: z.string().describe("The content hash of what is compared to."),
    unchanged: z.boolean().describe("Both sides are the same: a publish would write nothing."),
    nextVersion: z
      .int()
      .nullable()
      .describe("The number a publish of the draft would get; null when comparing to a version."),
    screens: z.object({
      added: z.array(diffScreen),
      removed: z.array(diffScreen),
      changed: z.array(
        diffScreen.extend({
          fields: ids.describe("The screen's own fields that changed: `title`."),
          blocks: z.object({ added: ids, removed: ids, changed: ids, moved: ids }),
        }),
      ),
    }),
    app: ids.describe("The parts of the document besides its screens that changed."),
    strings: z.array(
      z.object({ catalog: z.enum(["site", "app"]), locale: z.string(), messageId: z.string() }),
    ),
    blockers: ids.describe("Why publishing would fail. Empty: a stored document is always valid."),
    warnings: z.object({
      contrast: z.array(contrastIssue),
      translations: z.array(z.object({ locale: z.string(), missing: z.int() })),
    }),
  })
  .meta({ id: "AppDiff" });

const previewLinkSchema = z
  .object({
    url: z
      .string()
      .describe(
        "`{server}/go/{token}`: a page that hands the link to openodeon Go. Anyone holding it reads the draft app until it expires.",
      ),
    token: z.string().describe("`{eventId}.{expiry}.{signature}`; `GET /v1/app/draft` takes it."),
    expiresAt: utcInstant.describe("When the link stops working. It cannot be revoked before."),
  })
  .meta({ id: "AppPreviewLink" });

const liveResultSchema = z
  .object({
    status: z.enum(["published", "unchanged", "rolled_back"]),
    liveVersion: z.int().nullable().describe("The version that is live after the call."),
  })
  .meta({ id: "AppLive" });

const versionSummary = z.object({
  version: z.int(),
  contentHash: z.string(),
  note: z.string().nullable(),
  createdBy: z.string().nullable().describe("The user who published it."),
  createdAt: utcInstant,
  live: z.boolean().describe("This is the version apps get."),
  diffSummary: z
    .record(z.string(), z.unknown())
    .describe("The diff against the version that was live when this one was published."),
});
const versionPageSchema = z
  .object({
    items: z.array(versionSummary.meta({ id: "AppVersion" })),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "AppVersionPage" });
const versionBodySchema = versionSummary
  .extend({
    body: z
      .record(z.string(), z.unknown())
      .describe("What the version froze (`AppVersionBody`): the app document and its strings."),
  })
  .meta({ id: "AppVersionWithBody" });

const screenId = z.string().regex(SCREEN_ID);
const blockId = z.string().regex(BLOCK_ID);
const placement = {
  position: z
    .int()
    .min(0)
    .optional()
    .describe("Index among the screen's blocks, from 0. Absent or past the end: last."),
};

const newBlockSchema = z
  .object({
    id: blockId.optional().describe("Generated when absent."),
    type: z.string().describe("`name@major`, one of the block catalog with the `app` surface."),
    variant: z.string().optional(),
    props: z
      .record(z.string(), z.unknown())
      .describe("Stored props: translatable values are `{ locale: value }`."),
    moments: z.array(z.enum(MOMENTS)).optional(),
  })
  .meta({ id: "AppNewBlock" });

const blockChangesSchema = z
  .object({
    props: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        "A JSON merge patch (RFC 7386) of the block's props: `null` removes a key, a list is replaced whole.",
      ),
    variant: z.string().nullable().optional(),
    moments: z.array(z.enum(MOMENTS)).nullable().optional(),
  })
  .meta({ id: "AppBlockChanges" });

const title = z
  .record(localeTag, z.string().min(1))
  .describe("The screen's title per locale: `{ locale: text }`.");

const newScreenSchema = z
  .object({
    id: screenId.optional().describe("Generated when absent; unique in the app."),
    title,
    blocks: z.array(newBlockSchema).optional(),
  })
  .meta({ id: "AppNewScreen" });

const version = z.coerce.number().int().min(1);

/**
 * Writes a translator may make too, for translatable values outside the event's default locale
 *: the document's texts, and the maintenance message of the controls.
 */
const TRANSLATOR_WRITES = new Set([
  "app.update",
  "appScreens.update",
  "appBlocks.update",
  "appControls.update",
]);

/** What a write of the document can answer. */
const W: HttpErrorStatus[] = [400, 401, 403, 404, 409, 412, 413, 422];

/** The input as the service takes it: the event by its id. */
const at = ({ event, ...rest }: Record<string, unknown>) => ({ eventId: event, ...rest }) as never;

let cached: AppOperation[] | null = null;

export function appOperations(): AppOperation[] {
  const doc = appResourceSchema;
  /** Every route answers 200. An operation with a preview is confirmed. */
  const op = (
    name: string,
    permission: Permission,
    input: z.ZodType,
    output: z.ZodType,
    http: Omit<HttpRoute, "status">,
    run: AppOperation["run"],
    preview?: AppOperation["preview"],
  ): OperationSpec<{ app: AppService }> => ({
    name,
    permission,
    alsoAllowed: TRANSLATOR_WRITES.has(name) ? ["translations:write"] : [],
    confirm: preview !== undefined,
    input,
    output,
    http: { ...http, status: 200 },
    run,
    ...(preview ? { preview } : {}),
  });
  cached ??= defineOperations("app", [
    op(
      "app.get",
      "content:read",
      z.object({ event }),
      doc,
      {
        method: "get",
        path: "/app",
        summary: "The app document of an event",
        query: ["event"],
        etag: true,
        errors: [400, 401, 403, 404],
      },
      ({ app }, ctx, a) => app.get(ctx, { eventId: a.event }),
    ),
    op(
      "app.update",
      "app:write",
      z.object({ event, ifMatch, changes: appUpdateSchema }),
      appUpdatedSchema,
      {
        method: "patch",
        path: "/app",
        summary: "Update the app document (merge patch)",
        query: ["event"],
        body: "changes",
        ifMatch: true,
        etag: true,
        errors: W,
      },
      ({ app }, ctx, a) =>
        app.update(ctx, { eventId: a.event, ifMatch: a.ifMatch, changes: a.changes }),
    ),
    op(
      "app.preview",
      "content:read",
      z.object({
        event,
        locale: localeTag.optional().describe("Defaults to the event's default locale."),
      }),
      z
        .record(z.string(), z.unknown())
        .describe(
          "An app layout snapshot of the draft (`LayoutSnapshot`) for every app block type. Never stored.",
        ),
      {
        method: "get",
        path: "/app/preview",
        summary: "The draft as an app layout snapshot",
        query: ["event", "locale"],
        noStore: true,
        errors: [400, 401, 403, 404, 422],
      },
      ({ app }, ctx, a) => app.preview(ctx, { eventId: a.event, locale: a.locale }),
    ),
    op(
      "app.createPreviewLink",
      "app:write",
      z.object({
        event,
        expiresIn: z
          .int()
          .min(PREVIEW_LINK_MIN_SECONDS)
          .max(PREVIEW_LINK_MAX_SECONDS)
          .optional()
          .describe("Seconds the link lasts. Default 86400 (24 hours), at most 604800 (7 days)."),
      }),
      previewLinkSchema,
      {
        method: "post",
        path: "/app/preview-links",
        summary:
          "Make a link that opens the draft app in openodeon Go, for someone without an account",
        query: ["event"],
        body: true,
        errors: [400, 401, 403, 404, 409],
      },
      ({ app }, ctx, a) => app.createPreviewLink(ctx, { eventId: a.event, expiresIn: a.expiresIn }),
    ),
    op(
      "app.diff",
      "content:read",
      z.object({
        event,
        from: version.optional().describe("Compare from this version. Default: the live one."),
        to: version.optional().describe("Compare to this version. Default: the draft."),
      }),
      appDiffSchema,
      {
        method: "get",
        path: "/app/diff",
        summary: "What a publish would change, or the diff between two versions",
        query: ["event", "from", "to"],
        errors: [400, 401, 403, 404, 422],
      },
      ({ app }, ctx, a) => app.diff(ctx, { eventId: a.event, from: a.from, to: a.to }),
    ),
    op(
      "app.publish",
      "app:publish",
      z.object({
        event,
        note: z.string().max(2000).optional().describe("Stored with the version."),
      }),
      liveResultSchema,
      {
        method: "post",
        path: "/app/publish",
        summary: "Publish the app's draft as a new version",
        query: ["event"],
        body: true,
        errors: [400, 401, 403, 404, 409, 422],
      },
      ({ app }, ctx, a) => app.publish(ctx, { eventId: a.event, note: a.note }),
      // As for the site: the diff that would go live, and what it starts from.
      async ({ db, app }, ctx, a, action) => {
        const eventId = String(a.event);
        await productOn(db, ctx, eventId, "app");
        const diff = await app.diff(ctx, { eventId });
        return {
          preview: { action, eventId, version: diff.nextVersion, liveVersion: diff.from, diff },
          state: valueHash({ draft: diff.hash, live: diff.from }),
          apply: a,
        };
      },
    ),
    op(
      "app.rollback",
      "app:publish",
      z.object({ event, version: z.int().min(1) }),
      liveResultSchema,
      {
        method: "post",
        path: "/app/rollback",
        summary: "Make an earlier version of the app live again",
        query: ["event"],
        body: true,
        errors: [400, 401, 403, 404],
      },
      ({ app }, ctx, a) => app.rollback(ctx, { eventId: a.event, version: a.version }),
      async ({ db, app }, ctx, a, action) => {
        const eventId = String(a.event);
        await productOn(db, ctx, eventId, "app");
        const current = await app.get(ctx, { eventId });
        const target = Number(a.version);
        const diff = await app.diff(ctx, { eventId, to: target });
        return {
          preview: { action, eventId, version: target, liveVersion: current.liveVersion, diff },
          state: valueHash({ target: diff.hash, live: current.liveVersion }),
          apply: a,
        };
      },
    ),
    op(
      "appVersions.list",
      "content:read",
      z.object({
        event,
        cursor: z.string().optional().describe("`nextCursor` of the previous page."),
        limit: z.coerce.number().int().min(1).max(APP_VERSION_LIMIT_MAX).optional(),
      }),
      versionPageSchema,
      {
        method: "get",
        path: "/app-versions",
        summary: "Published versions of an app, newest first",
        query: ["event", "cursor", "limit"],
        errors: [400, 401, 403, 404],
      },
      ({ app }, ctx, a) =>
        app.listVersions(ctx, { eventId: a.event, cursor: a.cursor, limit: a.limit }),
    ),
    op(
      "appVersions.get",
      "content:read",
      z.object({ event, version }),
      versionBodySchema,
      {
        method: "get",
        path: "/app-versions/{version}",
        summary: "A published version of the app with its body",
        params: ["version"],
        query: ["event"],
        errors: [400, 401, 403, 404],
      },
      ({ app }, ctx, a) => app.getVersion(ctx, { eventId: a.event, version: versionOf(a.version) }),
    ),
    op(
      "appScreens.create",
      "app:write",
      z.object({
        event,
        ifMatch,
        screen: newScreenSchema,
        position: z
          .int()
          .min(0)
          .optional()
          .describe("Index among the screens, from 0. Absent or past the end: last."),
      }),
      doc,
      {
        method: "post",
        path: "/app-screens",
        summary: "Add a screen to the app",
        query: ["event"],
        body: true,
        ifMatch: true,
        etag: true,
        errors: W,
      },
      ({ app }, ctx, a) => app.addScreen(ctx, at(a)),
    ),
    op(
      "appScreens.update",
      "app:write",
      z.object({
        event,
        screenId,
        ifMatch,
        changes: z.object({ title: title.optional() }).meta({ id: "AppScreenChanges" }),
      }),
      doc,
      {
        method: "patch",
        path: "/app-screens/{screenId}",
        summary: "Rename a screen of the app",
        params: ["screenId"],
        query: ["event"],
        body: "changes",
        ifMatch: true,
        etag: true,
        errors: W,
      },
      ({ app }, ctx, a) => app.updateScreen(ctx, at(a)),
    ),
    op(
      "appScreens.delete",
      "app:write",
      z.object({ event, screenId, ifMatch }),
      doc,
      {
        method: "delete",
        path: "/app-screens/{screenId}",
        summary: "Remove a screen from the app",
        params: ["screenId"],
        query: ["event"],
        ifMatch: true,
        etag: true,
        errors: [400, 401, 403, 404, 412],
      },
      ({ app }, ctx, a) => app.removeScreen(ctx, at(a)),
    ),
    op(
      "appBlocks.create",
      "app:write",
      z.object({ event, screenId, ifMatch, block: newBlockSchema, ...placement }),
      doc,
      {
        method: "post",
        path: "/app-blocks/{screenId}",
        summary: "Add a block to a screen of the app",
        params: ["screenId"],
        query: ["event"],
        body: true,
        ifMatch: true,
        etag: true,
        errors: W,
      },
      ({ app }, ctx, a) => app.addBlock(ctx, at(a)),
    ),
    op(
      "appBlocks.update",
      "app:write",
      z.object({ event, screenId, blockId, ifMatch, changes: blockChangesSchema }),
      doc,
      {
        method: "patch",
        path: "/app-blocks/{screenId}/{blockId}",
        summary: "Change a block's props, variant or placement on a screen of the app",
        params: ["screenId", "blockId"],
        query: ["event"],
        body: "changes",
        ifMatch: true,
        etag: true,
        errors: W,
      },
      ({ app }, ctx, a) => app.updateBlock(ctx, at(a)),
    ),
    op(
      "appBlocks.move",
      "app:write",
      z.object({ event, screenId, blockId, ifMatch, ...placement }),
      doc,
      {
        method: "post",
        path: "/app-blocks/{screenId}/{blockId}/move",
        summary: "Move a block in its screen",
        params: ["screenId", "blockId"],
        query: ["event"],
        body: true,
        ifMatch: true,
        etag: true,
        errors: W,
      },
      ({ app }, ctx, a) => app.moveBlock(ctx, at(a)),
    ),
    op(
      "appBlocks.delete",
      "app:write",
      z.object({ event, screenId, blockId, ifMatch }),
      doc,
      {
        method: "delete",
        path: "/app-blocks/{screenId}/{blockId}",
        summary: "Remove a block from a screen of the app",
        params: ["screenId", "blockId"],
        query: ["event"],
        ifMatch: true,
        etag: true,
        errors: [400, 401, 403, 404, 412],
      },
      ({ app }, ctx, a) => app.removeBlock(ctx, at(a)),
    ),
    op(
      "appControls.get",
      "content:read",
      z.object({ event }),
      appControlsResourceSchema,
      {
        method: "get",
        path: "/app-controls",
        summary: "The app's controls: builds, maintenance mode, kill switches",
        query: ["event"],
        etag: true,
        errors: [400, 401, 403, 404],
      },
      ({ app }, ctx, a) => app.getControls(ctx, { eventId: a.event }),
    ),
    op(
      "appControls.update",
      "app:publish",
      z.object({
        event,
        ifMatch: z
          .string()
          .optional()
          .describe("The controls' `updatedAt` read; the write fails with 412 when they changed."),
        changes: appControlsUpdateSchema.describe(
          "Parts of the controls, each replaced whole. Kill switches: `block:<name>@<major>`.",
        ),
      }),
      appControlsResourceSchema,
      {
        method: "patch",
        path: "/app-controls",
        summary: "Change the app's controls; they apply at once",
        query: ["event"],
        body: "changes",
        ifMatch: true,
        etag: true,
        errors: [400, 401, 403, 404, 409, 412, 413],
      },
      ({ app }, ctx, a) =>
        app.updateControls(ctx, { eventId: a.event, ifMatch: a.ifMatch, changes: a.changes }),
      // The controls before and after.
      async ({ app }, ctx, a, action) => {
        const eventId = String(a.event);
        const { eventId: _e, updatedAt, ...before } = await app.getControls(ctx, { eventId });
        const changes = (a.changes ?? {}) as Record<string, unknown>;
        return {
          preview: { action, eventId, before, after: { ...before, ...changes } },
          state: valueHash({ controls: before, updatedAt }),
          apply: updatedAt === null ? a : { ...a, ifMatch: a.ifMatch ?? updatedAt },
        };
      },
    ),
  ]);
  return cached;
}
