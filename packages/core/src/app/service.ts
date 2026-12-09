/**
 * The app's services: the app document with its screens and their blocks, the preview,
 * the diff, publishing, rolling back, versions and the operational controls. Every call takes the
 * caller context; writes go through `runWrite` (permission, audit), reads through `runRead`.
 *
 * - The draft is `apps.doc`. Before the first write the event's app is the festival pack's default
 *   document: `get` answers it with `id: null`, and the first write starts from it.
 * - Every write of the document is a whole new document, checked against `App` and its references,
 *   with `ifMatch` against `updated_at`. Block and screen operations are such writes.
 * - Publishing is one transaction: lock the row, read the draft, build the body and its hash
 *   (nothing is written when it equals the live version's), compile the app snapshot of every
 *   enabled locale as the last check, insert the version, move `live_version`, notify `layout`.
 * - The controls are written beside the document with their own `ifMatch`, take effect at once and
 *   notify `layout` too. Rolling back never touches them.
 * - There is no unpublish: installed apps cannot be taken offline by a document. Maintenance mode
 *   in the controls is the lever.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  App,
  appCapabilities,
  appContrastIssues,
  AppControls,
  canonicalJson,
  localeTag,
  PROTOCOL,
  type ThemeContrastIssue,
  type AppVersionBody,
  type LayoutSnapshot,
  type Proto,
  type StoredBlock,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ZodError } from "zod";
import type { CallerContext } from "../access/context.ts";
import type { CoreBinding } from "../binding.ts";
import { ServiceError } from "../errors.ts";
import type { LiveScope } from "../live/index.ts";
import type { Owner } from "../resources/define.ts";
import { resolveParent } from "../resources/owner.ts";
import {
  addBlock,
  moveBlock,
  newBlockId,
  removeBlock,
  updateBlock,
  withIds,
  type BlockPatch,
  type NewBlock,
  type TicketSalesAddress,
} from "@openodeon/document";
import { bodyHash } from "@openodeon/document";
import {
  PREVIEW_LINK_DEFAULT_SECONDS,
  PREVIEW_LINK_MAX_SECONDS,
  PREVIEW_LINK_MIN_SECONDS,
  previewToken,
  readPreviewToken,
} from "../site/preview-link.ts";
import { catalogOverrides, loadAppVersionBody } from "../site/store.ts";
import {
  buildSnapshot,
  eventState,
  appLinkUrlOf,
  formPagesOf,
  ticketSalesOf,
  readControls,
  snapshotEventFor,
  type SiteAddressOptions,
} from "../snapshot.ts";
import { isoSql } from "../time.ts";
import { runRead, runWrite, type WriteScope } from "../write/path.ts";
import { appDiff, buildAppVersionBody, parseApp, type AppDiff } from "@openodeon/document";
import { defaultAppOf } from "./default.ts";
import { appOnlyTranslations, controlsOnlyTranslations } from "@openodeon/document";
import {
  appRow,
  insertRow,
  notifyLayout,
  storeApp,
  storeControls,
  type AppRow,
} from "./store-app.ts";
import { can } from "../access/permissions.ts";
import { publicLookup } from "../organizations/suspension.ts";
import { testSales } from "../tickets/test-checkout.ts";
import { assertProduct } from "../products/index.ts";

export const APP_VERSION_LIMIT_DEFAULT = 50;
export const APP_VERSION_LIMIT_MAX = 200;

/** The app document as the API returns it: the document, its event and what is live. */
export type AppResource = App & {
  /** Null until the first write: the document is then the festival pack's default. */
  id: string | null;
  eventId: string;
  /** The published version, null when nothing is published. */
  liveVersion: number | null;
  /** Changes with every write of the document; null before the first. */
  updatedAt: string | null;
  createdAt: string | null;
};

export interface AppWarnings {
  /** Text pairs of the palette under 4.5:1. A warning, never a refusal. */
  contrast: ThemeContrastIssue[];
}

/** The controls as the API returns them. */
export type AppControlsResource = AppControls & {
  eventId: string;
  /** Changes with every write of the controls; null before the first. */
  updatedAt: string | null;
};

