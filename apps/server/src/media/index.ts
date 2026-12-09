/**
 * The media library on the server: uploads and URL imports (sniffed, measured, fetched
 * safely), the public original and variant URLs, and the engine that renders variants, which are
 * kept in the file store.
 */
import {
  createMediaService,
  mediaUrlKeys,
  mediaUrls,
  type Keyring,
  type MediaService,
  type MediaUrls,
  type Services,
} from "@openodeon/core";
import type { Db } from "@openodeon/db";
import type { Logger } from "../log.ts";
import type { Storage } from "../storage/index.ts";
import { createDelivery, type Delivery } from "./delivery.ts";
import { sharpEngine } from "./engines.ts";
import { safeFetch, type FetchPolicy } from "./fetch.ts";
import { inspect } from "./inspect.ts";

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
}): MediaRuntime {
  const { db, services, storage, log, urls, publicUrls, maxBytes, options } = deps;
  const service = createMediaService({
    db,
    services,
    ...(publicUrls ? { mediaUrl: urls.url } : {}),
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
  const delivery = createDelivery({
    db,
    storage,
    urls,
    engine: sharpEngine(),
    concurrency: options.concurrency ?? 2,
    log,
  });
  return { baseUrl: options.baseUrl, urls, publicUrls, service, delivery, maxBytes };
}
