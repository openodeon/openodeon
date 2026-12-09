import { createKeyring, mediaUrlKeys, mediaUrls } from "@openodeon/core";
import type { Db } from "@openodeon/db";
import { describe, expect, it } from "vitest";
import { createDelivery, limiter, type MediaFile } from "../../src/media/delivery.ts";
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

  it("answers a variant the store refuses, and renders it again next time", async () => {
    const c = counting();
    const { delivery, m } = await setup(c.engine, 2, { failPut: true });
    expect(await delivery.variant(m, "w64.png")).toMatchObject({ ok: true });
    expect(await delivery.variant(m, "w64.png")).toMatchObject({ ok: true });
    expect(c.calls).toHaveLength(2);
  });

  it("shares a render between concurrent requests and limits renders at once", async () => {
    const c = counting(sharpEngine(), 50);
    const { delivery, m } = await setup(c.engine, 2);
    const same = await Promise.all(
      Array.from({ length: 5 }, () => delivery.variant(m, "w256.png")),
    );
    expect(same.every((r) => r.ok)).toBe(true);
    expect(c.calls).toHaveLength(1);
    const specs = ["w64", "w96", "w128", "w144", "w160", "w192"].map((s) => `${s}.png`);
    await Promise.all(specs.map((s) => delivery.variant(m, s)));
    expect(c.calls).toHaveLength(7);
    expect(c.peak()).toBe(2);
  });

  it("asks the engine for the exact size, never larger than the original", async () => {
    const c = counting();
    const { delivery, m } = await setup(c.engine);
    await delivery.variant(m, "w1024.png");
    expect(c.calls[0]).toMatchObject({ width: 800, height: 600, fit: "contain", format: "png" });
    await delivery.variant(m, "w1024-h512-cover-q95.jpeg");
    expect(c.calls[1]).toMatchObject({
      width: 800,
      height: 400,
      fit: "cover",
      quality: 95,
      format: "jpeg",
    });
  });

  it("makes the format the variant names", async () => {
    const { delivery, m } = await setup(sharpEngine());
    const made = await Promise.all(
      ["avif", "webp", "jpeg", "png"].map((f) => delivery.variant(m, `w64.${f}`)),
    );
    expect(made.map((r) => r.ok && r.contentType)).toEqual([
      "image/avif",
      "image/webp",
      "image/jpeg",
      "image/png",
    ]);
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

  it("reports a failed render", async () => {
    const broken: VariantEngine = {
      render: () => Promise.reject(new Error("boom")),
    };
    const { delivery, m, objects } = await setup(broken);
    expect(await delivery.variant(m, "w64.png")).toEqual({
      ok: false,
      code: "variant_failed",
    });
    // A failed render is not remembered: the next request tries again.
    expect(await delivery.variant(m, "w64.png")).toMatchObject({ ok: false });
    expect([...objects.keys()]).toEqual([ORIGINAL]);
  });

  it("measures an image whose size was not stored", async () => {
    const c = counting();
    const { delivery, m, reads } = await setup(c.engine);
    const r = await delivery.variant({ ...m, width: null, height: null }, "w320.png");
    expect(r.ok).toBe(true);
    expect(c.calls[0]).toMatchObject({ width: 320, height: 240 });
    // Read once, for measuring and rendering.
    expect(reads()).toBe(1);
    // Measured once per file: a second variant only reads it to render.
    const again = await delivery.variant({ ...m, width: null, height: null }, "w64.png");
    expect(again.ok).toBe(true);
    expect(reads()).toBe(2);
    expect(c.calls[1]).toMatchObject({ width: 64, height: 48 });
  });

  it("reads originals to measure them under the render limit", async () => {
    const bytes = await img.png(400, 300);
    let reading = 0;
    let peak = 0;
    const storage = {
      put: async () => {},
      async get(key: string) {
        if (key !== ORIGINAL) return null;
        reading++;
        peak = Math.max(peak, reading);
        await new Promise((r) => setTimeout(r, 20));
        reading--;
        return { body: new Blob([bytes]).stream(), size: bytes.byteLength };
      },
    } as unknown as Storage;
    const delivery = deliveryOf(storage, sharpEngine(), 1);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => delivery.variant(item(bytes.byteLength, false), "w64.png")),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(peak).toBe(1);
  });
});

describe("the render limit", () => {
  it("runs tasks in order under its limit", async () => {
    const run = limiter(1);
    const order: number[] = [];
    await Promise.all(
      [3, 1, 2].map((n) =>
        run(async () => {
          await new Promise((r) => setTimeout(r, n * 5));
          order.push(n);
        }),
      ),
    );
    expect(order).toEqual([3, 1, 2]);
  });
});
