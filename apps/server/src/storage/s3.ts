import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { AwsClient } from "aws4fetch";
import type { Config } from "../config.ts";
import type { Storage } from "./index.ts";

type S3Config = Extract<Config["files"], { driver: "s3" }>;

const unxml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** Any S3-compatible store (MinIO, Garage, R2, AWS), signed with SigV4 through aws4fetch. */
export function s3Storage(c: S3Config): Storage {
  const client = new AwsClient({
    accessKeyId: c.accessKeyId,
    secretAccessKey: c.secretAccessKey,
    region: c.region,
    service: "s3",
  });
  const endpoint = new URL(c.endpoint);
  const urlOf = (key: string) => {
    const path = key.split("/").map(encodeURIComponent).join("/");
    if (c.forcePathStyle) return new URL(`/${c.bucket}/${path}`, endpoint);
    const u = new URL(`/${path}`, endpoint);
    u.hostname = `${c.bucket}.${u.hostname}`;
    return u;
  };
  const fail = async (op: string, res: Response): Promise<never> => {
    throw new Error(`s3 ${op} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  };
  return {
    async put(key, body, contentType, cacheControl) {
      const res = await client.fetch(urlOf(key), {
        method: "PUT",
        body,
        headers: {
          "content-type": contentType,
          "content-length": String(body.byteLength),
          ...(cacheControl ? { "cache-control": cacheControl } : {}),
        },
      });
      if (!res.ok) await fail("put", res);
    },
    async putFile(key, path, contentType, sha256) {
      const { size } = await stat(path);
      // Streamed; the payload's hash is known, so the request is signed with it as for a buffer.
      const res = await client.fetch(urlOf(key), {
        method: "PUT",
        body: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>,
        headers: {
          "content-type": contentType,
          "content-length": String(size),
          "x-amz-content-sha256": sha256,
        },
        duplex: "half",
      } as RequestInit);
      if (!res.ok) await fail("put", res);
    },
    async head(key) {
      const res = await client.fetch(urlOf(key), { method: "HEAD" });
      if (res.status === 404) return null;
      if (!res.ok) return fail("head", res);
      return { size: Number(res.headers.get("content-length") ?? 0) };
    },
    async get(key, range) {
      const res = await client.fetch(
        urlOf(key),
        range ? { headers: { range: `bytes=${range.start}-${range.end}` } } : {},
      );
      if (res.status === 404) return null;
      if (!res.ok || !res.body) return fail("get", res);
      return { body: res.body, size: Number(res.headers.get("content-length") ?? 0) };
    },
    async delete(key) {
      const res = await client.fetch(urlOf(key), { method: "DELETE" });
      if (!res.ok && res.status !== 404) await fail("delete", res);
    },
    async list(prefix) {
      if (!prefix.endsWith("/")) throw new Error("list: the prefix must end with /");
      const out: { key: string; size: number }[] = [];
      let token: string | null = null;
      do {
        const u = c.forcePathStyle ? new URL(`/${c.bucket}/`, endpoint) : new URL("/", endpoint);
        if (!c.forcePathStyle) u.hostname = `${c.bucket}.${u.hostname}`;
        u.searchParams.set("list-type", "2");
        u.searchParams.set("prefix", prefix);
        if (token) u.searchParams.set("continuation-token", token);
        const res = await client.fetch(u);
        if (!res.ok) await fail("list", res);
        const xml = await res.text();
        for (const item of xml.match(/<Contents>[\s\S]*?<\/Contents>/g) ?? []) {
          const key = unxml(/<Key>([\s\S]*?)<\/Key>/.exec(item)?.[1] ?? "");
          const size = Number(/<Size>(\d+)<\/Size>/.exec(item)?.[1] ?? 0);
          if (key) out.push({ key, size });
        }
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
          ? unxml(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1] ?? "")
          : null;
      } while (token);
      return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    },
  };
}