export interface AppDiffResult extends AppDiff {
  /** The version compared from, null when nothing was published. */
  from: number | null;
  /** The version compared to, null for the draft. */
  to: number | null;
  /** `content_hash` of what is compared to. */
  hash: string;
  /** Both sides hash the same: a publish would write nothing. */
  unchanged: boolean;
  /** The number a publish of the draft would get, null when comparing to a version. */
  nextVersion: number | null;
}

export interface AppLiveResult {
  status: "published" | "unchanged" | "rolled_back";
  /** The version that is live after the call. */
  liveVersion: number | null;
}

export interface AppVersionSummary {
  version: number;
  contentHash: string;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
  /** This is the version apps get. */
  live: boolean;
  /** The diff against the version that was live when this one was published. */
  diffSummary: Record<string, unknown>;
}

/** A new block of a screen as a write may give it: the server names it when it has no id. */
export type NewAppBlock = Omit<NewBlock, "children">;

/** Where a block goes among its screen's blocks, from 0. Absent or past the end: last. */
export interface ScreenPlacement {
  position?: number;
}

/** A new screen as a write may give it: the server names it, and its blocks, when they have none. */
export interface NewScreen {
  id?: string;
  title: Record<string, string>;
  blocks?: NewAppBlock[];
}

/** A link that opens the draft app in openodeon Go, for someone without an account. */
export interface AppPreviewLink {
  /** `{server}/go/{token}`: a page that hands the link to openodeon Go. */
  url: string;
  token: string;
  /** When the link stops working. */
  expiresAt: string;
}

/** The draft as an app snapshot, as served to the holder of a preview link. */
export interface AppDraftSnapshot {
  /** The sha256 of `text`, as the offline store names a snapshot. */
  name: string;
  /** The snapshot's canonical JSON. */
  text: string;
}

type Where = { eventId: string; ifMatch?: string };

export interface AppService {
  get(ctx: CallerContext, q: { eventId: string }): Promise<AppResource>;
  update(
    ctx: CallerContext,
    a: Where & { changes: Record<string, unknown> },
  ): Promise<AppResource & { warnings: AppWarnings }>;
  addScreen(
    ctx: CallerContext,
    a: Where & { screen: NewScreen; position?: number },
  ): Promise<AppResource>;
  updateScreen(
    ctx: CallerContext,
    a: Where & {
      screenId: string;
      changes: { title?: Record<string, string> };
    },
  ): Promise<AppResource>;
  removeScreen(ctx: CallerContext, a: Where & { screenId: string }): Promise<AppResource>;
  addBlock(
    ctx: CallerContext,
    a: Where & { screenId: string; block: NewAppBlock } & ScreenPlacement,
  ): Promise<AppResource>;
  updateBlock(
    ctx: CallerContext,
    a: Where & { screenId: string; blockId: string; changes: BlockPatch },
  ): Promise<AppResource>;
  moveBlock(
    ctx: CallerContext,
    a: Where & { screenId: string; blockId: string } & ScreenPlacement,
  ): Promise<AppResource>;
  removeBlock(
    ctx: CallerContext,
    a: Where & { screenId: string; blockId: string },
  ): Promise<AppResource>;
  preview(ctx: CallerContext, q: { eventId: string; locale?: string }): Promise<LayoutSnapshot>;
  /**
   * Makes a preview link of the event's draft app (`app:write`, audited as `app.preview_link`).
   * `expiresIn` is in seconds: 24 hours by default, 7 days at most.
   */
  createPreviewLink(
    ctx: CallerContext,
    a: { eventId: string; expiresIn?: number },
  ): Promise<AppPreviewLink>;
  /**
   * The app snapshot `preview` compiles, for the holder of a preview link's token and the block
   * types its client renders: no caller, the token names the event. `401 preview_token_invalid`,
   * `410 preview_token_expired`, `404 event_not_found`.
   */
  draft(q: {
    token: string;
    locale?: string;
    /** Read once the token is accepted, so a refusal of the capabilities never comes first. */
    caps(): Promise<string[]>;
    proto: Proto;
  }): Promise<AppDraftSnapshot>;
  /**
   * What a live stream opened with a preview link's token follows, and when the token ends. The
   * same refusals as `draft`.
   */
  draftScope(q: { token: string }): Promise<{ scope: LiveScope; expiresAt: number }>;
  diff(
    ctx: CallerContext,
    q: { eventId: string; from?: number; to?: number },
  ): Promise<AppDiffResult>;
  publish(ctx: CallerContext, a: { eventId: string; note?: string }): Promise<AppLiveResult>;
  rollback(ctx: CallerContext, a: { eventId: string; version: number }): Promise<AppLiveResult>;
  listVersions(
    ctx: CallerContext,
    q: { eventId: string; cursor?: string; limit?: number },
  ): Promise<{ items: AppVersionSummary[]; nextCursor: string | null }>;
  getVersion(
    ctx: CallerContext,
    q: { eventId: string; version: number },
  ): Promise<AppVersionSummary & { body: AppVersionBody }>;
  getControls(ctx: CallerContext, q: { eventId: string }): Promise<AppControlsResource>;
  updateControls(
    ctx: CallerContext,
    a: Where & { changes: Record<string, unknown> },
  ): Promise<AppControlsResource>;
}

