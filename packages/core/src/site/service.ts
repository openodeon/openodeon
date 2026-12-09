/**
 * The website's services: the site document, the blocks of a page, the diff, publishing,
 * unpublishing, rolling back, versions and the draft preview. Every call takes the caller context;
 * writes go through `runWrite` (permission, audit, translation tracking), reads through `runRead`.
 *
 * - The draft is `sites.doc` and the `pages` rows. The site document is created by its first
 *   write. Updates are merge patches of its top-level parts with an optional `ifMatch`.
 * - Publishing is one transaction: lock the site row, read the draft, validate every
 *   block, build the body and its hash (nothing is written when it equals the live version's),
 *   compile the web snapshot of every enabled locale, insert the version, move `live_version`,
 *   write `live_item` on the pages whose published form changed, and notify the event's `layout`.
 * - Rolling back moves `live_version` to an existing version, unpublishing sets it to null.
 *   Neither touches the draft.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  blockRegistry,
  canonicalJson,
  contractJsonSchema,
  currentCapabilities,
  defaultTheme,
  DESIGN_COLORS,
  DESIGN_ID,
  designSettingsProblems,
  localeTag,
  PROTOCOL,
  Site,
  themeContrastIssues,
  type LayoutSnapshot,
  type SiteVersionBody,
  type StoredBlock,
  type ThemeContrastIssue,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ZodError } from "zod";
import type { CallerContext } from "../access/context.ts";
import type { CoreBinding } from "../binding.ts";
import { ServiceError } from "../errors.ts";
import { LAYOUT_COLLECTION } from "../live/index.ts";
import type { Doc, Owner, Row } from "../resources/define.ts";
import { resourceDef } from "../resources/defs.ts";
import { resolveParent } from "../resources/owner.ts";
import type { Resource, ResourceService } from "../resources/service.ts";
import { rawDocFromRow, selectList } from "../resources/store.ts";
import { BUILDS, buildSnapshot, eventState, snapshotEventFor } from "../snapshot.ts";
import { isoSql } from "../time.ts";
import { runRead, runWrite, type WriteScope } from "../write/path.ts";
import {
  addBlock,
  moveBlock,
  removeBlock,
  updateBlock,
  type BlockPatch,
  type NewBlock,
  type Placement,
} from "@openodeon/document";
import { bodyHash, buildVersionBody, liveItemOf, parsePageBlocks } from "@openodeon/document";
import { compileSite } from "@openodeon/document";
import { siteDiff, titleOf, type SiteDiff } from "@openodeon/document";
import { canonicalSiteHost } from "../site-domains/domains.ts";
import { previewInput } from "@openodeon/document";
import { siteOnlyTranslations } from "@openodeon/document";
import {
  PREVIEW_LINK_DEFAULT_SECONDS,
  PREVIEW_LINK_MAX_SECONDS,
  PREVIEW_LINK_MIN_SECONDS,
  previewToken,
  readPreviewToken,
} from "./preview-link.ts";
import { storeSite } from "./store-site.ts";
import { catalogOverrides, loadVersionBody, snapshotKey, storeSnapshot } from "./store.ts";
import { publicLookup } from "../organizations/suspension.ts";
import { assertProduct } from "../products/index.ts";

/**
 * The designs this server has: one, whose manifest (`@openodeon/schema`, `design.ts`) the
 * renderer shares. A gallery of designs is not built.
 */
export const SITE_DESIGN_IDS: readonly string[] = [DESIGN_ID];

export const VERSION_LIMIT_DEFAULT = 50;
export const VERSION_LIMIT_MAX = 200;

/** The site document as the API returns it: the document, its event and its versions. */
export type SiteResource = Site & {
  id: string;
  eventId: string;
  /** The published version, null when nothing is published. */
  liveVersion: number | null;
  updatedAt: string;
  createdAt: string;
};

export interface SiteWarnings {
  /** Text pairs of the theme under 4.5:1. A warning, never a refusal. */
  contrast: ThemeContrastIssue[];
}

export interface SiteDiffResult extends SiteDiff {
  /** The version compared from, null when nothing was live. */
  from: number | null;
  /** The version compared to, null for the draft. */
  to: number | null;
  /** `content_hash` of what is compared to: a publish stores the draft under it. */
  hash: string;
  /** Both sides hash the same: a publish would write nothing. */
  unchanged: boolean;
  /** The number a publish of the draft would get, null when comparing to a version. */
  nextVersion: number | null;
}

