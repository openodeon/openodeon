/**
 * Shaping `compileSite`'s input: from the documents the API returns, for a
 * draft preview (`previewInput`, used by the server's `site.preview` and by the admin in the
 * browser), and from a published version's body (`versionInput`). Pure.
 */
import {
  currentCapabilities,
  DAY_STARTS_AT_DEFAULT,
  isPublic,
  PROTOCOL,
  Site,
  Page,
  type OverridesByLocale,
  type Proto,
  type SiteVersionBody,
  type SnapshotEvent,
} from "@openodeon/schema";
import type { CompileSiteInput, EventTexts, SitePageInput } from "./compile.ts";

/** An event as `GET /v1/events/{id}` returns it: what a snapshot's `event` needs of it. */
export interface PreviewEvent {
  id: string;
  perpetual: boolean;
  /** Translatable: a snapshot's `event` carries it in its locale. */
  name?: Record<string, string>;
  locales: { defaultLocale: string; enabledLocales: string[] };
}

/** An edition as `GET /v1/editions/{id}` returns it: what a snapshot's `event` needs of it. */
export interface PreviewEdition {
  id: string;
  timeZone: string;
  dayStartsAt?: string;
  startsOn?: string;
  endsOn?: string;
  /** Translatable: a web snapshot's `event` carries it in its locale. */
  name?: Record<string, string>;
}

/** A season as `GET /v1/seasons` returns it: what a snapshot's `event.seasons` holds of it. */
export interface PreviewSeason {
  id: string;
  /** Translatable: a snapshot carries it in its locale. */
  name?: Record<string, string>;
  startsOn: string;
  endsOn: string;
}

/** The `event` of a web snapshot, from an event and the edition whose feeds the snapshot reads. */
export function snapshotEventOf(
  event: PreviewEvent,
  edition: PreviewEdition | null,
): SnapshotEvent {
  return {
    id: event.id,
    perpetual: event.perpetual,
    timeZone: edition?.timeZone ?? "UTC",
    defaultLocale: event.locales.defaultLocale,
    enabledLocales: event.locales.enabledLocales,
    editionId: edition?.id ?? null,
    dayStartsAt: edition?.dayStartsAt ?? DAY_STARTS_AT_DEFAULT,
    ...(edition?.startsOn ? { startsOn: edition.startsOn } : {}),
    ...(edition?.endsOn ? { endsOn: edition.endsOn } : {}),
  };
}

/**
 * What a snapshot's `event` carries flattened, from an event, the edition it shows, the event's
 * other editions, which the snapshot lists when its blocks name them, and its seasons.
 */
export function eventTexts(
  event: PreviewEvent,
  edition: PreviewEdition | null,
  others: readonly PreviewEdition[] = [],
  seasons: readonly PreviewSeason[] = [],
): EventTexts {
  const editions: NonNullable<EventTexts["editions"]> = {};
  for (const o of others) {
    if (o.id === edition?.id) continue;
    editions[o.id] = {
      ...(o.name && Object.keys(o.name).length ? { name: o.name } : {}),
      timeZone: o.timeZone,
      dayStartsAt: o.dayStartsAt ?? DAY_STARTS_AT_DEFAULT,
      ...(o.startsOn ? { startsOn: o.startsOn } : {}),
      ...(o.endsOn ? { endsOn: o.endsOn } : {}),
    };
  }
  return {
    ...(event.name ? { name: event.name } : {}),
    ...(edition?.name ? { editionName: edition.name } : {}),
    ...(Object.keys(editions).length ? { editions } : {}),
    ...(seasons.length
      ? {
          seasons: Object.fromEntries(
            seasons.map((s) => [
              s.id,
              {
                ...(s.name && Object.keys(s.name).length ? { name: s.name } : {}),
                startsOn: s.startsOn,
                endsOn: s.endsOn,
              },
            ]),
          ),
        }
      : {}),
  };
}

/** The site document as `site.get` returns it: the document, and the version that is live. */
export type PreviewSite = Site & { liveVersion?: number | null } & Record<string, unknown>;

/** A page as the `pages` resource returns it. */
export type PreviewPage = Page & Record<string, unknown>;

export interface PreviewDocuments {
  site: PreviewSite;
  /** Every live page of the event, drafts included. */
  pages: readonly PreviewPage[];
  /** The event's overrides of the `site` catalog, per locale. */
  strings?: OverridesByLocale;
  event: PreviewEvent;
  /** The edition shown; the public site shows the event's current one. */
  edition: PreviewEdition | null;
  /** The event's live editions: a block's query may name one of them. */
  editions?: readonly PreviewEdition[];
  /** The event's live seasons (a venue's): a block's query may name one of them. */
  seasons?: readonly PreviewSeason[];
  locale: string;
  /** An RFC 3339 instant: a page outside a publish at this moment is marked `draft`. */
  now: string;
  /** Block types to compile for. Default: every type this code knows. */
  caps?: readonly string[];
  proto?: Proto;
  /**
   * Compile this page whole and the others without their blocks. Pages compile independently, and
   * the others are only needed for links, navigation and slugs.
   */
  page?: string;
  /** The install's logo.dev publishable key, which the snapshot carries. */
  logoDevToken?: string;
}

/** The entity's own fields of an API resource: what the stored document holds. */
function documentOf<T>(
  entity: { schema: { shape: Record<string, unknown> } },
  resource: object,
): T {
  const keys = new Set(Object.keys(entity.schema.shape));
  return Object.fromEntries(Object.entries(resource).filter(([k]) => keys.has(k))) as T;
}

/**
 * The input of a draft preview: the draft documents in place of a version body, every page
 * included in position order, and a page that would stay out of a publish at `now` marked `draft`.
 * The snapshot's `site.version` is the one after the live version.
 */
export function previewInput(d: PreviewDocuments): CompileSiteInput {
  const now = Date.parse(d.now);
  const pages = d.pages
    .toSorted((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1))
    .map((p): SitePageInput => {
      const doc = documentOf<Page>(Page, p);
      const { blocks, ...rest } = doc;
      const kept = d.page !== undefined && d.page !== p.id ? undefined : blocks;
      return {
        ...rest,
        ...(kept?.length ? { blocks: kept } : {}),
        ...(isPublic(doc, now) ? {} : { draft: true }),
      };
    });
  return {
    surface: "web",
    locale: d.locale,
    caps: d.caps ?? currentCapabilities(),
    proto: d.proto ?? PROTOCOL.current,
    event: snapshotEventOf(d.event, d.edition),
    texts: eventTexts(d.event, d.edition, d.editions, d.seasons),
    site: {
      version: (d.site.liveVersion ?? 0) + 1,
      doc: documentOf<Site>(Site, d.site),
      pages,
    },
    strings: d.strings ?? {},
    ...(d.logoDevToken ? { logoDevToken: d.logoDevToken } : {}),
  };
}

/** The input of a published version's snapshot. */
export function versionInput(
  version: number,
  body: SiteVersionBody,
  o: Pick<CompileSiteInput, "surface" | "locale" | "caps" | "proto" | "event" | "texts"> &
    Pick<CompileSiteInput, "minSupportedBuild" | "recommendedBuild" | "logoDevToken">,
): CompileSiteInput {
  return {
    ...o,
    site: { version, doc: body.site, pages: body.pages },
    strings: body.strings.site,
  };
}