export interface AppServiceDeps {
  db: Db;
  core: CoreBinding;
  /** The install's logo.dev publishable key (`ODEON_LOGO_DEV_TOKEN`): a draft's snapshot carries it. */
  logoDevToken?: string;
  /**
   * How the install addresses an event's website: a draft's snapshot gives its `formsUrl` and,
   * with the preview links' `baseUrl`, its `appLinkUrl` from it.
   */
  site?: SiteAddressOptions;
  /** Preview links. Without it no link is made and no token is accepted. */
  previewLinks?: {
    /** `ODEON_AUTH_SECRET`: the tokens' key is derived from it. */
    secret: string;
    /** `ODEON_BASE_URL`: where this server answers; links are made on it. */
    baseUrl: string;
    /** The clock, for tests. */
    now?(): Date;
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

function resourceOf(row: AppRow | null, eventId: string, doc: App): AppResource {
  return {
    ...doc,
    id: row?.id ?? null,
    eventId,
    liveVersion: row?.live_version ?? null,
    updatedAt: row?.updated_at ?? null,
    createdAt: row?.created_at ?? null,
  };
}

/** The draft: the stored document, else the festival pack's default for the event. */
const draftOf = (row: AppRow | null, owner: Owner): App =>
  row ? parseApp(row.doc) : defaultAppOf(owner);

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

const invalid = (err: ZodError) => {
  const path = err.issues[0]?.path ?? [];
  return new ServiceError(
    "invalid_body",
    400,
    path.length ? { field: path.map(String).join(".") } : {},
  );
};

/** JSON merge patch of top-level parts: each part replaced whole, `null` removes it. */
function mergeTop(base: Record<string, unknown>, changes: Record<string, unknown>) {
  const out = { ...base };
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) delete out[k];
    else if (v !== undefined) out[k] = v;
  }
  return out;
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

const summaryOf = (r: VersionRow, live: number | null): AppVersionSummary => ({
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
      sql`SELECT ${VERSION_COLUMNS} FROM app_versions
        WHERE event_id = ${eventId} AND version = ${version}`,
    )
  ).rows as unknown as VersionRow[];
  return row ?? null;
}

async function nextVersion(tx: Tx, eventId: string): Promise<number> {
  const [r] = (
    await tx.execute(
      sql`SELECT coalesce(max(version), 0) + 1 AS n FROM app_versions WHERE event_id = ${eventId}`,
    )
  ).rows as { n: number }[];
  return Number(r!.n);
}

const screenNotFound = () => new ServiceError("screen_not_found", 404);

