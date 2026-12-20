import { createKeyring, mediaUrlKeys, mediaUrls } from "@openodeon/core";
import type { Db } from "@openodeon/db";
import { describe, expect, it } from "vitest";
import { createDelivery, type MediaFile } from "../../src/media/delivery.ts";
import { sharpEngine, type RenderRequest, type VariantEngine } from "../../src/media/engines.ts";
import { createLogger } from "../../src/log.ts";
import type { Storage } from "../../src/storage/index.ts";
import * as img from "./images.ts";

function counting(inner: VariantEngine = sharpEngine(), delay = 0) {
  const calls: RenderRequest[] = [];
  let running = 0;
  let peak = 0;
  const engine: VariantEngine = {
    async render(r) {
      calls.push(r);
      running++;
      peak = Math.max(peak, running);
      try {
        if (delay) await new Promise((res) => setTimeout(res, delay));
        return await inner.render(r);
      } finally {
        running--;
      }
    },
  };
  return { engine, calls, peak: () => peak };
}

const ORIGINAL = "org/file";

/** A file store in memory holding the original, which counts how often the original is read. */
function memoryStorage(original: Uint8Array, options: { failPut?: boolean } = {}) {
  const objects = new Map<string, Uint8Array>([[ORIGINAL, original]]);
  let reads = 0;
  const storage: Storage = {
    async put(key, body) {
      if (options.failPut) throw new Error("the store is full");
      objects.set(key, body);
    },
    putFile: async () => {},
    head: async (key) => (objects.has(key) ? { size: objects.get(key)!.byteLength } : null),
    delete: async (key) => void objects.delete(key),
    list: async () => [],
    async get(key) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      if (key === ORIGINAL) reads++;
      return {
        body: new Blob([bytes as Uint8Array<ArrayBuffer>]).stream(),
        size: bytes.byteLength,
      };
    },
  };
  return { storage, objects, reads: () => reads };
}

const deliveryOf = (storage: Storage, engine: VariantEngine, concurrency = 2) =>
  createDelivery({
    db: null as unknown as Db,
    storage,
    urls: mediaUrls("http://localhost", mediaUrlKeys(createKeyring("k".repeat(40)))),
    engine,
    concurrency,
    log: createLogger(() => {}),
  });

const item = (size: number, measured = true): MediaFile => ({
  orgId: "org",
  id: crypto.randomUUID(),
  signature: "s1gn4tur3",
  fileId: crypto.randomUUID(),
  key: ORIGINAL,
  contentType: "image/png",
  size,
  sha256: "x",
  width: measured ? 800 : null,
  height: measured ? 600 : null,
});

async function setup(engine: VariantEngine, concurrency = 2, options: { failPut?: boolean } = {}) {
  const bytes = await img.png(800, 600);
  const store = memoryStorage(bytes, options);
  return {
    delivery: deliveryOf(store.storage, engine, concurrency),
    m: item(bytes.byteLength),
    ...store,
  };
}

describe("variant delivery", () => {
  it("renders once, stores the variant under its URL's path, then reads it from the store", async () => {
    const c = counting();
    const { delivery, m, storage, objects, reads } = await setup(c.engine);
    const a = await delivery.variant(m, "w320.webp");
    const key = `media-variants/v1/media-files/org/${m.id}/s1gn4tur3/w320.webp`;
    expect([...objects.keys()]).toEqual([ORIGINAL, key]);
    const b = await delivery.variant(m, "w320.webp");
    expect(a.ok && b.ok).toBe(true);
    expect(c.calls).toHaveLength(1);
    expect(reads()).toBe(1);
    if (a.ok && b.ok) {
      expect(b.bytes).toEqual(a.bytes);
      expect(b.etag).toBe(a.etag);
      expect(objects.get(key)).toEqual(a.bytes);
      expect(await img.info(a.bytes)).toMatchObject({ format: "webp", width: 320, height: 240 });
    }
    // Another process on the same store renders nothing.
    const other = counting();
    const again = await deliveryOf(storage, other.engine).variant(m, "w320.webp");
    expect(again.ok && a.ok && again.bytes).toEqual(a.ok && a.bytes);
    expect(other.calls).toHaveLength(0);
  });

  it("refuses what is not a variant, and files without variants", async () => {
    const { delivery, m } = await setup(sharpEngine());
    for (const spec of ["w640-h361.webp", "w64", "w64.gif"]) {
      expect(await delivery.variant(m, spec)).toEqual({ ok: false, code: "invalid_variant" });
    }
    expect(await delivery.variant({ ...m, contentType: "application/pdf" }, "w64.png")).toEqual({
      ok: false,
      code: "no_variants",
    });
  });
});
