/**
 * The media library on the server: uploads and URL imports (sniffed, measured, fetched
 * safely), the public original and variant URLs, and the engine that renders variants, which are
 * kept in the file store. The variants the apps and the website ask for are rendered when a media
 * item is made.
 */
import {
  createMediaService,
  hasVariants,
  mediaUrlKeys,
  mediaUrls,
  readUploadLinkToken,
  ServiceError,
  type CallerContext,
  type Keyring,
  type MediaService,
  type MediaUrls,
  type Services,
} from "@openodeon/core";
import { withOrg, type Db } from "@openodeon/db";
import { APP_VARIANT_WIDTHS, SITE_VARIANT_WIDTHS } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { Logger } from "../log.ts";
import type { Storage } from "../storage/index.ts";
import { createDelivery, type Delivery } from "./delivery.ts";
import { sharpEngine } from "./engines.ts";
import { safeFetch, type FetchPolicy } from "./fetch.ts";
import { inspect } from "./inspect.ts";
import { membership } from "../mcp/token.ts";

export interface MediaOptions {
  /**
   * What media and map tile URLs start with (ODEON_MEDIA_BASE_URL, else ODEON_BASE_URL): a public
   * address that answers this server's `/v1/media-files/*` and `/v1/map-tiles/*`.
   */
  baseUrl: string;
  /** Variants rendered at once. Default 2. */
  concurrency?: number;
  /** Overrides of the URL fetcher's rules (tests). `maxBytes` defaults to the upload limit. */
  fetch?: Partial<FetchPolicy>;
}

export interface MediaRuntime {
  /** What media URLs start with (`MediaOptions.baseUrl`). */
  baseUrl: string;
  urls: MediaUrls;
  /** Whether items carry their `url`: false when the server was given no public origin. */
  publicUrls: boolean;
  service: MediaService;
  delivery: Delivery;
  maxBytes: number;
  /** A media item was made: its variants are rendered once the write is committed. */
  prerenderLater(orgId: string, id: string): void;
  /**
   * The caller an upload link's token stands for, with the role its user holds now: someone
   * removed from the organization since the link was made uploads nothing with it.
   */
  uploadLinkCaller(token: unknown): Promise<CallerContext>;
}

/** Media URLs on `baseUrl`, signed with keys of the secrets keyring. */
export function mediaUrlsOf(baseUrl: string, secrets: Keyring): MediaUrls {
  return mediaUrls(baseUrl, mediaUrlKeys(secrets));
}

export function createMediaRuntime(deps: {
  db: Db;
  services: Services;
  storage: Storage;
  log: Logger;
  urls: MediaUrls;
  publicUrls: boolean;
  maxBytes: number;
  options: MediaOptions;
  /** Upload links: the auth secret that signs them and this server's own address. */
  uploadLinks: { secret: string; baseUrl: string };
}): MediaRuntime {
  const { db, services, storage, log, urls, publicUrls, maxBytes, options, uploadLinks } = deps;
  const delivery = createDelivery({
    db,
    storage,
    urls,
    engine: sharpEngine(),
    concurrency: options.concurrency ?? 2,
    log,
  });
  /**
   * Renders the variants of a new image that the apps and the website ask for, as WebP, so that
   * nobody waits for a render: the widths of each up to the first that holds the whole image, as
   * neither asks for a wider one. The website's AVIF
   * is left to the first request for it: it takes several times as long to make. One item at a
   * time, each render under the limit a request's render runs under, so requests are not kept
   * waiting. Nobody waits for this, nothing of it outlives the process, and a variant it did not
   * make is rendered when it is asked for.
   */
  const added: { orgId: string; id: string }[] = [];
  let prerendering = false;
  async function prerender(orgId: string, id: string) {
    // The write that made the item may not be committed yet: it is looked for three times.
    type Item = { file_id: string; content_type: string; width: number | null };
    let item: Item | undefined;
    for (const wait of [0, 500, 3000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      [item] = (
        await withOrg(db, orgId, (tx) =>
          tx.execute(sql`SELECT file_id::text AS file_id, content_type, width FROM media
            WHERE id = ${id}::uuid AND deleted_at IS NULL`),
        )
      ).rows as Item[];
      if (item) break;
    }
    if (!item || !hasVariants(item.content_type)) return;
    const file = await delivery.find(
      orgId,
      id,
      urls.signature({ orgId, id, fileId: item.file_id }),
    );
    if (!file) return;
    const width = item.width ?? Infinity;
    const upTo = (all: readonly number[]) => {
      const cover = all.find((w) => w >= width) ?? Infinity;
      return all.filter((w) => w <= cover);
    };
    const widths = new Set([...upTo(APP_VARIANT_WIDTHS), ...upTo(SITE_VARIANT_WIDTHS)]);
    for (const w of [...widths].sort((a, b) => a - b)) await delivery.variant(file, `w${w}.webp`);
  }
  function prerenderLater(orgId: string, id: string) {
    if (!publicUrls) return;
    added.push({ orgId, id });
    if (prerendering) return;
    prerendering = true;
    void (async () => {
      for (let next = added.shift(); next; next = added.shift()) {
        await prerender(next.orgId, next.id).catch((err: unknown) =>
          log.error("media.prerender_failed", { media: next!.id, error: String(err) }),
        );
      }
      prerendering = false;
    })();
  }
  const service = createMediaService({
    db,
    services,
    ...(publicUrls ? { mediaUrl: urls.url } : {}),
    uploadLinks: {
      secret: uploadLinks.secret,
      url: `${uploadLinks.baseUrl.replace(/\/+$/, "")}/v1/media/upload-links/file`,
      maxBytes,
    },
    host: {
      put: (key, bytes, contentType) => storage.put(key, bytes, contentType),
      delete: (key) => storage.delete(key),
      inspect,
      async fetchUrl(url) {
        const { bytes } = await safeFetch(url, { maxBytes, ...options.fetch });
        return inspect(bytes);
      },
    },
  });
  return {
    baseUrl: options.baseUrl,
    urls,
    publicUrls,
    service,
    delivery,
    maxBytes,
    prerenderLater,
    async uploadLinkCaller(token) {
      const holder = readUploadLinkToken(uploadLinks.secret, token);
      const member = await membership(db, holder.orgId, holder.userId);
      if (!member) throw new ServiceError("not_a_member", 403);
      if (member.suspendedAt) throw new ServiceError("organization_suspended", 503);
      return {
        orgId: holder.orgId,
        userId: holder.userId,
        role: member.role,
        source: "api",
        ...(holder.clientName !== undefined ? { clientName: holder.clientName } : {}),
      };
    },
  };
}