export type LiveStatus = "published" | "unchanged" | "rolled_back" | "unpublished";

export interface LiveResult {
  status: LiveStatus;
  /** The version that is live after the call. */
  liveVersion: number | null;
}

export interface SiteVersionSummary {
  version: number;
  contentHash: string;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
  /** This is the version visitors see. */
  live: boolean;
  /** The diff against the version that was live when this one was published. */
  diffSummary: Record<string, unknown>;
}

/** A link that opens the draft site for someone without an account. */
export interface PreviewLink {
  /** `{site}/_/preview/{token}/`: the draft's home page; paths below it are the draft's pages. */
  url: string;
  token: string;
  /** When the link stops working. */
  expiresAt: string;
}

export interface SiteService {
  /**
   * Makes a preview link of the event's draft (`site:write`, audited as `site.preview_link`).
   * `expiresIn` is in seconds: 24 hours by default, 7 days at most.
   */
  createPreviewLink(
    ctx: CallerContext,
    a: { eventId: string; expiresIn?: number },
  ): Promise<PreviewLink>;
  /**
   * The web snapshot `preview` compiles, for the holder of a preview link's token: no caller, the
   * token names the event. `401 preview_token_invalid`, `410 preview_token_expired`.
   */
  draft(q: { token: string; locale?: string }): Promise<LayoutSnapshot>;
  get(ctx: CallerContext, q: { eventId: string }): Promise<SiteResource>;
  update(
    ctx: CallerContext,
    a: { eventId: string; ifMatch?: string; changes: Record<string, unknown> },
  ): Promise<SiteResource & { warnings: SiteWarnings }>;
  preview(
    ctx: CallerContext,
    q: { eventId: string; locale?: string; pageId?: string },
  ): Promise<LayoutSnapshot>;
  diff(
    ctx: CallerContext,
    q: { eventId: string; from?: number; to?: number },
  ): Promise<SiteDiffResult>;
  publish(ctx: CallerContext, a: { eventId: string; note?: string }): Promise<LiveResult>;
  unpublish(ctx: CallerContext, a: { eventId: string }): Promise<LiveResult>;
  rollback(ctx: CallerContext, a: { eventId: string; version: number }): Promise<LiveResult>;
  listVersions(
    ctx: CallerContext,
    q: { eventId: string; cursor?: string; limit?: number },
  ): Promise<{ items: SiteVersionSummary[]; nextCursor: string | null }>;
  getVersion(
    ctx: CallerContext,
    q: { eventId: string; version: number },
  ): Promise<SiteVersionSummary & { body: SiteVersionBody }>;
  blockCatalog(ctx: CallerContext): Promise<{ blocks: unknown[] }>;
  addBlock(
    ctx: CallerContext,
    a: { pageId: string; ifMatch?: string; block: NewBlock } & Placement,
  ): Promise<Resource>;
  updateBlock(
    ctx: CallerContext,
    a: { pageId: string; blockId: string; ifMatch?: string; changes: BlockPatch },
  ): Promise<Resource>;
  moveBlock(
    ctx: CallerContext,
    a: { pageId: string; blockId: string; ifMatch?: string } & Placement,
  ): Promise<Resource>;
  removeBlock(
    ctx: CallerContext,
    a: { pageId: string; blockId: string; ifMatch?: string },
  ): Promise<Resource>;
}

export interface SiteServiceDeps {
  db: Db;
  core: CoreBinding;
  /** The `pages` resource service: block operations are page updates. */
  pages: ResourceService;
  /** The server release, part of what names a stored snapshot build. */
  release?: string;
  /** The install's logo.dev publishable key (`ODEON_LOGO_DEV_TOKEN`): snapshots carry it. */
  logoDevToken?: string;
  /** Preview links. Without it no link is made and no token is accepted. */
  previewLinks?: {
    /** `ODEON_AUTH_SECRET`: the tokens' key is derived from it. */
    secret: string;
    /** `ODEON_SITE_BASE_DOMAIN`. */
    baseDomain: string | null;
    /** `ODEON_SITE_URL`: where the site answers when an event has no hostname of its own. */
    siteUrl: string | null;
    /** The clock, for tests. */
    now?(): Date;
  };
}

