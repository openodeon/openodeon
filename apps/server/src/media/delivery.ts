/**
 * Serving media to the public: the original file and its variants, at the signed URLs of
 * `mediaUrls`. A request names the organization, the media item and the signature; the item is read
 * inside that organization (row-level security), and the signature must match its current file.
 * A wrong signature, another organization, a deleted item or an unknown one all answer the same
 * `not_found`.
 *
 * A variant is rendered once: the engine makes it under a concurrency limit (two requests for the
 * same variant wait for one render), and it is kept in the file store under a key made from its
 * URL (`variantStorageKey`). Every later request reads it from there, in this process or any other
 * that shares the store, and so does a CDN whose origin is the store itself.
 */
import { createHash } from "node:crypto";
import {
  hasVariants,
  parseVariant,
  suspendedError,
  VARIANT_CONTENT_TYPES,
  variantSize,
  variantStorageKey,
  type MediaUrls,
} from "@openodeon/core";
import { withOrg, type Db } from "@openodeon/db";
import { sql } from "drizzle-orm";
import type { Logger } from "../log.ts";
import type { ByteRange, Storage } from "../storage/index.ts";
import type { VariantEngine } from "./engines.ts";
import { imageSize } from "./inspect.ts";

/** What a variant is served with, by the server and by a file store read directly. */
export const VARIANT_CACHE_CONTROL = "public, max-age=31536000, immutable";

const ORG_ID = /^[A-Za-z0-9_-]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Measured sizes kept at most; the map starts over past it. */
const MEASURED_MAX = 10_000;

export interface MediaFile {
  orgId: string;
  id: string;
  /** The signature of the URL that named the item, verified. */
  signature: string;
  fileId: string;
  key: string;
  contentType: string;
  size: number;
  sha256: string;
  width: number | null;
  height: number | null;
}

export type VariantResult =
  | { ok: true; bytes: Uint8Array; contentType: string; etag: string }
  | { ok: false; code: "not_found" | "invalid_variant" | "no_variants" | "variant_failed" };

/** Runs at most `n` tasks at once, in arrival order. */
export function limiter(n: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (running >= n) await new Promise<void>((r) => waiting.push(r));
    running++;
    try {
      return await fn();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

export interface DeliveryDeps {
  db: Db;
  storage: Storage;
  urls: MediaUrls;
  engine: VariantEngine;
  concurrency: number;
  log: Logger;
}

export function createDelivery(deps: DeliveryDeps) {
  const { db, storage, urls, engine, log } = deps;
  const run = limiter(deps.concurrency);
  const inflight = new Map<string, Promise<Uint8Array>>();
  /** Sizes measured here of files whose media item has none, by file id. */
  const measured = new Map<string, Promise<{ width: number; height: number }>>();

  /**
   * The size of an image whose media item has none (one created through the metadata API):
   * measured once per file, under the render limit, since it reads the whole original.
   */
  function sizeOf(m: MediaFile, load: () => Promise<Uint8Array>) {
    let p = measured.get(m.fileId);
    if (!p) {
      if (measured.size >= MEASURED_MAX) measured.clear();
      p = run(async () => imageSize(await load()));
      measured.set(m.fileId, p);
      p.catch(() => measured.delete(m.fileId));
    }
    return p;
  }

  /** The live media item a URL names, when its signature matches. */
  async function find(orgId: string, id: string, signature: string): Promise<MediaFile | null> {
    if (!ORG_ID.test(orgId) || !UUID.test(id) || signature.length > 64) return null;
    // With the organization's suspension, in the same query.
    const [row] = (
      await withOrg(db, orgId, (tx) =>
        tx.execute(sql`
          SELECT o.suspended_at IS NOT NULL AS suspended, x.*
          FROM organizations o LEFT JOIN (
            SELECT m.file_id, f.key, f.content_type, f.size::float8 AS size, f.sha256,
              m.width, m.height
            FROM media m JOIN files f ON f.id = m.file_id
            WHERE m.id = ${id} AND m.deleted_at IS NULL) x ON true
          WHERE o.id = ${orgId}`),
      )
    ).rows as {
      suspended: boolean;
      file_id: string | null;
      key: string;
      content_type: string;
      size: number;
      sha256: string;
      width: number | null;
      height: number | null;
    }[];
    // A suspended organization's files answer 503.
    if (row?.suspended) throw suspendedError();
    if (!row?.file_id || !urls.verify({ orgId, id, fileId: row.file_id }, signature)) return null;
    return {
      orgId,
      id,
      signature,
      fileId: row.file_id,
      key: row.key,
      contentType: row.content_type,
      size: Number(row.size),
      sha256: row.sha256,
      width: row.width,
      height: row.height,
    };
  }

  async function load(m: MediaFile): Promise<Uint8Array> {
    const obj = await storage.get(m.key);
    if (!obj) throw new Error("media file missing from storage");
    return new Uint8Array(await new Response(obj.body).arrayBuffer());
  }

  return {
    find,

    /** The original's bytes as a stream, whole or a part, or null when storage lost them. */
    async original(m: MediaFile, range?: ByteRange) {
      return storage.get(m.key, range);
    },

    /** The variant `spec` names, read from the file store, or rendered and stored there. */
    async variant(m: MediaFile, spec: string): Promise<VariantResult> {
      const v = parseVariant(spec);
      if (!v) return { ok: false, code: "invalid_variant" };
      if (!hasVariants(m.contentType)) return { ok: false, code: "no_variants" };
      const contentType = VARIANT_CONTENT_TYPES[v.format];
      const key = variantStorageKey(m, m.signature, spec);
      try {
        // A render in flight first: requests for a variant being made do not ask the store.
        let p = inflight.get(key);
        const stored = p ? null : await storage.get(key);
        let bytes: Uint8Array | null = stored
          ? new Uint8Array(await new Response(stored.body).arrayBuffer())
          : null;
        if (!bytes) {
          p ??= inflight.get(key);
          if (!p) {
            p = (async () => {
              let source: Uint8Array | null = null;
              const loadOnce = async () => (source ??= await load(m));
              const dims =
                m.width && m.height
                  ? { width: m.width, height: m.height }
                  : await sizeOf(m, loadOnce);
              const out = variantSize(dims.width, dims.height, v);
              const made = await run(() =>
                engine.render({
                  contentType: m.contentType,
                  load: loadOnce,
                  width: out.width,
                  height: out.height,
                  fit: v.fit,
                  quality: v.quality,
                  format: v.format,
                }),
              );
              // A variant that could not be stored is still answered, and rendered again next time.
              await storage
                .put(key, made, contentType, VARIANT_CACHE_CONTROL)
                .catch((err: unknown) =>
                  log.error("media.variant_not_stored", { error: String(err) }),
                );
              return made;
            })().finally(() => inflight.delete(key));
            inflight.set(key, p);
          }
          bytes = await p;
        }
        return {
          ok: true,
          bytes,
          contentType,
          etag: `"${createHash("sha256").update(key).digest("hex").slice(0, 32)}"`,
        };
      } catch (err) {
        log.error("media.variant_failed", {
          media: m.id,
          variant: spec,
          error: String(err),
        });
        return { ok: false, code: "variant_failed" };
      }
    },
  };
}

export type Delivery = ReturnType<typeof createDelivery>;
