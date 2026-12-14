/**
 * The website's operations: each with its permission, its input and output schemas, the service
 * call that runs it, its route and, for the ones an MCP tool confirms first, its preview. `/v1`
 * routes, the OpenAPI document, the SDK and the MCP tools are built from this list.
 */
import {
  BLOCK_ID,
  MOMENTS,
  Site,
  THEME_COLOR_KEYS,
  localeTag,
  utcInstant,
  uuid,
} from "@openodeon/schema";
import { z } from "zod";
import { ServiceError } from "../errors.ts";
import { defineOperations, type Operation } from "../operation.ts";
import { productOn } from "../preview.ts";
import { resourceDef } from "../resources/defs.ts";
import { resourceSchema } from "../resources/schemas.ts";
import { PREVIEW_LINK_MAX_SECONDS, PREVIEW_LINK_MIN_SECONDS } from "./preview-link.ts";
import { valueHash } from "../write/hash.ts";
import { VERSION_LIMIT_MAX, type SiteService } from "./service.ts";

export type SiteOperation = Operation<{ site: SiteService }>;

/**
 * A version number read from a path, where it is the string it was sent as: one that is no
 * version names none.
 */
export function versionOf(value: unknown): number {
  const version = Number(value);
  if (!Number.isInteger(version) || version < 1) throw new ServiceError("version_not_found", 404);
  return version;
}

const eventId = uuid.describe("The event whose site this is.");
const ifMatch = z
  .string()
  .optional()
  .describe("The `updatedAt` read; the write fails with 412 when the document changed since.");
const pageIfMatch = z
  .string()
  .optional()
  .describe("The page's `updatedAt` read; the write fails with 412 when the page changed since.");

const siteShape = Site.schema.shape as unknown as Record<string, z.ZodType>;

export const siteResourceSchema = z
  .object({
    ...siteShape,
    id: uuid,
    eventId: uuid,
    liveVersion: z
      .int()
      .nullable()
      .describe("The published version visitors see; null when nothing is published."),
    updatedAt: utcInstant.describe(
      "Changes with every write of the document. Send it back in `If-Match`.",
    ),
    createdAt: utcInstant,
  })
  .meta({ id: "SiteResource" });

/** A text pair of a theme under 4.5:1, as `themeContrastIssues` reports it. */
export const contrastIssue = z.object({
  text: z.enum(THEME_COLOR_KEYS),
  on: z.enum(THEME_COLOR_KEYS),
  ratio: z.number(),
});

const siteUpdatedSchema = siteResourceSchema
  .extend({
    warnings: z.object({
      contrast: z
        .array(contrastIssue)
        .describe("Text pairs of the theme under 4.5:1. A warning: the write is stored."),
    }),
  })
  .meta({ id: "SiteUpdated" });

/** Any subset of the document's parts; `null` removes an optional one (JSON merge patch). */
export const siteUpdateSchema = z
  .object(
    Object.fromEntries(
      Object.entries(siteShape)
        .filter(([k]) => k !== "schemaVersion")
        .map(([k, s]) => [
          k,
          s.safeParse(undefined).success ? s.nullable().optional() : s.optional(),
        ]),
    ),
  )
  .meta({ id: "SiteUpdate" });

const diffPage = z.object({ id: uuid, title: z.string().nullable() });
const ids = z.array(z.string());

export const siteDiffSchema = z
  .object({
    from: z.int().nullable().describe("The version compared from; null when nothing was live."),
    to: z.int().nullable().describe("The version compared to; null for the draft."),
    hash: z.string().describe("The content hash of what is compared to."),
    unchanged: z.boolean().describe("Both sides are the same: a publish would write nothing."),
    nextVersion: z
      .int()
      .nullable()
      .describe("The number a publish of the draft would get; null when comparing to a version."),
    pages: z.object({
      added: z.array(diffPage),
      removed: z.array(diffPage),
      changed: z.array(
        diffPage.extend({
          fields: ids.describe("The page's own fields that changed."),
          blocks: z.object({ added: ids, removed: ids, changed: ids, moved: ids }),
        }),
      ),
    }),
    site: ids.describe("The parts of the site document that changed."),
    slugs: z.array(
      z.object({
        pageId: uuid,
        locale: z.string(),
        from: z.string().nullable(),
        to: z.string().nullable(),
      }),
    ),
    strings: z.array(
      z.object({ catalog: z.enum(["site", "app"]), locale: z.string(), messageId: z.string() }),
    ),
    blockers: z
      .array(z.enum(["home_page_missing"]))
      .describe(
        "Why publishing what is compared to would fail. `home_page_missing`: the site names no home page, or one that is not in the version.",
      ),
    warnings: z.object({
      links: z
        .array(
          z.object({
            target: z.string(),
            pageId: z.string().nullable(),
            blockId: z.string().nullable(),
            path: z.string(),
          }),
        )
        .describe(
          "Links and markdown destinations to pages that are not in the version: they render nothing.",
        ),
      forms: z
        .array(z.object({ formId: z.string(), pageId: z.string(), blockId: z.string() }))
        .describe(
          "`form` blocks whose form is missing or not public: they render nothing. Known for the draft only.",
        ),
      contrast: z.array(contrastIssue),
      scheduled: z
        .array(diffPage.extend({ publishedAt: utcInstant }))
        .describe("Published pages whose time has not come: left out until a later publish."),
      translations: z.array(
        z.object({
          locale: z.string(),
          missing: z.int(),
          outdated: z.int().optional(),
        }),
      ),
      privacy: z
        .boolean()
        .describe(
          "The site has a tracker that asks for consent and no privacy policy link for its banner.",
        ),
    }),
  })
  .meta({ id: "SiteDiff" });