export function createAppService(deps: AppServiceDeps): AppService {
  const { db, core } = deps;

  /**
   * One write of the document: `next` turns the draft into the new document, which is checked
   * against `App` and its references, stored and audited as `app.update`.
   */
  function edit(
    ctx: CallerContext,
    a: Where,
    next: (doc: App) => Record<string, unknown>,
    translatable = false,
  ): Promise<AppResource & { warnings: AppWarnings }> {
    // A translator may start a write that can hold translations; what it changes is checked inside.
    const anyOf = translatable ? (["app:write", "translations:write"] as const) : "app:write";
    return runWrite(db, ctx, anyOf, async (w) => {
      const owner = await eventOf(w.tx, ctx.orgId, a.eventId);
      const row = await appRow(w.tx, a.eventId, true);
      if (a.ifMatch !== undefined && a.ifMatch !== row?.updated_at) {
        throw new ServiceError("version_mismatch", 412);
      }
      const prev = draftOf(row, owner);
      const parsed = App.schema.safeParse({
        ...next(prev),
        schemaVersion: App.schemaVersion,
      });
      if (!parsed.success) throw invalid(parsed.error);
      const doc = parsed.data;
      const warnings = { contrast: appContrastIssues(doc.theme) };
      if (row && same(prev, doc)) return { ...resourceOf(row, a.eventId, doc), warnings };
      if (!w.can("app:write")) {
        // The default document has no units until the first write by someone who may edit it.
        const translation =
          row !== null &&
          owner.sourceLocale !== null &&
          appOnlyTranslations(prev, doc, owner.sourceLocale);
        if (!translation) w.require("app:write");
      }
      const stored = await storeApp(w, {
        eventId: a.eventId,
        owner,
        row,
        prev,
        doc,
      });
      return { ...resourceOf(stored, a.eventId, doc), warnings };
    });
  }

  /** A write of one screen's blocks. */
  const editScreen = (
    ctx: CallerContext,
    a: Where & { screenId: string },
    fn: (blocks: StoredBlock[]) => StoredBlock[],
    translatable = false,
  ) =>
    edit(
      ctx,
      a,
      (doc) => {
        const screen = doc.screens.find((s) => s.id === a.screenId);
        if (!screen) throw screenNotFound();
        return {
          ...doc,
          screens: doc.screens.map((s) => (s === screen ? { ...s, blocks: fn(s.blocks) } : s)),
        };
      },
      translatable,
    );

  const withoutWarnings = async (p: Promise<AppResource & { warnings: AppWarnings }>) => {
    const { warnings: _warnings, ...rest } = await p;
    return rest as AppResource;
  };

  async function diffIn(
    tx: Tx,
    orgId: string,
    q: { eventId: string; from?: number; to?: number },
  ): Promise<AppDiffResult> {
    const owner = await eventOf(tx, orgId, q.eventId);
    const row = await appRow(tx, q.eventId);
    const stored = async (version: number) => {
      const v = await versionRow(tx, q.eventId, version);
      const body = v && (await loadAppVersionBody(tx, q.eventId, version));
      if (!v || !body) throw new ServiceError("version_not_found", 404);
      return { body, hash: v.content_hash };
    };
    const fromVersion = q.from ?? row?.live_version ?? null;
    const from = fromVersion === null ? null : await stored(fromVersion);
    let to: { body: AppVersionBody; hash: string };
    if (q.to === undefined) {
      const body = buildAppVersionBody(
        draftOf(row, owner),
        await catalogOverrides(tx, q.eventId, "app"),
      );
      to = { body, hash: bodyHash(body) };
    } else to = await stored(q.to);
    return {
      from: fromVersion,
      to: q.to ?? null,
      hash: to.hash,
      unchanged: from !== null && from.hash === to.hash,
      nextVersion: q.to === undefined ? await nextVersion(tx, q.eventId) : null,
      ...appDiff(from?.body ?? null, to.body, {
        defaultLocale: owner.sourceLocale!,
        enabledLocales: owner.enabledLocales,
      }),
    };
  }

  /** A change of what is live, audited. `app:publish` and the `app` product, with the row locked. */
  function live<T>(
    ctx: CallerContext,
    eventId: string,
    fn: (w: WriteScope, row: AppRow | null, owner: Owner) => Promise<T>,
  ): Promise<T> {
    return runWrite(db, ctx, "app:publish", async (w) => {
      const owner = await eventOf(w.tx, ctx.orgId, eventId);
      await assertProduct(w.tx, eventId, "app");
      return fn(w, await appRow(w.tx, eventId, true), owner);
    });
  }

  const checkLocale = (locale: string | undefined) => {
    if (locale !== undefined && !localeTag.safeParse(locale).success) {
      throw new ServiceError("invalid_locale", 400);
    }
  };

  /**
   * The draft of an event as an app snapshot, never stored: the draft document over the live
   * version's string overrides, with no controls (no gate, no maintenance, no kill switch).
   */
  async function draftIn(
    tx: Tx,
    owner: Owner,
    q: {
      eventId: string;
      locale?: string;
      caps: string[];
      proto: Proto;
      /**
       * openodeon Go's draft, which never sells for real: with a link made by staff with
       * `tickets:write` it sells in test mode (`testTicketSales`), otherwise not at all. Absent
       * (the admin's preview): it sells as the published app does.
       */
      go?: { testTickets: boolean };
    },
  ) {
    const row = await appRow(tx, q.eventId);
    const state = (await eventState(tx, q.eventId))!;
    // The overrides apps see: those of the live version.
    const liveBody = row?.live_version
      ? await loadAppVersionBody(tx, q.eventId, row.live_version)
      : null;
    const formPages = formPagesOf(state.hosts, deps.site, q.eventId);
    const ticketSales = !q.go
      ? ticketSalesOf(state, deps.site, q.eventId)
      : q.go.testTickets
        ? await testTicketSales(tx, state, q.eventId)
        : null;
    const appLinkUrl = appLinkUrlOf(state.hosts, deps.site, deps.previewLinks?.baseUrl, q.eventId);
    return buildSnapshot(core, {
      event: snapshotEventFor(state),
      ...(formPages ? { formPages } : {}),
      ...(ticketSales ? { ticketSales } : {}),
      ...(appLinkUrl ? { appLinkUrl } : {}),
      locale: q.locale ?? owner.sourceLocale!,
      caps: q.caps,
      proto: q.proto,
      texts: state.texts,
      app: {
        version: (row?.live_version ?? 0) + 1,
        doc: draftOf(row, owner),
        strings: liveBody?.strings ?? {},
      },
      ...(deps.logoDevToken ? { logoDevToken: deps.logoDevToken } : {}),
    });
  }

  /**
   * The checkout of openodeon Go's draft: always the edition's test checkout (`?test={key}`), and
   * the sessions that sell in it whether or not sales are open; null while the edition has no test
   * account, the event lacks `tickets` or the install knows no address for the website.
   */
  async function testTicketSales(
    tx: Tx,
    state: NonNullable<Awaited<ReturnType<typeof eventState>>>,
    eventId: string,
  ): Promise<TicketSalesAddress | null> {
    const editionId = state.event.editionId;
    const secret = deps.previewLinks?.secret;
    if (!editionId || !secret) return null;
    const test = await testSales(tx, secret, eventId, editionId);
    if (!test) return null;
    const pages = ticketSalesOf(
      { hosts: state.hosts, sales: { currency: test.currency } },
      deps.site,
      eventId,
    )?.pages;
    return pages
      ? {
          pages,
          currency: test.currency,
          test: { key: test.key, sessions: test.sessions },
        }
      : null;
  }

  /** The event a preview link's token opens, found as the public reads find it. */
  async function tokenEvent(token: string) {
    const links = deps.previewLinks;
    if (!links) throw new ServiceError("preview_token_invalid", 401);
    const read = readPreviewToken(links.secret, token, links.now?.() ?? new Date(), "app");
    const [found] = await publicLookup<{ org_id: string }>(
      db,
      sql`odeon_public_event_by_id(${read.eventId})`,
    );
    if (!found) throw new ServiceError("event_not_found", 404);
    return { ...read, orgId: found.org_id };
  }

  return {
    get(ctx, q) {
      return runRead(db, ctx, async (tx) => {
        const owner = await eventOf(tx, ctx.orgId, q.eventId);
        const row = await appRow(tx, q.eventId);
        return resourceOf(row, q.eventId, draftOf(row, owner));
      });
    },

    update(ctx, a) {
      return edit(ctx, a, (doc) => mergeTop(doc, a.changes), true);
    },

    addScreen(ctx, { screen, position, ...a }) {
      return withoutWarnings(
        edit(ctx, a, (doc) => {
          const added = {
            id: screen.id ?? newBlockId(),
            title: screen.title,
            blocks: (screen.blocks ?? []).map(withIds),
          };
          const at =
            position === undefined
              ? doc.screens.length
              : Math.min(Math.max(position, 0), doc.screens.length);
          return {
            ...doc,
            screens: doc.screens.toSpliced(at, 0, added as App["screens"][number]),
          };
        }),
      );
    },

    updateScreen(ctx, { screenId, changes, ...a }) {
      return withoutWarnings(
        edit(
          ctx,
          a,
          (doc) => {
            if (!doc.screens.some((s) => s.id === screenId)) throw screenNotFound();
            return {
              ...doc,
              screens: doc.screens.map((s) =>
                s.id === screenId && changes.title !== undefined
                  ? { ...s, title: changes.title }
                  : s,
              ),
            };
          },
          true,
        ),
      );
    },

    removeScreen(ctx, { screenId, ...a }) {
      return withoutWarnings(
        edit(ctx, a, (doc) => {
          if (!doc.screens.some((s) => s.id === screenId)) throw screenNotFound();
          return {
            ...doc,
            screens: doc.screens.filter((s) => s.id !== screenId),
          };
        }),
      );
    },

    addBlock(ctx, { screenId, block, position, ...a }) {
      return withoutWarnings(
        editScreen(ctx, { ...a, screenId }, (blocks) => addBlock(blocks, block, { position })),
      );
    },
    updateBlock(ctx, { screenId, blockId, changes, ...a }) {
      return withoutWarnings(
        editScreen(
          ctx,
          { ...a, screenId },
          (blocks) => updateBlock(blocks, blockId, changes),
          true,
        ),
      );
    },
    moveBlock(ctx, { screenId, blockId, position, ...a }) {
      return withoutWarnings(
        editScreen(ctx, { ...a, screenId }, (blocks) => moveBlock(blocks, blockId, { position })),
      );
    },
    removeBlock(ctx, { screenId, blockId, ...a }) {
      return withoutWarnings(
        editScreen(ctx, { ...a, screenId }, (blocks) => removeBlock(blocks, blockId)),
      );
    },

    preview(ctx, q) {
      checkLocale(q.locale);
      return runRead(db, ctx, async (tx) => {
        const owner = await eventOf(tx, ctx.orgId, q.eventId);
        const built = await draftIn(tx, owner, {
          ...q,
          caps: appCapabilities(),
          proto: PROTOCOL.current,
        });
        return built.snapshot;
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
      return runWrite(db, ctx, "app:write", async (w) => {
        await eventOf(w.tx, ctx.orgId, a.eventId);
        const row = await appRow(w.tx, a.eventId);
        const now = links.now?.() ?? new Date();
        const expiresAt = Math.floor(now.getTime() / 1000) + expiresIn;
        // Made by someone who may read the test checkout: the draft sells in test mode.
        const tickets = can(ctx, "tickets:write");
        const token = previewToken(links.secret, a.eventId, expiresAt, "app", tickets);
        // The token opens the draft: it is never written to the log.
        w.audit({
          action: "app.preview_link",
          entityType: "app",
          // Before the first write the app has no row: the entry names its event.
          entityId: row?.id ?? a.eventId,
          summary: {
            eventId: a.eventId,
            expiresAt: new Date(expiresAt * 1000).toISOString(),
            testTickets: tickets,
          },
        });
        return {
          url: `${links.baseUrl.replace(/\/+$/, "")}/go/${token}`,
          token,
          expiresAt: new Date(expiresAt * 1000).toISOString(),
        };
      });
    },

    async draft(q) {
      const { eventId, orgId, tickets } = await tokenEvent(q.token);
      checkLocale(q.locale);
      const caps = await q.caps();
      return withOrg(db, orgId, async (tx) => {
        const owner = await eventOf(tx, orgId, eventId);
        const { name, snapshot } = await draftIn(tx, owner, {
          ...q,
          caps,
          eventId,
          go: { testTickets: tickets },
        });
        return { name, text: canonicalJson(snapshot) };
      });
    },

    async draftScope(q) {
      const { eventId, orgId, expiresAt } = await tokenEvent(q.token);
      const state = await withOrg(db, orgId, (tx) => eventState(tx, eventId));
      if (!state) throw new ServiceError("event_not_found", 404);
      // Before the event has an edition there is no feed to follow: the draft and the layout only.
      return { scope: { orgId, eventId, editionId: state.event.editionId ?? "" }, expiresAt };
    },

    diff(ctx, q) {
      return runRead(db, ctx, (tx) => diffIn(tx, ctx.orgId, q));
    },

    publish(ctx, a) {
      return live(ctx, a.eventId, async (w, found, owner) => {
        const row = found ?? (await insertRow(w, a.eventId, owner, defaultAppOf(owner)));
        const body = buildAppVersionBody(
          parseApp(row.doc),
          await catalogOverrides(w.tx, a.eventId, "app"),
        );
        const hash = bodyHash(body);
        const current = row.live_version
          ? await versionRow(w.tx, a.eventId, row.live_version)
          : null;
        if (current?.content_hash === hash) {
          return {
            status: "unchanged" as const,
            liveVersion: row.live_version,
          };
        }
        const before = row.live_version
          ? await loadAppVersionBody(w.tx, a.eventId, row.live_version)
          : null;
        const version = await nextVersion(w.tx, a.eventId);
        // The last check: the app snapshot of every enabled locale compiles.
        const state = (await eventState(w.tx, a.eventId))!;
        for (const locale of owner.enabledLocales) {
          try {
            buildSnapshot(core, {
              event: snapshotEventFor(state),
              locale,
              caps: appCapabilities(),
              proto: PROTOCOL.current,
              texts: state.texts,
              app: { version, doc: body.app, strings: body.strings },
              controls: readControls(row.controls),
            });
          } catch (err) {
            if (!(err instanceof ZodError)) throw err;
            const path = err.issues[0]?.path.map(String).join(".");
            throw new ServiceError("compile_failed", 422, {
              locale,
              ...(path ? { path } : {}),
            });
          }
        }
        const diff = appDiff(before, body, {
          defaultLocale: owner.sourceLocale!,
          enabledLocales: owner.enabledLocales,
        });
        await w.tx.execute(sql`INSERT INTO app_versions
            (org_id, event_id, version, body, schema_version, content_hash, diff_summary, note,
             created_by)
          VALUES (${ctx.orgId}, ${a.eventId}, ${version}, ${JSON.stringify(body)}::jsonb,
            ${body.schemaVersion}, ${hash}, ${JSON.stringify(diff)}::jsonb, ${a.note ?? null},
            ${ctx.userId})`);
        await w.tx.execute(
          sql`UPDATE apps SET live_version = ${version} WHERE event_id = ${a.eventId}`,
        );
        await notifyLayout(w.tx, a.eventId);
        w.audit({
          action: "app.publish",
          entityType: "app",
          entityId: row.id,
          summary: {
            eventId: a.eventId,
            version,
            from: row.live_version,
            contentHash: hash,
            ...(a.note ? { note: a.note } : {}),
            screens: {
              added: diff.screens.added.length,
              removed: diff.screens.removed.length,
              changed: diff.screens.changed.length,
            },
            app: diff.app,
          },
        });
        return { status: "published" as const, liveVersion: version };
      });
    },

    rollback(ctx, a) {
      return live(ctx, a.eventId, async (w, row) => {
        const body = await loadAppVersionBody(w.tx, a.eventId, a.version);
        if (!row || !body) throw new ServiceError("version_not_found", 404);
        if (row.live_version === a.version) {
          return { status: "unchanged" as const, liveVersion: a.version };
        }
        await w.tx.execute(
          sql`UPDATE apps SET live_version = ${a.version} WHERE event_id = ${a.eventId}`,
        );
        await notifyLayout(w.tx, a.eventId);
        w.audit({
          action: "app.rollback",
          entityType: "app",
          entityId: row.id,
          summary: {
            eventId: a.eventId,
            from: row.live_version,
            version: a.version,
          },
        });
        return { status: "rolled_back" as const, liveVersion: a.version };
      });
    },

    listVersions(ctx, q) {
      const limit = q.limit ?? APP_VERSION_LIMIT_DEFAULT;
      const before = q.cursor === undefined ? null : Number(q.cursor);
      if (before !== null && !(Number.isInteger(before) && before > 0)) {
        throw new ServiceError("invalid_cursor", 400);
      }
      return runRead(db, ctx, async (tx) => {
        await eventOf(tx, ctx.orgId, q.eventId);
        const row = await appRow(tx, q.eventId);
        const rows = (
          await tx.execute(sql`SELECT ${VERSION_COLUMNS} FROM app_versions
            WHERE event_id = ${q.eventId} ${before === null ? sql`` : sql`AND version < ${before}`}
            ORDER BY version DESC LIMIT ${limit + 1}`)
        ).rows as unknown as VersionRow[];
        const page = rows.slice(0, limit);
        return {
          items: page.map((r) => summaryOf(r, row?.live_version ?? null)),
          nextCursor: rows.length > limit ? String(page.at(-1)!.version) : null,
        };
      });
    },

    getVersion(ctx, q) {
      return runRead(db, ctx, async (tx) => {
        await eventOf(tx, ctx.orgId, q.eventId);
        const row = await appRow(tx, q.eventId);
        const v = await versionRow(tx, q.eventId, q.version);
        const body = v && (await loadAppVersionBody(tx, q.eventId, q.version));
        if (!v || !body) throw new ServiceError("version_not_found", 404);
        return { ...summaryOf(v, row?.live_version ?? null), body };
      });
    },

    getControls(ctx, q) {
      return runRead(db, ctx, async (tx) => {
        await eventOf(tx, ctx.orgId, q.eventId);
        const row = await appRow(tx, q.eventId);
        return {
          ...readControls(row?.controls),
          eventId: q.eventId,
          updatedAt: row?.controls_updated_at ?? null,
        };
      });
    },

    updateControls(ctx, a) {
      // A translator may start a write; only the maintenance message's translations are theirs.
      return runWrite(db, ctx, ["app:publish", "translations:write"], async (w) => {
        const owner = await eventOf(w.tx, ctx.orgId, a.eventId);
        const row = await appRow(w.tx, a.eventId, true);
        if (a.ifMatch !== undefined && a.ifMatch !== row?.controls_updated_at) {
          throw new ServiceError("version_mismatch", 412);
        }
        const prev = readControls(row?.controls);
        const parsed = AppControls.safeParse(mergeTop(prev, a.changes));
        if (!parsed.success) throw invalid(parsed.error);
        const controls = parsed.data;
        if (!w.can("app:publish")) {
          // Checked before a write that changes nothing too: a translator names the message only.
          const translation =
            row !== null &&
            owner.sourceLocale !== null &&
            Object.keys(a.changes).every((k) => k === "maintenance") &&
            controlsOnlyTranslations(prev, controls, owner.sourceLocale);
          if (!translation) w.require("app:publish");
        }
        if (row && same(prev, controls)) {
          return { ...controls, eventId: a.eventId, updatedAt: row.controls_updated_at };
        }
        const stored = await storeControls(w, {
          eventId: a.eventId,
          owner,
          row,
          prev,
          controls,
          defaultDoc: () => defaultAppOf(owner),
        });
        return {
          ...controls,
          eventId: a.eventId,
          updatedAt: stored.controls_updated_at,
        };
      });
    },
  };
}