let catalogText: { blocks: unknown[] } | null = null;

/**
 * The block catalog with what an editor or an agent needs to place a block: surfaces, variants,
 * fallback, the translatable paths, the JSON Schema of the stored props (field metadata as
 * `x-field`) and the block's fixtures.
 */
export function blockCatalogDocument(): { blocks: unknown[] } {
  catalogText ??= {
    blocks: contractJsonSchema().blocks.map((b) => ({
      ...b,
      fixtures: blockRegistry.get(b.type)!.fixtures.map((f) => ({ name: f.name, block: f.block })),
    })),
  };
  return catalogText;
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

interface SiteRow {
  id: string;
  doc: Doc;
  live_version: number | null;
  updated_at: string;
  created_at: string;
}

async function siteRow(tx: Tx, eventId: string, lock = false): Promise<SiteRow | null> {
  const [row] = (
    await tx.execute(sql`SELECT id, doc, live_version, ${isoSql("updated_at")} AS updated_at,
        ${isoSql("created_at")} AS created_at
      FROM sites WHERE event_id = ${eventId} ${sql.raw(lock ? "FOR UPDATE" : "")}`)
  ).rows as unknown as SiteRow[];
  return row ?? null;
}

function resourceOf(row: SiteRow, eventId: string, doc: Site): SiteResource {
  return {
    ...doc,
    id: row.id,
    eventId,
    liveVersion: row.live_version,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
  };
}

/** The live event a call names, or `404 event_not_found`. */
async function eventOf(tx: Tx, orgId: string, eventId: string): Promise<Owner> {
  try {
    return await resolveParent(tx, orgId, "event", eventId);
  } catch (err) {
    if (err instanceof ServiceError) throw new ServiceError("event_not_found", 404);
    throw err;
  }
}

/** A site document before its first write: everything that has a default. */
const emptySite = (): Doc => ({
  theme: defaultTheme(),
  design: { id: SITE_DESIGN_IDS[0], settings: {} },
  navigation: [],
  footer: { links: [] },
  redirects: [],
  detailPages: {},
});

const pagesDef = resourceDef("pages");

/** Every live page of the event as stored, blocks included, unchecked. */
async function draftPages(tx: Tx, eventId: string): Promise<Doc[]> {
  const rows = (
    await tx.execute(sql`SELECT ${selectList(pagesDef)} FROM pages t
      WHERE t.event_id = ${eventId} AND t.deleted_at IS NULL ORDER BY t.position, t.id`)
  ).rows as Row[];
  return rows.map((r) => rawDocFromRow(pagesDef, r));
}

/** The event's string overrides of the `site` catalog, per locale. */
async function overrides(tx: Tx, eventId: string): Promise<SiteVersionBody["strings"]> {
  return { site: await catalogOverrides(tx, eventId, "site") };
}

interface VersionRow {
  version: number;
  content_hash: string;
  note: string | null;
  created_by: string | null;
  created_at: string;
  diff_summary: Record<string, unknown>;
}

const VERSION_COLUMNS = sql`version, content_hash, note, created_by, diff_summary,
  ${isoSql("created_at")} AS created_at`;

const summaryOf = (r: VersionRow, live: number | null): SiteVersionSummary => ({
  version: r.version,
  contentHash: r.content_hash,
  note: r.note,
  createdBy: r.created_by,
  createdAt: r.created_at,
  live: r.version === live,
  diffSummary: r.diff_summary,
});

async function versionRow(tx: Tx, eventId: string, version: number): Promise<VersionRow | null> {
  const [row] = (
    await tx.execute(
      sql`SELECT ${VERSION_COLUMNS} FROM site_versions
        WHERE event_id = ${eventId} AND version = ${version}`,
    )
  ).rows as unknown as VersionRow[];
  return row ?? null;
}

/** Translations of the draft whose source changed since, per locale, from translation tracking. */
async function outdatedCounts(
  tx: Tx,
  eventId: string,
  siteId: string,
  pageIds: string[],
): Promise<Record<string, number>> {
  const ids = `{${[siteId, ...pageIds].join(",")}}`;
  const rows = (
    await tx.execute(sql`SELECT t.locale, count(*)::integer AS n
      FROM translation_state t JOIN translation_state s
        ON s.org_id = t.org_id AND s.entity_type = t.entity_type AND s.entity_id = t.entity_id
          AND s.field = t.field AND s.locale = t.source_locale
      WHERE t.event_id = ${eventId} AND t.entity_type IN ('page', 'site')
        AND t.entity_id = ANY(${ids}::uuid[]) AND t.source_hash <> s.value_hash
      GROUP BY t.locale`)
  ).rows as { locale: string; n: number }[];
  return Object.fromEntries(rows.map((r) => [r.locale, r.n]));
}

/** The event's forms that are public now: what a `form` block can show. */
async function publicForms(tx: Tx, eventId: string): Promise<Set<string>> {
  const rows = (
    await tx.execute(sql`SELECT id FROM forms WHERE event_id = ${eventId} AND deleted_at IS NULL
      AND status = 'published' AND (published_at IS NULL OR published_at <= now())`)
  ).rows as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

/**
 * Moves what is live: `live_version`, then `live_item` on the pages whose published form changed
 * (the page as `body` holds it, or null for a page that is not in it), then the notification the
 * live channel turns into a `layout` event.
 */
async function setLive(
  tx: Tx,
  eventId: string,
  version: number | null,
  body: SiteVersionBody | null,
): Promise<void> {
  await tx.execute(sql`UPDATE sites SET live_version = ${version} WHERE event_id = ${eventId}`);
  const items = (body?.pages ?? []).map((p) => ({ id: p.id, item: liveItemOf(p) }));
  await tx.execute(sql`
    UPDATE pages p SET live_item = x.item
    FROM (
      SELECT q.id, i.item FROM pages q
      LEFT JOIN jsonb_to_recordset(${JSON.stringify(items)}::jsonb) AS i(id uuid, item jsonb)
        ON i.id = q.id
      WHERE q.event_id = ${eventId}
    ) x
    WHERE p.id = x.id AND p.live_item IS DISTINCT FROM x.item`);
  await tx.execute(sql`SELECT pg_notify('odeon_feed', json_build_object(
    'scope', 'event', 'id', ${eventId}::text, 'collection', ${LAYOUT_COLLECTION}::text,
    'xid', pg_current_xact_id()::text)::text)`);
}

const invalid = (err: ZodError) => {
  const path = err.issues[0]?.path ?? [];
  return new ServiceError(
    "invalid_body",
    400,
    path.length ? { field: path.map(String).join(".") } : {},
  );
};

export function createSiteService(deps: SiteServiceDeps): SiteService {
  const { db, core, pages } = deps;
  const release = deps.release ?? "";
  const logos = deps.logoDevToken ? { logoDevToken: deps.logoDevToken } : {};

  /** The draft as a publish at `now` would freeze it, with what the diff needs beside the body. */
  async function draftBody(tx: Tx, eventId: string, site: SiteRow, now: Date, locale: string) {
    const all = await draftPages(tx, eventId);
    const body = buildVersionBody(
      { site: site.doc, pages: all, strings: await overrides(tx, eventId) },
      now,
    );
    const scheduled = all
      .filter(
        (p) =>
          p.status === "published" &&
          typeof p.publishedAt === "string" &&
          Date.parse(p.publishedAt) > now.getTime(),
      )
      .map((p) => ({
        id: p.id as string,
        title: titleOf(p.title as Record<string, string> | undefined, locale),
        publishedAt: p.publishedAt as string,
      }));
    return { body, scheduled };
  }

  async function nextVersion(tx: Tx, eventId: string): Promise<number> {
    const [r] = (
      await tx.execute(
        sql`SELECT coalesce(max(version), 0) + 1 AS n FROM site_versions WHERE event_id = ${eventId}`,
      )
    ).rows as { n: number }[];
    return Number(r!.n);
  }

  async function diffIn(
    tx: Tx,
    orgId: string,
    q: { eventId: string; from?: number; to?: number },
  ): Promise<SiteDiffResult> {
    const owner = await eventOf(tx, orgId, q.eventId);
    const site = await siteRow(tx, q.eventId);
    if (!site) throw new ServiceError("site_not_found", 404);
    const stored = async (version: number) => {
      const row = await versionRow(tx, q.eventId, version);
      const body = row && (await loadVersionBody(tx, q.eventId, version));
      if (!row || !body) throw new ServiceError("version_not_found", 404);
      return { body, hash: row.content_hash };
    };
    const ctx = {
      defaultLocale: owner.sourceLocale!,
      enabledLocales: owner.enabledLocales,
      designColors: DESIGN_COLORS,
    };
    const fromVersion = q.from ?? site.live_version;
    const from = fromVersion === null ? null : await stored(fromVersion);
    let to: { body: SiteVersionBody; hash: string };
    let extra = {};
    if (q.to === undefined) {
      const draft = await draftBody(tx, q.eventId, site, new Date(), ctx.defaultLocale);
      to = { body: draft.body, hash: bodyHash(draft.body) };
      extra = {
        scheduled: draft.scheduled,
        publicForms: await publicForms(tx, q.eventId),
        outdated: await outdatedCounts(
          tx,
          q.eventId,
          site.id,
          draft.body.pages.map((p) => p.id),
        ),
      };
    } else to = await stored(q.to);
    return {
      from: fromVersion,
      to: q.to ?? null,
      hash: to.hash,
      unchanged: from !== null && from.hash === to.hash,
      nextVersion: q.to === undefined ? await nextVersion(tx, q.eventId) : null,
      ...siteDiff(from?.body ?? null, to.body, { ...ctx, ...extra }),
    };
  }

  /** A change of what is live, audited. `site:publish`, with the site row locked. */
  /**
   * A change of what is live, `site:publish`, with the row locked. Publishing and rolling back
   * need the `site` product; unpublishing does not, since taking the site down harms nothing.
   */
  function live<T extends LiveResult>(
    ctx: CallerContext,
    eventId: string,
    fn: (w: WriteScope, site: SiteRow, owner: Owner) => Promise<T>,
    o: { takeDown?: boolean } = {},
  ): Promise<T> {
    return runWrite(db, ctx, "site:publish", async (w) => {
      const owner = await eventOf(w.tx, ctx.orgId, eventId);
      if (!o.takeDown) await assertProduct(w.tx, eventId, "site");
      const site = await siteRow(w.tx, eventId, true);
      if (!site) throw new ServiceError("site_not_found", 404);
      return fn(w, site, owner);
    });
  }

  const checkLocale = (locale: string | undefined) => {
    if (locale !== undefined && !localeTag.safeParse(locale).success) {
      throw new ServiceError("invalid_locale", 400);
    }
  };

  /** The draft of an event as a web snapshot. Never stored. */
  async function previewIn(
    tx: Tx,
    q: { eventId: string; locale?: string; pageId?: string },
  ): Promise<LayoutSnapshot> {
    const row = await siteRow(tx, q.eventId);
    if (!row) throw new ServiceError("site_not_found", 404);
    const state = (await eventState(tx, q.eventId))!;
    const raw = await draftPages(tx, q.eventId);
    if (q.pageId !== undefined && !raw.some((p) => p.id === q.pageId)) {
      throw new ServiceError("not_found", 404);
    }
    const blocks = parsePageBlocks(raw);
    const liveBody = row.live_version
      ? await loadVersionBody(tx, q.eventId, row.live_version)
      : null;
    const event = snapshotEventFor(state);
    const input = previewInput({
      site: resourceOf(row, q.eventId, Site.schema.parse(row.doc)),
      pages: raw.map((p) => ({ ...p, blocks: blocks.get(p.id as string) })) as never,
      // The overrides visitors see: those of the live version.
      strings: liveBody?.strings.site ?? {},
      event: {
        id: event.id,
        perpetual: event.perpetual,
        ...(state.texts.name ? { name: state.texts.name } : {}),
        locales: {
          defaultLocale: event.defaultLocale,
          enabledLocales: event.enabledLocales,
        },
      },
      edition: event.editionId
        ? {
            id: event.editionId,
            timeZone: event.timeZone,
            dayStartsAt: event.dayStartsAt,
            startsOn: event.startsOn,
            endsOn: event.endsOn,
            ...(state.texts.editionName ? { name: state.texts.editionName } : {}),
          }
        : null,
      editions: Object.entries(state.texts.editions ?? {}).map(([id, e]) => ({ id, ...e })),
      locale: q.locale ?? event.defaultLocale,
      now: new Date().toISOString(),
      caps: currentCapabilities(),
      proto: PROTOCOL.current,
      ...(q.pageId !== undefined ? { page: q.pageId } : {}),
      ...logos,
    });
    return compileSite(core, input).snapshot as LayoutSnapshot;
  }

  const blocksOf = (page: Resource) => (page.blocks as StoredBlock[] | undefined) ?? [];
  /** A block operation is an update of its page: same checks, audited as `page.update`. */
  const editBlocks = (
    ctx: CallerContext,
    a: { pageId: string; ifMatch?: string },
    fn: (blocks: StoredBlock[]) => StoredBlock[],
  ) =>
    pages.modify(
      ctx,
      a.pageId,
      (page) => {
        const next = fn(blocksOf(page));
        return { blocks: next.length ? next : null };
      },
      { ifMatch: a.ifMatch },
    );

  return {
    get(ctx, q) {
      return runRead(db, ctx, async (tx) => {
        await eventOf(tx, ctx.orgId, q.eventId);
        const row = await siteRow(tx, q.eventId);
        if (!row) throw new ServiceError("site_not_found", 404);
        return resourceOf(row, q.eventId, Site.schema.parse(row.doc));
      });
    },

    update(ctx, a) {
      // A translator may start an update; what it may change is checked inside.
      return runWrite(db, ctx, ["site:write", "translations:write"], async (w) => {
        const owner = await eventOf(w.tx, ctx.orgId, a.eventId);
        const row = await siteRow(w.tx, a.eventId, true);
        if (a.ifMatch !== undefined && a.ifMatch !== row?.updated_at) {
          throw new ServiceError("version_mismatch", 412);
        }
        const prev = row ? (Site.schema.parse(row.doc) as Site & Doc) : null;
        const draft: Doc = { ...(prev ?? emptySite()) };
        for (const [k, v] of Object.entries(a.changes)) {
          if (v === null) delete draft[k];
          else if (v !== undefined) draft[k] = v;
        }
        draft.schemaVersion = Site.schemaVersion;
        const parsed = Site.schema.safeParse(draft);
        if (!parsed.success) throw invalid(parsed.error);
        const doc = parsed.data as Site & Doc;
        if (!SITE_DESIGN_IDS.includes(doc.design.id)) {
          throw new ServiceError("invalid_body", 400, { field: "design.id" });
        }
        // The design's manifest says which settings exist and what each holds.
        const [problem] = designSettingsProblems(doc.design.settings);
        if (problem) {
          throw new ServiceError("invalid_body", 400, {
            field: `design.settings.${problem.key}`,
            reason: problem.problem === "unknown" ? "unknown_setting" : "wrong_type",
          });
        }
        // Every pair is checked: a colour the theme leaves out shows the design's own.
        const warnings = { contrast: themeContrastIssues(doc.theme.colors, DESIGN_COLORS) };
        if (row && same(prev, doc)) return { ...resourceOf(row, a.eventId, doc), warnings };
        if (!w.can("site:write")) {
          const translation =
            prev !== null &&
            owner.sourceLocale !== null &&
            siteOnlyTranslations(prev, doc, owner.sourceLocale);
          if (!translation) w.require("site:write");
        }
        await storeSite(w, { eventId: a.eventId, owner, siteId: row?.id ?? null, prev, doc });
        const stored = (await siteRow(w.tx, a.eventId))!;
        return { ...resourceOf(stored, a.eventId, doc), warnings };
      });
    },

    preview(ctx, q) {
      checkLocale(q.locale);
      return runRead(db, ctx, async (tx) => {
        await eventOf(tx, ctx.orgId, q.eventId);
        return previewIn(tx, q);
      });
    },

    createPreviewLink(ctx, a) {
      const links = deps.previewLinks;
      if (!links) throw new ServiceError("preview_links_unavailable", 409);
      const expiresIn = a.expiresIn ?? PREVIEW_LINK_DEFAULT_SECONDS;
      if (
        !Number.isInteger(expiresIn) ||
        expiresIn < PREVIEW_LINK_MIN_SECONDS ||
        expiresIn > PREVIEW_LINK_MAX_SECONDS
      ) {
        throw new ServiceError("invalid_body", 400, { field: "expiresIn" });
      }
      return runWrite(db, ctx, "site:write", async (w) => {
        await eventOf(w.tx, ctx.orgId, a.eventId);
        const site = await siteRow(w.tx, a.eventId);
        if (!site) throw new ServiceError("site_not_found", 404);
        // The canonical host: the primary name, else the platform hostname, else the site's URL.
        const { host } = await canonicalSiteHost(w.tx, links, a.eventId);
        const base = host ? `https://${host}` : links.siteUrl?.replace(/\/+$/, "");
        if (!base) throw new ServiceError("site_url_missing", 409);
        const now = links.now?.() ?? new Date();
        const expiresAt = Math.floor(now.getTime() / 1000) + expiresIn;
        const token = previewToken(links.secret, a.eventId, expiresAt);
        // The token opens the draft: it is never written to the log.
        w.audit({
          action: "site.preview_link",
          entityType: "site",
          entityId: site.id,
          summary: { eventId: a.eventId, expiresAt: new Date(expiresAt * 1000).toISOString() },
        });
        return {
          url: `${base}/_/preview/${token}/`,
          token,
          expiresAt: new Date(expiresAt * 1000).toISOString(),
        };
      });
    },

    async draft(q) {
      const links = deps.previewLinks;
      if (!links) throw new ServiceError("preview_token_invalid", 401);
      const { eventId } = readPreviewToken(links.secret, q.token, links.now?.() ?? new Date());
      checkLocale(q.locale);
      // The token names the event; the organization is found as the public reads find it.
      const [found] = await publicLookup<{ org_id: string }>(
        db,
        sql`odeon_public_event_by_id(${eventId})`,
      );
      if (!found) throw new ServiceError("event_not_found", 404);
      return withOrg(db, found.org_id, (tx) => previewIn(tx, { eventId, locale: q.locale }));
    },

    diff(ctx, q) {
      return runRead(db, ctx, (tx) => diffIn(tx, ctx.orgId, q));
    },

    publish(ctx, a) {
      return live(ctx, a.eventId, async (w, site, owner) => {
        const now = new Date();
        const { body, scheduled } = await draftBody(
          w.tx,
          a.eventId,
          site,
          now,
          owner.sourceLocale!,
        );
        if (!body.site.homePageId || !body.pages.some((p) => p.id === body.site.homePageId)) {
          throw new ServiceError("home_page_missing", 422);
        }
        const hash = bodyHash(body);
        const current = site.live_version
          ? await versionRow(w.tx, a.eventId, site.live_version)
          : null;
        if (current?.content_hash === hash) {
          return { status: "unchanged" as const, liveVersion: site.live_version };
        }
        const before = site.live_version
          ? await loadVersionBody(w.tx, a.eventId, site.live_version)
          : null;
        const version = await nextVersion(w.tx, a.eventId);
        // The last check: the web snapshot of every enabled locale compiles. They are stored.
        const state = (await eventState(w.tx, a.eventId))!;
        const event = snapshotEventFor(state);
        const caps = currentCapabilities();
        const built = owner.enabledLocales.map((locale) => {
          try {
            return {
              locale,
              ...buildSnapshot(core, {
                event,
                locale,
                caps,
                proto: PROTOCOL.current,
                surface: "web",
                texts: state.texts,
                live: { version, body },
                ...logos,
              }),
            };
          } catch (err) {
            if (!(err instanceof ZodError)) throw err;
            const path = err.issues[0]?.path.map(String).join(".");
            throw new ServiceError("compile_failed", 422, { locale, ...(path ? { path } : {}) });
          }
        });
        const diff = siteDiff(before, body, {
          defaultLocale: owner.sourceLocale!,
          enabledLocales: owner.enabledLocales,
          designColors: DESIGN_COLORS,
          scheduled,
          publicForms: await publicForms(w.tx, a.eventId),
          outdated: await outdatedCounts(
            w.tx,
            a.eventId,
            site.id,
            body.pages.map((p) => p.id),
          ),
        });
        await w.tx.execute(sql`INSERT INTO site_versions
            (org_id, event_id, version, body, schema_version, content_hash, diff_summary, note,
             created_by)
          VALUES (${ctx.orgId}, ${a.eventId}, ${version}, ${JSON.stringify(body)}::jsonb,
            ${body.schemaVersion}, ${hash}, ${JSON.stringify(diff)}::jsonb, ${a.note ?? null},
            ${ctx.userId})`);
        await setLive(w.tx, a.eventId, version, body);
        for (const b of built) {
          const key = snapshotKey({
            surface: "web",
            locale: b.locale,
            caps,
            proto: PROTOCOL.current,
            versionHash: hash,
            event,
            texts: state.texts,
            ...BUILDS,
            release,
            ...logos,
          });
          await storeSnapshot(
            w.tx,
            { orgId: ctx.orgId, eventId: a.eventId, key },
            b.name,
            b.snapshot,
          );
        }
        w.audit({
          action: "site.publish",
          entityType: "site",
          entityId: site.id,
          summary: {
            eventId: a.eventId,
            version,
            from: site.live_version,
            contentHash: hash,
            ...(a.note ? { note: a.note } : {}),
            pages: {
              added: diff.pages.added.length,
              removed: diff.pages.removed.length,
              changed: diff.pages.changed.length,
            },
            site: diff.site,
          },
        });
        return { status: "published" as const, liveVersion: version };
      });
    },

    unpublish(ctx, a) {
      return live(
        ctx,
        a.eventId,
        async (w, site) => {
          if (site.live_version === null)
            return { status: "unchanged" as const, liveVersion: null };
          await setLive(w.tx, a.eventId, null, null);
          w.audit({
            action: "site.unpublish",
            entityType: "site",
            entityId: site.id,
            summary: { eventId: a.eventId, from: site.live_version },
          });
          return { status: "unpublished" as const, liveVersion: null };
        },
        { takeDown: true },
      );
    },

    rollback(ctx, a) {
      return live(ctx, a.eventId, async (w, site) => {
        const body = await loadVersionBody(w.tx, a.eventId, a.version);
        if (!body) throw new ServiceError("version_not_found", 404);
        if (site.live_version === a.version) {
          return { status: "unchanged" as const, liveVersion: a.version };
        }
        await setLive(w.tx, a.eventId, a.version, body);
        w.audit({
          action: "site.rollback",
          entityType: "site",
          entityId: site.id,
          summary: { eventId: a.eventId, from: site.live_version, version: a.version },
        });
        return { status: "rolled_back" as const, liveVersion: a.version };
      });
    },

    listVersions(ctx, q) {
      const limit = q.limit ?? VERSION_LIMIT_DEFAULT;
      const before = q.cursor === undefined ? null : Number(q.cursor);
      if (before !== null && !(Number.isInteger(before) && before > 0)) {
        throw new ServiceError("invalid_cursor", 400);
      }
      return runRead(db, ctx, async (tx) => {
        await eventOf(tx, ctx.orgId, q.eventId);
        const site = await siteRow(tx, q.eventId);
        const rows = (
          await tx.execute(sql`SELECT ${VERSION_COLUMNS} FROM site_versions
            WHERE event_id = ${q.eventId} ${before === null ? sql`` : sql`AND version < ${before}`}
            ORDER BY version DESC LIMIT ${limit + 1}`)
        ).rows as unknown as VersionRow[];
        const page = rows.slice(0, limit);
        return {
          items: page.map((r) => summaryOf(r, site?.live_version ?? null)),
          nextCursor: rows.length > limit ? String(page.at(-1)!.version) : null,
        };
      });
    },

    getVersion(ctx, q) {
      return runRead(db, ctx, async (tx) => {
        await eventOf(tx, ctx.orgId, q.eventId);
        const site = await siteRow(tx, q.eventId);
        const row = await versionRow(tx, q.eventId, q.version);
        const body = row && (await loadVersionBody(tx, q.eventId, q.version));
        if (!row || !body) throw new ServiceError("version_not_found", 404);
        return { ...summaryOf(row, site?.live_version ?? null), body };
      });
    },

    blockCatalog(ctx) {
      return runRead(db, ctx, async () => blockCatalogDocument());
    },

    addBlock(ctx, { pageId, ifMatch, block, ...where }) {
      return editBlocks(ctx, { pageId, ifMatch }, (blocks) => addBlock(blocks, block, where));
    },
    updateBlock(ctx, a) {
      return editBlocks(ctx, a, (blocks) => updateBlock(blocks, a.blockId, a.changes));
    },
    moveBlock(ctx, { pageId, blockId, ifMatch, ...where }) {
      return editBlocks(ctx, { pageId, ifMatch }, (blocks) => moveBlock(blocks, blockId, where));
    },
    removeBlock(ctx, a) {
      return editBlocks(ctx, a, (blocks) => removeBlock(blocks, a.blockId));
    },
  };
}