const previewLinkSchema = z
  .object({
    url: z
      .string()
      .describe(
        "`{site}/_/preview/{token}/` on the event's canonical host: the draft's home page. Anyone holding it reads the draft until it expires.",
      ),
    token: z.string().describe("`{eventId}.{expiry}.{signature}`; `GET /v1/site/draft` takes it."),
    expiresAt: utcInstant.describe("When the link stops working. It cannot be revoked before."),
  })
  .meta({ id: "SitePreviewLink" });

const liveResultSchema = z
  .object({
    status: z.enum(["published", "unchanged", "rolled_back", "unpublished"]),
    liveVersion: z.int().nullable().describe("The version that is live after the call."),
  })
  .meta({ id: "SiteLive" });

const versionSummary = z.object({
  version: z.int(),
  contentHash: z.string(),
  note: z.string().nullable(),
  createdBy: z.string().nullable().describe("The user who published it."),
  createdAt: utcInstant,
  live: z.boolean().describe("This is the version visitors see."),
  diffSummary: z
    .record(z.string(), z.unknown())
    .describe("The diff against the version that was live when this one was published."),
});
const versionSchema = versionSummary.meta({ id: "SiteVersion" });
const versionPageSchema = z
  .object({
    items: z.array(versionSchema),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "SiteVersionPage" });
const versionBodySchema = versionSummary
  .extend({
    body: z
      .record(z.string(), z.unknown())
      .describe("What the version froze (`SiteVersionBody`): site, pages with blocks, strings."),
  })
  .meta({ id: "SiteVersionWithBody" });

const blockId = z.string().regex(BLOCK_ID);
const placement = {
  parentId: blockId
    .nullable()
    .optional()
    .describe("The section to put the block in. Absent or null: the page itself."),
  position: z
    .int()
    .min(0)
    .optional()
    .describe("Index among its siblings, from 0. Absent or past the end: last."),
};

const looseBlock = {
  id: blockId.optional().describe("Generated when absent."),
  type: z.string().describe("`name@major`, one of the block catalog."),
  variant: z.string().optional(),
  props: z
    .record(z.string(), z.unknown())
    .describe("Stored props: translatable values are `{ locale: value }`."),
  moments: z.array(z.enum(MOMENTS)).optional(),
};
const newBlockSchema = z
  .object({
    ...looseBlock,
    children: z
      .array(z.object(looseBlock))
      .optional()
      .describe("Only a `section` holds children, and none of them is a section."),
  })
  .meta({ id: "NewBlock" });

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
  .meta({ id: "BlockChanges" });

const version = z.coerce.number().int().min(1);

let cached: SiteOperation[] | null = null;

