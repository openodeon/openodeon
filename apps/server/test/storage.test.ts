import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Config } from "../src/config.ts";
import { createStorage } from "../src/storage/index.ts";
import { localFiles } from "./helpers.ts";
import { startMinio, type Minio } from "./minio.ts";

let minio: Minio;
beforeAll(async () => {
  minio = await startMinio();
});
afterAll(() => minio?.stop());

describe.each<[string, () => Config["files"]]>([
  ["local", localFiles],
  ["s3", () => minio.files()],
])("%s storage driver", (_driver, files) => {
  it("puts, gets and deletes", async () => {
    const storage = createStorage(files());
    const key = `org_x/${crypto.randomUUID()}`;
    const data = new TextEncoder().encode("hello");
    expect(await storage.get(key)).toBeNull();
    await storage.put(key, data, "text/plain");
    const obj = await storage.get(key);
    expect(obj?.size).toBe(5);
    expect(new Uint8Array(await new Response(obj!.body).arrayBuffer())).toEqual(data);
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
  });

  it("stores a file streamed, and answers its size and byte ranges", async () => {
    const storage = createStorage(files());
    const key = `map-tiles/org_x/${crypto.randomUUID()}.pmtiles`;
    const bytes = new Uint8Array(300_000).map((_, i) => (i * 7) % 251);
    const path = join(mkdtempSync(join(tmpdir(), "odeon-put-")), "f");
    writeFileSync(path, bytes);
    const sha = createHash("sha256").update(bytes).digest("hex");
    expect(await storage.head(key)).toBeNull();
    await storage.putFile(key, path, "application/vnd.pmtiles", sha);
    expect(await storage.head(key)).toEqual({ size: bytes.length });
    const part = await storage.get(key, { start: 1000, end: 1999 });
    expect(part?.size).toBe(1000);
    expect(new Uint8Array(await new Response(part!.body).arrayBuffer())).toEqual(
      bytes.slice(1000, 2000),
    );
    await storage.delete(key);
    expect(await storage.head(key)).toBeNull();
  });
});

it("the disk driver refuses keys outside its root", async () => {
  const storage = createStorage(localFiles());
  await expect(storage.put("../escape", new Uint8Array(1), "text/plain")).rejects.toThrow();
});