export function siteOperations(): SiteOperation[] {
  const page = resourceSchema(resourceDef("pages"));
  cached ??= defineOperations("site", [
    {
      name: "site.get",
      permission: "content:read",
      input: z.object({ event: eventId }),
      output: siteResourceSchema,
      http: {
        method: "get",
        path: "/site",
        status: 200,
        summary: "The site document of an event",
        query: ["event"],
        etag: true,
        errors: [400, 401, 403, 404],
      },
      run: ({ site }, ctx, a) => site.get(ctx, { eventId: a.event }),
    },
    {
      name: "site.update",
      permission: "site:write",
      alsoAllowed: ["translations:write"],
      input: z.object({ event: eventId, ifMatch, changes: siteUpdateSchema }),
      output: siteUpdatedSchema,
      http: {
        method: "patch",
        path: "/site",
        status: 200,
        summary: "Update the site document (merge patch); the first write creates it",
        query: ["event"],
        body: "changes",
        ifMatch: true,
        etag: true,
        errors: [400, 401, 403, 404, 409, 412, 413, 422],
      },
      run: ({ site }, ctx, a) =>
        site.update(ctx, { eventId: a.event, ifMatch: a.ifMatch, changes: a.changes }),
    },
    {
      name: "site.preview",
      permission: "content:read",
      input: z.object({
        event: eventId,
        locale: localeTag.optional().describe("Defaults to the event's default locale."),
        page: uuid
          .optional()
          .describe("Compile this page whole and the others without their blocks."),
      }),
      output: z
        .record(z.string(), z.unknown())
        .describe("A web layout snapshot of the draft (`LayoutSnapshot`). Never stored."),
      http: {
        method: "get",
        path: "/site/preview",
        status: 200,
        summary: "The draft as a web layout snapshot",
        query: ["event", "locale", "page"],
        noStore: true,
        errors: [400, 401, 403, 404, 422],
      },
      run: ({ site }, ctx, a) =>
        site.preview(ctx, { eventId: a.event, locale: a.locale, pageId: a.page }),
    },
    {
      name: "site.createPreviewLink",
      // More than `site.preview` asks: a link hands the draft to someone outside the organization.
      permission: "site:write",
      input: z.object({
        event: eventId,
        expiresIn: z
          .int()
          .min(PREVIEW_LINK_MIN_SECONDS)
          .max(PREVIEW_LINK_MAX_SECONDS)
          .optional()
          .describe("Seconds the link lasts. Default 86400 (24 hours), at most 604800 (7 days)."),
      }),
      output: previewLinkSchema,
      http: {
        method: "post",
        path: "/site/preview-links",
        status: 200,
        summary: "Make a link that opens the draft site without an account",
        query: ["event"],
        body: true,
        errors: [400, 401, 403, 404, 409],
      },
      run: ({ site }, ctx, a) =>
        site.createPreviewLink(ctx, { eventId: a.event, expiresIn: a.expiresIn }),
    },
    {
      name: "site.diff",
      permission: "content:read",
      input: z.object({
        event: eventId,
        from: version.optional().describe("Compare from this version. Default: the live one."),
        to: version.optional().describe("Compare to this version. Default: the draft."),
      }),
      output: siteDiffSchema,
      http: {
        method: "get",
        path: "/site/diff",
        status: 200,
        summary: "What a publish would change, or the diff between two versions",
        query: ["event", "from", "to"],
        errors: [400, 401, 403, 404, 422],
      },
      run: ({ site }, ctx, a) => site.diff(ctx, { eventId: a.event, from: a.from, to: a.to }),
    },
    {
      name: "site.publish",
      permission: "site:publish",
      confirm: true,
      input: z.object({
        event: eventId,
        note: z.string().max(2000).optional().describe("Stored with the version."),
      }),
      output: liveResultSchema,
      http: {
        method: "post",
        path: "/site/publish",
        status: 200,
        summary: "Publish the draft as a new version",
        query: ["event"],
        body: true,
        errors: [400, 401, 403, 404, 422],
      },
      run: ({ site }, ctx, a) => site.publish(ctx, { eventId: a.event, note: a.note }),
      // The diff the publish would make live, and what it starts from. The state covers the hash
      // of what would go live and the live version: a draft save or another publish in between
      // makes the token stale.
      async preview({ db, site }, ctx, a, action) {
        const eventId = String(a.event);
        await productOn(db, ctx, eventId, "site");
        const diff = await site.diff(ctx, { eventId });
        return {
          preview: { action, eventId, version: diff.nextVersion, liveVersion: diff.from, diff },
          state: valueHash({ draft: diff.hash, live: diff.from }),
          apply: a,
        };
      },
    },
    {
      name: "site.unpublish",
      permission: "site:publish",
      confirm: true,
      input: z.object({ event: eventId }),
      output: liveResultSchema,
      http: {
        method: "post",
        path: "/site/unpublish",
        status: 200,
        summary: "Take the site offline: no version is live",
        query: ["event"],
        errors: [400, 401, 403, 404],
      },
      run: ({ site }, ctx, a) => site.unpublish(ctx, { eventId: a.event }),
      async preview({ site }, ctx, a, action) {
        const eventId = String(a.event);
        const doc = await site.get(ctx, { eventId });
        return {
          preview: { action, eventId, liveVersion: doc.liveVersion, unpublishes: true },
          state: valueHash({ live: doc.liveVersion }),
          apply: a,
        };
      },
    },
    {
      name: "site.rollback",
      permission: "site:publish",
      confirm: true,
      input: z.object({ event: eventId, version: z.int().min(1) }),
      output: liveResultSchema,
      http: {
        method: "post",
        path: "/site/rollback",
        status: 200,
        summary: "Make an earlier version live again",
        query: ["event"],
        body: true,
        errors: [400, 401, 403, 404],
      },
      run: ({ site }, ctx, a) => site.rollback(ctx, { eventId: a.event, version: a.version }),
      async preview({ db, site }, ctx, a, action) {
        const eventId = String(a.event);
        await productOn(db, ctx, eventId, "site");
        const doc = await site.get(ctx, { eventId });
        const target = Number(a.version);
        // Nothing live: the whole target version is what appears.
        const diff = await site.diff(ctx, { eventId, to: target });
        return {
          preview: { action, eventId, version: target, liveVersion: doc.liveVersion, diff },
          state: valueHash({ target: diff.hash, live: doc.liveVersion }),
          apply: a,
        };
      },
    },
    {
      name: "siteVersions.list",
      permission: "content:read",
      input: z.object({
        event: eventId,
        cursor: z.string().optional().describe("`nextCursor` of the previous page."),
        limit: z.coerce.number().int().min(1).max(VERSION_LIMIT_MAX).optional(),
      }),
      output: versionPageSchema,
      http: {
        method: "get",
        path: "/site-versions",
        status: 200,
        summary: "Published versions of a site, newest first",
        query: ["event", "cursor", "limit"],
        errors: [400, 401, 403, 404],
      },
      run: ({ site }, ctx, a) =>
        site.listVersions(ctx, { eventId: a.event, cursor: a.cursor, limit: a.limit }),
    },
    {
      name: "siteVersions.get",
      permission: "content:read",
      input: z.object({ event: eventId, version }),
      output: versionBodySchema,
      http: {
        method: "get",
        path: "/site-versions/{version}",
        status: 200,
        summary: "A published version with its body",
        params: ["version"],
        query: ["event"],
        errors: [400, 401, 403, 404],
      },
      run: ({ site }, ctx, a) =>
        site.getVersion(ctx, { eventId: a.event, version: versionOf(a.version) }),
    },
    {
      name: "blocks.list",
      permission: "content:read",
      input: z.object({}),
      output: z
        .object({
          blocks: z.array(z.record(z.string(), z.unknown())),
        })
        .meta({ id: "BlockCatalog" }),
      http: {
        method: "get",
        path: "/blocks",
        status: 200,
        summary: "The block catalog: surfaces, variants, props schemas and fixtures",
        errors: [401, 403],
      },
      run: ({ site }, ctx) => site.blockCatalog(ctx),
    },
    {
      name: "pageBlocks.create",
      permission: "site:write",
      input: z.object({ pageId: uuid, ifMatch: pageIfMatch, block: newBlockSchema, ...placement }),
      output: page,
      http: {
        method: "post",
        path: "/page-blocks/{pageId}",
        status: 200,
        summary: "Add a block to a page",
        params: ["pageId"],
        body: true,
        ifMatch: true,
        etag: true,
        errors: [400, 401, 403, 404, 412, 413, 422],
      },
      run: ({ site }, ctx, a) => site.addBlock(ctx, a),
    },
    {
      name: "pageBlocks.update",
      permission: "site:write",
      alsoAllowed: ["translations:write"],
      input: z.object({
        pageId: uuid,
        blockId,
        ifMatch: pageIfMatch,
        changes: blockChangesSchema,
      }),
      output: page,
      http: {
        method: "patch",
        path: "/page-blocks/{pageId}/{blockId}",
        status: 200,
        summary: "Change a block's props, variant or placement",
        params: ["pageId", "blockId"],
        body: "changes",
        ifMatch: true,
        etag: true,
        errors: [400, 401, 403, 404, 412, 413, 422],
      },
      run: ({ site }, ctx, a) => site.updateBlock(ctx, a),
    },
    {
      name: "pageBlocks.move",
      permission: "site:write",
      input: z.object({ pageId: uuid, blockId, ifMatch: pageIfMatch, ...placement }),
      output: page,
      http: {
        method: "post",
        path: "/page-blocks/{pageId}/{blockId}/move",
        status: 200,
        summary: "Move a block in its page",
        params: ["pageId", "blockId"],
        body: true,
        ifMatch: true,
        etag: true,
        errors: [400, 401, 403, 404, 412, 422],
      },
      run: ({ site }, ctx, a) => site.moveBlock(ctx, a),
    },
    {
      name: "pageBlocks.delete",
      permission: "site:write",
      input: z.object({ pageId: uuid, blockId, ifMatch: pageIfMatch }),
      output: page,
      http: {
        method: "delete",
        path: "/page-blocks/{pageId}/{blockId}",
        status: 200,
        summary: "Remove a block from its page",
        params: ["pageId", "blockId"],
        ifMatch: true,
        etag: true,
        errors: [401, 403, 404, 412],
      },
      run: ({ site }, ctx, a) => site.removeBlock(ctx, a),
    },
  ]);
  return cached;
}
