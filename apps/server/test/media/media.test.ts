/**
 * The media library through /v1: uploads and URL imports, sniffing and limits, the
 * public original and variant URLs (sharp), signatures, unused media across every kind of
 * reference, roles and tenant isolation.
 */
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import pg from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FetchPolicy } from "../../src/media/fetch.ts";
import { BASE_URL, localFiles, s3Files, testServer } from "../helpers.ts";
import { mediaThumbhashesTask } from "../../src/jobs/tasks/media.ts";
import { rgbaToThumbHash, thumbhashOf } from "../../src/media/thumbhash.ts";
import { UPLOAD_LINK_SECONDS, uploadLinkToken } from "@openodeon/core";
import { createDb } from "@openodeon/db";
import { APP_VARIANT_WIDTHS, SITE_VARIANT_WIDTHS, THUMBHASH } from "@openodeon/schema";
import * as img from "./images.ts";

type Server_ = Awaited<ReturnType<typeof testServer>>;
type Media = {
  id: string;
  fileId: string;
  contentType: string;
  size: number;
  width?: number;
  height?: number;
  thumbhash?: string;
  alt?: Record<string, string>;
  credit?: Record<string, string>;
  url: string;
  updatedAt: string;
};

type Usage = {
  resource: string;
  entityType: string;
  id: string;
  label: string | null;
  kind: string;
  field: string;
  path: string | null;
  locales: string[];
  draft: boolean;
};

const MAX = 2 * 1024 * 1024;
const files = localFiles(MAX) as { driver: "local"; dir: string; maxBytes: number };
let s: Server_;
let owner: string;
let orgId: string;
let other: string;
let otherOrgId: string;
let editor: string;
let translator: string;
let viewer: string;
let eventId: string;
let editionId: string;

// A web server the import tests fetch from, reached as images.test.
let web: Server;
let webPort: number;
let webHits = 0;
const webFiles = new Map<string, { type: string; body: Uint8Array }>();

const fetchPolicy: Partial<FetchPolicy> = {
  resolve: async (host) => (host === "images.test" ? ["127.0.0.1"] : ["10.0.0.1"]),
  addressAllowed: (ip) => ip === "127.0.0.1",
  portAllowed: () => true,
};

beforeAll(async () => {
  web = createServer((req, res) => {
    webHits++;
    const url = new URL(req.url!, "http://x");
    if (url.pathname === "/private") {
      res.writeHead(302, { location: `http://169.254.169.254/latest/meta-data/` }).end();
      return;
    }
    const f = webFiles.get(url.pathname);
    if (!f) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": f.type }).end(f.body);
  });
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  webPort = (web.address() as AddressInfo).port;
  webFiles.set("/photo.jpg", { type: "image/jpeg", body: await img.jpeg(1200, 800) });
  webFiles.set("/page.html", { type: "image/png", body: new TextEncoder().encode("<html>") });
  webFiles.set("/huge.png", { type: "image/png", body: new Uint8Array(MAX + 10) });

  s = await testServer(files, {
    media: {
      baseUrl: BASE_URL,
      fetch: fetchPolicy,
    },
  });
  owner = await s.signIn("owner@media.test");
  orgId = await s.createOrg(owner, "media-a");
  other = await s.signIn("other@media.test");
  otherOrgId = await s.createOrg(other, "media-b");
  editor = await s.memberWithRole("editor@media.test", orgId, "editor");
  translator = await s.memberWithRole("translator@media.test", orgId, "translator");
  viewer = await s.memberWithRole("viewer@media.test", orgId, "viewer");
  eventId = (
    await created("/v1/events", {
      name: { en: "Fest" },
      slug: "media-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    })
  ).id;
  editionId = (
    await created(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: "2027" },
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
    })
  ).id;
});
afterAll(async () => {
  web?.close();
  await s?.close();
});

const json = async <T = any>(res: Response): Promise<T> => (await res.json()) as T;

async function post(path: string, body: unknown, cookie = owner) {
  return s.request(path, { method: "POST", cookie, json: body });
}
async function created<T = { id: string }>(path: string, body: unknown, cookie = owner) {
  const res = await post(path, body, cookie);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<T & { id: string }>(res);
}

function upload(
  bytes: Uint8Array,
  opts: { cookie?: string; type?: string; alt?: string; credit?: string } = {},
) {
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: opts.type ?? "application/octet-stream" }), "f.bin");
  if (opts.alt !== undefined) form.set("alt", opts.alt);
  if (opts.credit !== undefined) form.set("credit", opts.credit);
  return s.request("/v1/media/upload", {
    method: "POST",
    cookie: opts.cookie ?? owner,
    body: form,
  });
}
async function uploaded(bytes: Uint8Array, opts: Parameters<typeof upload>[1] = {}) {
  const res = await upload(bytes, opts);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<Media>(res);
}

/** A public GET of a media URL (no cookie). */
const pub = (url: string, headers: Record<string, string> = {}) =>
  s.request(url.slice(BASE_URL.length), { headers });

async function ownerQuery<T>(text: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: s.ownerUrl });
  await c.connect();
  try {
    return (await c.query(text, values)).rows as T[];
  } finally {
    await c.end();
  }
}

describe("upload", () => {
  it("stores the file and creates the media item through the write path", async () => {
    const bytes = await img.png(800, 600);
    const m = await uploaded(bytes, {
      type: "text/html",
      alt: JSON.stringify({ en: "A red and blue card", fr: "Une carte" }),
      credit: JSON.stringify({ en: "Photo: Ada" }),
    });
    // The type comes from the bytes, not from the part's header.
    expect(m).toMatchObject({
      contentType: "image/png",
      size: bytes.byteLength,
      width: 800,
      height: 600,
      alt: { en: "A red and blue card", fr: "Une carte" },
      credit: { en: "Photo: Ada" },
    });
    expect(m.url).toMatch(new RegExp(`^${BASE_URL}/v1/media-files/${orgId}/${m.id}/[\\w-]{26}$`));
    const state = await ownerQuery<{ field: string; locale: string; event_id: string | null }>(
      "SELECT field, locale, event_id FROM translation_state WHERE entity_id = $1 ORDER BY field, locale",
      [m.id],
    );
    expect(state).toEqual([
      { field: "alt", locale: "en", event_id: null },
      { field: "alt", locale: "fr", event_id: null },
      { field: "credit", locale: "en", event_id: null },
    ]);
    const audit = await ownerQuery<{ action: string; source: string }>(
      "SELECT action, source FROM audit_log WHERE entity_id = $1",
      [m.id],
    );
    expect(audit).toEqual([{ action: "media.create", source: "api" }]);
    const got = await s.request(`/v1/media/${m.id}`, { cookie: owner });
    expect(await json(got)).toMatchObject({ id: m.id, url: m.url });
  });

  it("accepts a library type, measuring an image after EXIF orientation", async () => {
    const m = await uploaded(await img.rotatedJpeg());
    expect({ type: m.contentType, width: m.width, height: m.height }).toEqual({
      type: "image/jpeg",
      width: 200,
      height: 400,
    });
  });

  it("refuses other files, broken images, bad fields and files over the limit", async () => {
    const html = await upload(new TextEncoder().encode("<!doctype html><script>x</script>"), {
      type: "image/png",
    });
    expect([html.status, await json(html)]).toEqual([422, { error: { code: "unsupported_type" } }]);
    const broken = await upload(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]));
    expect(await json(broken)).toEqual({ error: { code: "unreadable_image" } });
    const empty = await upload(new Uint8Array());
    expect(await json(empty)).toEqual({ error: { code: "empty_file" } });
    const alt = await upload(await img.png(10, 10), { alt: "not json" });
    expect(await json(alt)).toEqual({ error: { code: "invalid_body", field: "alt" } });
    const altShape = await upload(await img.png(10, 10), { alt: '{"en": 3}' });
    expect(await json(altShape)).toEqual({ error: { code: "invalid_body", field: "alt" } });
    const noFile = new FormData();
    noFile.set("alt", "{}");
    const missing = await s.request("/v1/media/upload", {
      method: "POST",
      cookie: owner,
      body: noFile,
    });
    expect(await json(missing)).toEqual({ error: { code: "invalid_form", field: "file" } });
    const big = await upload(new Uint8Array(MAX + 1));
    expect([big.status, await json(big)]).toEqual([
      413,
      { error: { code: "payload_too_large", max: MAX } },
    ]);
    const huge = await upload(new Uint8Array(MAX + 2 * 1024 * 1024));
    expect(huge.status).toBe(413);
  });

  it("stores the same bytes once per organization", async () => {
    const bytes = await img.png(123, 45);
    const a = await uploaded(bytes);
    const b = await uploaded(bytes, { alt: JSON.stringify({ en: "Second use" }) });
    expect(b.id).not.toBe(a.id);
    expect(b.fileId).toBe(a.fileId);
    const c = await uploaded(bytes, { cookie: other });
    expect(c.fileId).not.toBe(a.fileId);
    const [count] = await ownerQuery<{ n: number }>(
      "SELECT count(*)::int AS n FROM files WHERE id = ANY($1)",
      [[a.fileId, c.fileId]],
    );
    expect(count!.n).toBe(2);
  });

  it("keeps the file fields fixed: alt text and credit change, the file does not", async () => {
    const m = await uploaded(await img.png(50, 50));
    const ok = await s.request(`/v1/media/${m.id}`, {
      method: "PATCH",
      cookie: owner,
      json: { alt: { en: "Changed" }, credit: null },
    });
    expect(await json(ok)).toMatchObject({ alt: { en: "Changed" } });
    // The update schema has no file fields: they are ignored over HTTP, refused by the service.
    for (const changes of [
      { fileId: crypto.randomUUID() },
      { contentType: "image/gif" },
      { width: 10 },
    ]) {
      const res = await s.request(`/v1/media/${m.id}`, {
        method: "PATCH",
        cookie: owner,
        json: changes,
      });
      expect(await json(res)).toMatchObject({
        fileId: m.fileId,
        contentType: "image/png",
        width: 50,
      });
    }
  });

  it("checks media created from metadata against its file", async () => {
    const raw = await s.request("/v1/files", {
      method: "POST",
      cookie: owner,
      headers: { "content-type": "text/html" },
      body: new TextEncoder().encode("<html>"),
    });
    const file = await json<{ id: string; size: number }>(raw);
    const html = await post("/v1/media", {
      fileId: file.id,
      contentType: "image/png",
      size: file.size,
    });
    expect(await json(html)).toEqual({ error: { code: "unsupported_type", field: "fileId" } });
    const m = await uploaded(await img.png(20, 20));
    const lie = await post("/v1/media", { fileId: m.fileId, contentType: "image/png", size: 1 });
    expect(await json(lie)).toEqual({ error: { code: "file_mismatch", field: "size" } });
  });

  it("checks a file for the generic POST /v1/media as an upload is checked", async () => {
    const store = (body: Uint8Array, type: string) =>
      s.request("/v1/files", {
        method: "POST",
        cookie: owner,
        headers: { "content-type": type },
        body,
      });
    const describe_ = async (body: Uint8Array, type: string) => {
      const res = await store(body, type);
      if (res.status !== 201) return [res.status, await json(res)];
      const file = await json<{ id: string; size: number; contentType: string }>(res);
      const m = await post("/v1/media", { fileId: file.id, contentType: type, size: file.size });
      return [m.status, await json(m)];
    };
    const bomb = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><!ENTITY a "aaaa"><text>&a;</text></svg>',
    );
    const subset = new TextEncoder().encode(
      '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>',
    );
    const cases: [Uint8Array, string][] = [
      // Bytes of another type, labelled as an image or an SVG.
      [new TextEncoder().encode("<!doctype html><script>x</script>"), "image/png"],
      [new TextEncoder().encode("alert(document.cookie)"), "image/svg+xml"],
      [bomb, "image/svg+xml"],
      [subset, "image/svg+xml"],
      // A PNG signature on bytes that do not decode.
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), "image/png"],
      // 20000 x 20000.
      [img.svg(20000, 20000), "image/svg+xml"],
    ];
    for (const [bytes, type] of cases) {
      const viaUpload = await upload(bytes, { type });
      const expected = [422, await json(viaUpload)];
      expect(expected[1], type).toHaveProperty("error.code");
      const got = await describe_(bytes, type);
      // The same refusal: from the file route, or from the media item for a file it stored as
      // something that is not a library type.
      expect([got[0], (got[1] as { error: { code: string } }).error.code], type).toEqual([
        expected[0],
        (expected[1] as { error: { code: string } }).error.code,
      ]);
    }
  });
});

describe("thumbhash", () => {
  it("makes the format's own bytes: proportions, colours and transparency", () => {
    const pixels = (w: number, h: number, alpha: (x: number) => number) => {
      const px = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          px[i] = (x * 255) / w;
          px[i + 1] = (y * 255) / h;
          px[i + 2] = (x * y) % 255;
          px[i + 3] = alpha(x);
        }
      }
      return Buffer.from(rgbaToThumbHash(w, h, px)).toString("base64");
    };
    // What the reference encoder (the `thumbhash` package, 0.1.1) makes of the same pixels.
    expect(pixels(100, 60, () => 255)).toBe("HggKLJpwdndwd3d3d3aQgAn4hw==");
    expect(pixels(40, 100, () => 255)).toBe("XvgJKxpwcHd3dnd3oZAJ94g=");
    expect(pixels(64, 64, (x) => (x < 32 ? 255 : 40))).toBe("mqeFFQ5JQ3VAh3dnd3NQOvV7f3WIeIiIeA==");
    expect(() => rgbaToThumbHash(101, 10, new Uint8Array(101 * 10 * 4))).toThrow();
  });

  it("gives an image its ThumbHash, which no write changes", async () => {
    const m = await uploaded(await img.png(300, 200));
    expect(m.thumbhash).toMatch(THUMBHASH);
    expect(await thumbhashOf(await img.png(300, 200))).toBe(m.thumbhash);
    // The same pixels turned by EXIF are another picture.
    expect((await uploaded(await img.rotatedJpeg())).thumbhash).not.toBe(m.thumbhash);
    expect((await uploaded(img.svg(64, 32))).thumbhash).toMatch(THUMBHASH);
    expect((await uploaded(img.pdf())).thumbhash).toBeUndefined();

    const patched = await s.request(`/v1/media/${m.id}`, {
      method: "PATCH",
      cookie: owner,
      json: { alt: { en: "Card" }, thumbhash: "AAgCBwAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    });
    expect(await json(patched)).toMatchObject({ alt: { en: "Card" }, thumbhash: m.thumbhash });
    // An item made from metadata has its file's, whatever it says.
    // The same bytes again give a file stored without one its own.
    await ownerQuery("UPDATE files SET thumbhash = NULL WHERE id = $1", [m.fileId]);
    const again = await uploaded(await img.png(300, 200));
    expect(again).toMatchObject({ fileId: m.fileId, thumbhash: m.thumbhash });
    const second = await created<Media>("/v1/media", {
      fileId: m.fileId,
      contentType: "image/png",
      size: m.size,
      width: 300,
      height: 200,
      thumbhash: "AAgCBwAAAAAAAAAAAAAAAAAAAAAAAAAA",
    });
    expect(second.thumbhash).toBe(m.thumbhash);
    // A file stored by itself is read the same way.
    const bytes = await img.jpeg(90, 30);
    const raw = await json<{ id: string; size: number }>(
      await s.request("/v1/files", { method: "POST", cookie: owner, body: bytes }),
    );
    const third = await created<Media>("/v1/media", {
      fileId: raw.id,
      contentType: "image/jpeg",
      size: raw.size,
      width: 90,
      height: 30,
    });
    expect(third.thumbhash).toBe(await thumbhashOf(bytes));
  });

  it("gives the files stored without one theirs, and sends their items again", async () => {
    const m = await uploaded(await img.png(120, 90));
    const doc = await uploaded(img.pdf());
    await ownerQuery("UPDATE files SET thumbhash = NULL WHERE id = ANY($1)", [
      [m.fileId, doc.fileId],
    ]);
    await ownerQuery("UPDATE media SET thumbhash = NULL WHERE id = $1", [m.id]);
    const before = await json<Media>(await s.request(`/v1/media/${m.id}`, { cookie: owner }));
    expect(before.thumbhash).toBeUndefined();

    const run = () =>
      mediaThumbhashesTask.run({}, {
        db: createDb(s.pool),
        log: s.log,
        deps: s.container.taskDeps,
        signal: new AbortController().signal,
      } as never);
    await run();
    const after = await json<Media>(await s.request(`/v1/media/${m.id}`, { cookie: owner }));
    expect(after.thumbhash).toBe(m.thumbhash);
    expect(after.updatedAt > before.updatedAt).toBe(true);
    expect(
      await ownerQuery("SELECT thumbhash FROM files WHERE id = ANY($1) ORDER BY thumbhash", [
        [m.fileId, doc.fileId],
      ]),
    ).toEqual([{ thumbhash: m.thumbhash }, { thumbhash: null }]);
    // Nothing is left to do: no item moves.
    await run();
    const again = await json<Media>(await s.request(`/v1/media/${m.id}`, { cookie: owner }));
    expect(again.updatedAt).toBe(after.updatedAt);
  });
});

describe("the variants the apps and the website ask for", () => {
  const stored = (m: Media, width: number) =>
    existsSync(
      join(files.dir, "media-variants", new URL(m.url).pathname.slice(1), `w${width}.webp`),
    );
  const settled = async (check: () => boolean) => {
    const until = Date.now() + 10_000;
    while (!check() && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
  };

  it("are rendered of an item made from a file's metadata too", async () => {
    const raw = await json<{ id: string; size: number }>(
      await s.request("/v1/files", { method: "POST", cookie: owner, body: await img.jpeg(70, 40) }),
    );
    const m = await created<Media>("/v1/media", {
      fileId: raw.id,
      contentType: "image/jpeg",
      size: raw.size,
      width: 70,
      height: 40,
    });
    await settled(() => stored(m, 288));
    expect(APP_VARIANT_WIDTHS.map((w) => stored(m, w))).toEqual([true, false, false, false]);
  });

  it("are rendered when an image is added, up to the first that holds it whole", async () => {
    const m = await uploaded(await img.jpeg(900, 600));
    await settled(() => stored(m, 1280));
    expect(APP_VARIANT_WIDTHS.map((w) => stored(m, w))).toEqual([true, true, true, false]);
    // The website's too: 960 holds the whole image, and 1280 is the apps' alone.
    expect(SITE_VARIANT_WIDTHS.map((w) => stored(m, w))).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
    const wide = await uploaded(await img.jpeg(2000, 20));
    await settled(() => stored(wide, 2560));
    expect(SITE_VARIANT_WIDTHS.map((w) => stored(wide, w))).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(
      existsSync(
        join(files.dir, "media-variants", new URL(wide.url).pathname.slice(1), "w960.avif"),
      ),
    ).toBe(false);
    const small = await uploaded(await img.jpeg(200, 100));
    await settled(() => stored(small, 288));
    expect(APP_VARIANT_WIDTHS.map((w) => stored(small, w))).toEqual([true, false, false, false]);
    // What an app then asks for is read from the store.
    const res = await s.request(new URL(`${m.url}/w640.webp`).pathname);
    expect(res.status).toBe(200);
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).width).toBe(640);
  });

  it("are not made of a file without variants", async () => {
    const doc = await uploaded(img.pdf());
    await new Promise((r) => setTimeout(r, 200));
    expect(stored(doc, 288)).toBe(false);
  });
});

describe("import from a URL", () => {
  it("fetches the file and adds it like an upload", async () => {
    const res = await post("/v1/media/import", {
      url: `http://images.test:${webPort}/photo.jpg`,
      alt: { en: "From the web" },
    });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await json(res)).toMatchObject({
      contentType: "image/jpeg",
      width: 1200,
      height: 800,
      alt: { en: "From the web" },
    });
  });

  it("refuses unsafe URLs and files that are not media", async () => {
    const codes = async (url: string) => {
      const r = await post("/v1/media/import", { url });
      return [r.status, (await json(r)).error];
    };
    expect(await codes(`http://images.test:${webPort}/private`)).toEqual([
      422,
      { code: "url_not_allowed", reason: "address" },
    ]);
    expect(await codes(`http://intranet.test:${webPort}/photo.jpg`)).toEqual([
      422,
      { code: "url_not_allowed", reason: "address" },
    ]);
    expect(await codes(`http://images.test:${webPort}/page.html`)).toEqual([
      422,
      { code: "unsupported_type" },
    ]);
    expect(await codes(`http://images.test:${webPort}/huge.png`)).toEqual([
      422,
      { code: "too_large" },
    ]);
    expect(await codes(`http://images.test:${webPort}/missing`)).toEqual([
      422,
      { code: "fetch_failed", reason: "status", status: 404 },
    ]);
    const ftp = await post("/v1/media/import", { url: "ftp://images.test/a.png" });
    expect(ftp.status).toBe(400);
  });

  it("needs media:write before anything is fetched", async () => {
    const before = webHits;
    for (const cookie of [viewer, translator]) {
      const r = await post(
        "/v1/media/import",
        { url: `http://images.test:${webPort}/photo.jpg` },
        cookie,
      );
      expect(await json(r)).toEqual({ error: { code: "forbidden", permission: "media:write" } });
    }
    expect(webHits).toBe(before);
  });
});

describe("public files and variants", () => {
  let photo: Media;
  let svgItem: Media;
  let pdfItem: Media;
  let photoBytes: Uint8Array;

  beforeAll(async () => {
    photoBytes = await img.png(800, 600);
    photo = await uploaded(photoBytes);
    svgItem = await uploaded(img.svg(200, 100));
    pdfItem = await uploaded(img.pdf());
  });

  it("serves the original without a session, cacheable and never as a page", async () => {
    const res = await pub(photo.url);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(photoBytes);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "content-type": "image/png",
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "cross-origin-resource-policy": "cross-origin",
      "access-control-allow-origin": "*",
    });
    expect(res.headers.get("content-disposition")).toBeNull();
    const etag = res.headers.get("etag")!;
    expect((await pub(photo.url, { "if-none-match": etag })).status).toBe(304);
  });

  it("stores a video as it is and serves the part a player asks for", async () => {
    const bytes = img.mp4(1000);
    const video = await uploaded(bytes);
    expect(video).toMatchObject({ contentType: "video/mp4", size: bytes.length });
    expect(video.width).toBeUndefined();

    const whole = await pub(video.url);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(whole.headers.get("content-disposition")).toBeNull();
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(bytes);

    const part = await pub(video.url, { range: "bytes=100-199" });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 100-199/${bytes.length}`);
    expect(part.headers.get("content-length")).toBe("100");
    expect(part.headers.get("content-type")).toBe("video/mp4");
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.subarray(100, 200));

    // From a byte to the end, and the last bytes: what a player asks first and for the index.
    const rest = await pub(video.url, { range: `bytes=${bytes.length - 10}-` });
    expect(rest.headers.get("content-range")).toBe(
      `bytes ${bytes.length - 10}-${bytes.length - 1}/${bytes.length}`,
    );
    const tail = await pub(video.url, { range: "bytes=-4" });
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(bytes.subarray(bytes.length - 4));
    const past = await pub(video.url, { range: "bytes=0-999999" });
    expect(past.headers.get("content-range")).toBe(`bytes 0-${bytes.length - 1}/${bytes.length}`);

    const beyond = await pub(video.url, { range: `bytes=${bytes.length}-` });
    expect(beyond.status).toBe(416);
    expect(beyond.headers.get("content-range")).toBe(`bytes */${bytes.length}`);
    // Several ranges are answered with the whole file.
    expect((await pub(video.url, { range: "bytes=0-1,5-6" })).status).toBe(200);
    // A video has no variants.
    expect((await pub(`${video.url}/w320.webp`)).status).not.toBe(200);
  });

  it("sends SVG and PDF as attachments", async () => {
    for (const [m, type] of [
      [svgItem, "image/svg+xml"],
      [pdfItem, "application/pdf"],
    ] as const) {
      const res = await pub(m.url);
      expect(res.headers.get("content-type")).toBe(type);
      expect(res.headers.get("content-disposition")).toBe("attachment");
    }
  });

  it("renders variants with sharp", async () => {
    const check = async (spec: string, want: Record<string, unknown>, accept?: string) => {
      const res = await pub(`${photo.url}/${spec}`, accept ? { accept } : {});
      expect(res.headers.get("vary"), spec).toBeNull();
      expect(res.status, `${spec}: ${await res.clone().text()}`).toBe(200);
      expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(await img.info(await res.arrayBuffer()), spec).toMatchObject(want);
      return res;
    };
    await check("w320.png", { format: "png", width: 320, height: 240 });
    await check("w320-h320-cover.webp", { format: "webp", width: 320, height: 320 });
    await check("w640-h360-cover-q50.jpeg", { format: "jpeg", width: 640, height: 360 });
    await check("w256-h256.png", { format: "png", width: 256, height: 192 });
    await check("w3840.png", { format: "png", width: 800, height: 600 });
    const avif = await check("w128.avif", { format: "heif", width: 128 });
    expect(avif.headers.get("content-type")).toBe("image/avif");
    // The URL names the format: what the request accepts changes nothing.
    await check("w128.webp", { format: "webp" }, "image/avif");
    // The second answer is the stored file: the same bytes.
    const [first, second] = await Promise.all(
      [0, 1].map(
        async () => new Uint8Array(await (await pub(`${photo.url}/w128.webp`)).arrayBuffer()),
      ),
    );
    expect(second).toEqual(first);
    // SVG is rasterized.
    const res = await pub(`${svgItem.url}/w96.png`);
    expect(await img.info(await res.arrayBuffer())).toMatchObject({
      format: "png",
      width: 96,
      height: 48,
    });
    const webp = await pub(`${svgItem.url}/w640.webp`);
    expect(webp.headers.get("content-type")).toBe("image/webp");
    expect(await img.info(await webp.arrayBuffer())).toMatchObject({ format: "webp" });
  });

  it("crops cover from the centre and fits contain inside the box", async () => {
    // Left half red, right half blue: a centred square crop keeps both halves.
    const res = await pub(`${photo.url}/w256-h256-cover.png`);
    const { data, info } = await sharp(new Uint8Array(await res.arrayBuffer()))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const at = (x: number) => [...data.subarray(x * info.channels, x * info.channels + 3)];
    expect(at(5)).toEqual([255, 0, 0]);
    expect(at(250)).toEqual([0, 0, 255]);
  });

  it("redirects a width off the ladder to the next ladder width, or the largest", async () => {
    const large = await uploaded(await img.png(4000, 1000));
    const redirect = async (spec: string) => {
      const res = await pub(`${large.url}/${spec}?x=1`);
      expect(res.status, spec).toBe(308);
      expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      return res.headers.get("location");
    };
    expect(await redirect("w300.png")).toBe("w320.png?x=1");
    expect(await redirect("w9999-h360-cover-q50.jpeg")).toBe("w3840-h360-cover-q50.jpeg?x=1");
    const res = await pub(`${large.url}/w320.png`);
    expect(res.status).toBe(200);
    expect((await img.info(await res.arrayBuffer())).width).toBe(320);
    // A spelling outside the grammar is still refused, not redirected.
    expect((await pub(`${large.url}/w0300.png`)).status).toBe(400);
  });

  it("serves the website's social image and icons", async () => {
    const large = await uploaded(await img.png(1600, 1000));
    const sized = async (spec: string) => {
      const res = await pub(`${large.url}/${spec}`);
      expect(res.status, spec).toBe(200);
      const { format, width, height } = await img.info(await res.arrayBuffer());
      return { format, width, height };
    };
    expect(await sized("w1200-h630-cover.jpeg")).toEqual({
      format: "jpeg",
      width: 1200,
      height: 630,
    });
    for (const size of [32, 180, 192, 512]) {
      expect(await sized(`w${size}-h${size}-cover.png`)).toEqual({
        format: "png",
        width: size,
        height: size,
      });
    }
  });

  it("refuses variants outside the grammar and files without variants", async () => {
    for (const spec of [
      "w0.png",
      "w0320.png",
      "w320-h300.png",
      "w320-q80.png",
      "w320.gif",
      "w320-cover.png",
      "big",
      // A variant always names its format.
      "w320",
      "w320-h320-cover",
      // Sizes of the website's variants, in any other variant.
      "w320-h32.png",
      "w640-h630.png",
      "w180-h180-cover.webp",
      "w1200-h630-cover.png",
    ]) {
      const res = await pub(`${photo.url}/${spec}`);
      expect([res.status, await json(res)], spec).toEqual([
        400,
        { error: { code: "invalid_variant" } },
      ]);
    }
    const res = await pub(`${pdfItem.url}/w320.png`);
    expect(await json(res)).toEqual({ error: { code: "no_variants" } });
  });

  it("answers not_found to a wrong signature, organization or item, and after a delete", async () => {
    const parts = new URL(photo.url).pathname.split("/");
    const [, , , org, id, sig] = parts;
    const wrong = [
      `/v1/media-files/${org}/${id}/${sig!.slice(0, -2)}xx`,
      `/v1/media-files/${otherOrgId}/${id}/${sig}`,
      `/v1/media-files/${org}/${svgItem.id}/${sig}`,
      `/v1/media-files/${org}/not-a-uuid/${sig}`,
      `/v1/media-files/${org}/${id}/${sig}x/w320.png`,
    ];
    for (const path of wrong) {
      const res = await s.request(path);
      expect([res.status, await json(res)], path).toEqual([404, { error: { code: "not_found" } }]);
    }
    const m = await uploaded(await img.png(30, 30));
    expect((await pub(m.url)).status).toBe(200);
    await s.request(`/v1/media/${m.id}`, { method: "DELETE", cookie: owner });
    expect((await pub(m.url)).status).toBe(404);
    expect((await pub(`${m.url}/w64.png`)).status).toBe(404);
    await post(`/v1/media/${m.id}/restore`, {});
    expect((await pub(m.url)).status).toBe(200);
  });

  it("removes the file with the last media item made from it, for good", async () => {
    const bytes = await img.png(31, 17);
    const a = await uploaded(bytes);
    const b = await uploaded(bytes);
    expect(b.fileId).toBe(a.fileId);
    const [file] = await ownerQuery<{ key: string }>("SELECT key FROM files WHERE id = $1", [
      a.fileId,
    ]);
    const stored = () => existsSync(join(files.dir, file!.key));
    // A rendered variant is kept in the file store, under the path of its URL.
    const variant = (m: { url: string }) =>
      join(files.dir, "media-variants", new URL(m.url).pathname, "w64.png");
    for (const m of [a, b]) {
      expect((await pub(`${m.url}/w64.png`)).status).toBe(200);
      expect(existsSync(variant(m))).toBe(true);
    }
    const purge = (id: string, cookie = owner) =>
      s.request(`/v1/media/${id}/purge`, { method: "POST", cookie });
    // Deleted first, by someone who may empty the trash.
    expect((await purge(a.id)).status).toBe(409);
    for (const m of [a, b]) {
      await s.request(`/v1/media/${m.id}`, { method: "DELETE", cookie: owner });
    }
    expect((await purge(a.id, translator)).status).toBe(403);
    expect((await purge(a.id, viewer)).status).toBe(403);

    // The other item still shows the file.
    expect((await purge(a.id, editor)).status).toBe(204);
    expect(stored()).toBe(true);
    // Its variants went with it; the other item's stay.
    expect(existsSync(variant(a))).toBe(false);
    expect(existsSync(variant(b))).toBe(true);
    await post(`/v1/media/${b.id}/restore`, {});
    expect((await pub(b.url)).status).toBe(200);
    await s.request(`/v1/media/${b.id}`, { method: "DELETE", cookie: owner });

    expect((await purge(b.id)).status).toBe(204);
    expect(stored()).toBe(false);
    expect(existsSync(variant(b))).toBe(false);
    expect(await ownerQuery("SELECT 1 FROM files WHERE id = $1", [a.fileId])).toEqual([]);
    expect((await pub(b.url)).status).toBe(404);
  });

  it("serves the url in the media feed", async () => {
    const until = Date.now() + 10_000;
    let item: Record<string, unknown> | undefined;
    while (!item && Date.now() < until) {
      const res = await s.request(`/v1/feeds/media?edition=${editionId}&limit=1000`);
      const f = await json<{ upserts: Record<string, unknown>[] }>(res);
      item = f.upserts.find((u) => u.id === photo.id);
      if (!item) await new Promise((r) => setTimeout(r, 50));
    }
    expect(item).toMatchObject({ id: photo.id, url: photo.url, width: 800 });
  });
});

describe("upload links", () => {
  const SECRET = "test-secret-test-secret-test-secret-0123456789";
  type Link = { url: string; expiresAt: string; maxBytes: number };
  const link = async (cookie = owner) => created<Link>("/v1/media/upload-links", {}, cookie);
  /** A PUT of `bytes` to an upload link's address, without a session. */
  const put = (url: string, bytes: Uint8Array) =>
    s.request(url.slice(BASE_URL.length), { method: "PUT", body: bytes });

  it("takes a file without a session, as the member who made the link", async () => {
    const l = await link(editor);
    expect(l.url).toMatch(new RegExp(`^${BASE_URL}/v1/media/upload-links/file\\?token=[\\w.-]+$`));
    expect(l.maxBytes).toBe(MAX);
    const left = (Date.parse(l.expiresAt) - Date.now()) / 1000;
    expect(left).toBeGreaterThan(UPLOAD_LINK_SECONDS - 60);
    expect(left).toBeLessThanOrEqual(UPLOAD_LINK_SECONDS);

    const bytes = await img.png(300, 200);
    const res = await put(l.url, bytes);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const m = await json<Media>(res);
    expect(m).toMatchObject({ contentType: "image/png", size: bytes.byteLength, width: 300 });
    expect(res.headers.get("etag")).toBe(`"${m.updatedAt}"`);
    const read = await s.request(`/v1/media/${m.id}`, { cookie: owner });
    expect((await json<Media>(read)).fileId).toBe(m.fileId);
    // The link takes another file until it expires.
    expect((await put(l.url, await img.png(20, 20))).status).toBe(201);

    const audit = await ownerQuery<{ action: string; email: string; summary: unknown }>(
      `SELECT a.action, u.email, a.summary FROM audit_log a JOIN users u ON u.id = a.actor_user_id
       WHERE a.entity_id = $1 OR (a.action = 'media.upload_link' AND a.summary->>'expiresAt' = $2)
       ORDER BY a.created_at`,
      [m.id, l.expiresAt],
    );
    expect(audit).toEqual([
      {
        action: "media.upload_link",
        email: "editor@media.test",
        summary: { expiresAt: l.expiresAt },
      },
      expect.objectContaining({ action: "media.create", email: "editor@media.test" }),
    ]);
    expect(JSON.stringify(audit)).not.toContain(l.url.split(".").at(-1));
  });

  it("checks the file as an upload is checked", async () => {
    const { url } = await link();
    const text = await put(url, new TextEncoder().encode("not a picture"));
    expect(text.status).toBe(422);
    expect((await json(text)).error.code).toBe("unsupported_type");
    const empty = await put(url, new Uint8Array(0));
    expect(await json(empty)).toEqual({ error: { code: "empty_body" } });
    const large = await put(url, new Uint8Array(MAX + 1));
    expect(large.status).toBe(413);
    expect(await json(large)).toEqual({ error: { code: "payload_too_large", max: MAX } });
  });

  it("refuses a token it did not sign, an expired one and a missing one", async () => {
    const { url } = await link();
    const bytes = await img.png(10, 10);
    const [base, token] = url.split("?token=") as [string, string];
    const [who, expiry, signature] = token.split(".") as [string, string, string];
    const forged = Buffer.from(JSON.stringify({ o: otherOrgId, u: "someone" })).toString(
      "base64url",
    );
    for (const t of [
      `${forged}.${expiry}.${signature}`,
      `${who}.${Number(expiry) + 60}.${signature}`,
      `${who}.${expiry}.${signature.slice(0, -2)}AA`,
      `${who}.${expiry}`,
      "x",
    ]) {
      const res = await put(`${base}?token=${t}`, bytes);
      expect(res.status, t).toBe(401);
      expect(await json(res)).toEqual({ error: { code: "upload_link_invalid" } });
    }
    const users = await ownerQuery<{ id: string }>("SELECT id FROM users WHERE email = $1", [
      "owner@media.test",
    ]);
    const past = Math.floor(Date.now() / 1000) - 1;
    const old = uploadLinkToken(SECRET, { orgId, userId: users[0]!.id }, past);
    const expired = await put(`${base}?token=${old}`, bytes);
    expect(expired.status).toBe(410);
    expect(await json(expired)).toEqual({ error: { code: "upload_link_expired" } });
    expect((await put(base, bytes)).status).toBe(400);
  });

  it("needs media:write to make, and still when the file comes", async () => {
    for (const cookie of [viewer, translator]) {
      const res = await post("/v1/media/upload-links", {}, cookie);
      expect(await json(res)).toEqual({ error: { code: "forbidden", permission: "media:write" } });
    }
    expect((await s.request("/v1/media/upload-links", { method: "POST" })).status).toBe(401);

    const cookie = await s.memberWithRole("leaver@media.test", orgId, "editor");
    const { url } = await link(cookie);
    const bytes = await img.png(12, 12);
    const member = `organization_id = $1 AND user_id = (SELECT id FROM users WHERE email = 'leaver@media.test')`;
    await ownerQuery(`UPDATE members SET role = 'viewer' WHERE ${member}`, [orgId]);
    const demoted = await put(url, bytes);
    expect(demoted.status).toBe(403);
    expect(await json(demoted)).toEqual({
      error: { code: "forbidden", permission: "media:write" },
    });
    await ownerQuery(`DELETE FROM members WHERE ${member}`, [orgId]);
    const gone = await put(url, bytes);
    expect(gone.status).toBe(403);
    expect(await json(gone)).toEqual({ error: { code: "not_a_member" } });
  });
});

describe("tenant isolation", () => {
  it("keeps one organization's media from another", async () => {
    const mine = await uploaded(await img.png(40, 40));
    for (const [method, body] of [
      ["GET", undefined],
      ["PATCH", { alt: { en: "x" } }],
      ["DELETE", undefined],
    ] as const) {
      const res = await s.request(`/v1/media/${mine.id}`, { method, cookie: other, json: body });
      expect(res.status, method).toBe(404);
    }
    const del = await post("/v1/media/unused/delete", { ids: [mine.id] }, other);
    expect(await json(del)).toEqual({ deleted: [], inUse: [], notFound: [mine.id] });
    const list = await json<{ items: { id: string }[] }>(
      await s.request("/v1/media/unused?limit=500", { cookie: other }),
    );
    expect(list.items.map((i) => i.id)).not.toContain(mine.id);
    // The other organization's own item, signed for it, cannot be pointed at this one's.
    const theirs = await uploaded(await img.png(41, 41), { cookie: other });
    const sig = theirs.url.split("/").at(-1);
    expect((await s.request(`/v1/media-files/${otherOrgId}/${mine.id}/${sig}`)).status).toBe(404);
    expect((await s.request(`/v1/media-files/${orgId}/${theirs.id}/${sig}`)).status).toBe(404);
    expect((await pub(theirs.url)).status).toBe(200);
  });
});

describe("roles", () => {
  it("lets owners and editors add media, everyone read, and no one else write", async () => {
    const bytes = await img.png(60, 60);
    expect((await upload(bytes, { cookie: editor })).status).toBe(201);
    for (const cookie of [viewer, translator]) {
      const res = await upload(bytes, { cookie });
      expect(await json(res)).toEqual({ error: { code: "forbidden", permission: "media:write" } });
    }
    expect((await s.request("/v1/media/unused", { cookie: viewer })).status).toBe(200);
    const del = await post("/v1/media/unused/delete", { ids: [crypto.randomUUID()] }, viewer);
    expect(await json(del)).toEqual({ error: { code: "forbidden", permission: "media:write" } });
  });
});

describe("unused media", () => {
  it("counts every kind of reference from live rows, drafts included", async () => {
    const make = async (n: number) => {
      const out: Media[] = [];
      for (let i = 0; i < n; i++) out.push(await uploaded(await img.png(10 + i, 10)));
      return out;
    };
    // Unused before this test: not part of what it checks.
    const baseline = new Set<string>();
    for (let cursor: string | null = null; ;) {
      const page: { items: { id: string }[]; nextCursor: string | null } = await json(
        await s.request(`/v1/media/unused?limit=500${cursor ? `&cursor=${cursor}` : ""}`, {
          cookie: owner,
        }),
      );
      page.items.forEach((i) => baseline.add(i.id));
      if (!(cursor = page.nextCursor)) break;
    }

    const [
      partImg,
      sessImg,
      tagIcon,
      placeImg,
      logo,
      cover,
      seoArticle,
      seoPage,
      itemLogo,
      itemGallery,
      itemNested,
      bioRef,
      bodyRef,
      answerRef,
      draftOnly,
      deletedOnly,
      unused1,
      unused2,
      otherCollection,
      activityStill,
    ] = await make(20);
    // A floor plan is a PDF.
    const pdfPlan = await uploaded(img.pdf());

    await created(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Ada" },
      imageId: partImg!.id,
      bio: { en: "Plain", fr: `Voir ![la carte](media:${bioRef!.id.toUpperCase()}).` },
    });
    // An activity's picture, and a value of its type's fields the type's schema marks as media.
    const type = await created(`/v1/activity-types?event=${eventId}`, {
      name: { en: "Film" },
      namePlural: { en: "Films" },
      jsonSchema: {
        type: "object",
        properties: { still: { type: "string", title: "Still", "x-odeon-ref": "media" } },
      },
    });
    await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Talk" },
      imageId: sessImg!.id,
    });
    await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Feature" },
      activityTypeId: type.id,
      data: { still: activityStill!.id },
    });
    await created(`/v1/tags?event=${eventId}`, {
      kind: "genre",
      name: { en: "Jazz" },
      iconId: tagIcon!.id,
    });
    await created(`/v1/places?event=${eventId}`, {
      kind: "venue",
      name: { en: "Park" },
      imageId: placeImg!.id,
      floorPlanId: pdfPlan.id,
    });
    await created(`/v1/partners?event=${eventId}`, {
      name: { en: "Acme" },
      logoId: logo!.id,
    });
    await created(`/v1/articles?event=${eventId}`, {
      slug: { en: "news" },
      title: { en: "News" },
      coverId: cover!.id,
      seoImageId: seoArticle!.id,
      body: { en: `See [the plan](media:${bodyRef!.id} "Plan")` },
    });
    await created(`/v1/pages?event=${eventId}`, {
      slug: { en: "about" },
      title: { en: "About" },
      seoImageId: seoPage!.id,
    });
    await created(`/v1/faqs?event=${eventId}`, {
      question: { en: "Where?" },
      answer: { en: `Here: media:${answerRef!.id}` },
    });
    // A draft still uses its media; a deleted row does not.
    await created(`/v1/articles?event=${eventId}`, {
      slug: { en: "draft-only" },
      title: { en: "Draft" },
      status: "draft",
      coverId: draftOnly!.id,
    });
    const gone = await created(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Gone" },
      imageId: deletedOnly!.id,
    });
    await s.request(`/v1/participants/${gone.id}`, { method: "DELETE", cookie: owner });

    const col = await created(`/v1/collections?event=${eventId}`, {
      key: "exhibitors",
      name: { en: "Exhibitors" },
      jsonSchema: {
        type: "object",
        properties: {
          name: { type: "string", "x-odeon-translatable": true },
          logo: { type: "string", "x-odeon-ref": "media" },
          gallery: { type: "array", items: { type: "string", "x-odeon-ref": "media" } },
          booth: {
            type: "object",
            properties: { plan: { type: "string", "x-odeon-ref": "media" } },
          },
          note: { type: "string" },
        },
      },
    });
    await created("/v1/collection-items", {
      collectionId: col.id,
      data: {
        name: { en: "Acme" },
        logo: itemLogo!.id,
        gallery: [itemGallery!.id],
        booth: { plan: itemNested!.id },
        // Not a reference: the schema does not mark it.
        note: unused2!.id,
      },
    });
    // A deleted item of another collection does not count.
    const col2 = await created(`/v1/collections?event=${eventId}`, {
      key: "sponsors",
      name: { en: "Sponsors" },
      jsonSchema: {
        type: "object",
        properties: { logo: { type: "string", "x-odeon-ref": "media" } },
      },
    });
    const old = await created("/v1/collection-items", {
      collectionId: col2.id,
      data: { logo: otherCollection!.id },
    });
    await s.request(`/v1/collection-items/${old.id}`, { method: "DELETE", cookie: owner });

    const listed: string[] = [];
    for (let cursor: string | null = null; ;) {
      const res: Response = await s.request(
        `/v1/media/unused?limit=2${cursor ? `&cursor=${cursor}` : ""}`,
        { cookie: viewer },
      );
      expect(res.status).toBe(200);
      const page = await json<{ items: Media[]; nextCursor: string | null }>(res);
      expect(page.items.length).toBeLessThanOrEqual(2);
      for (const i of page.items) {
        expect(i.url).toMatch(/^http/);
        listed.push(i.id);
      }
      if (!(cursor = page.nextCursor)) break;
    }
    const fresh = listed.filter((id) => !baseline.has(id)).sort();
    expect(fresh).toEqual([deletedOnly!.id, unused1!.id, unused2!.id, otherCollection!.id].sort());

    // Where each is used: empty exactly for the unused ones.
    const usageOf = async (id: string, limit = 100, query = "") => {
      const out: Usage[] = [];
      for (let cursor: string | null = null; ;) {
        const res: Response = await s.request(
          `/v1/media/${id}/usage?limit=${limit}${query}${cursor ? `&cursor=${cursor}` : ""}`,
          { cookie: viewer },
        );
        expect(res.status, await res.clone().text()).toBe(200);
        const page = await json<{ items: Usage[]; nextCursor: string | null }>(res);
        expect(page.items.length).toBeLessThanOrEqual(limit);
        out.push(...page.items);
        if (!(cursor = page.nextCursor)) break;
      }
      return out;
    };
    const all = [
      partImg,
      sessImg,
      tagIcon,
      placeImg,
      logo,
      cover,
      seoArticle,
      seoPage,
      itemLogo,
      itemGallery,
      itemNested,
      bioRef,
      bodyRef,
      answerRef,
      draftOnly,
      deletedOnly,
      unused1,
      unused2,
      otherCollection,
      pdfPlan,
      activityStill,
    ].map((m) => m!.id);
    for (const id of all) {
      const usage = await usageOf(id);
      expect(usage.length === 0, id).toBe(listed.includes(id));
    }
    const one = async (id: string) => {
      const u = await usageOf(id);
      expect(u).toHaveLength(1);
      return u[0]!;
    };
    expect(await one(partImg!.id)).toMatchObject({
      resource: "participants",
      entityType: "participant",
      label: "Ada",
      kind: "field",
      field: "imageId",
      fieldLabelId: "field.common.imageId.label",
      path: null,
      fieldTitle: null,
      locales: [],
      eventId,
      editionId: null,
      collectionId: null,
      draft: false,
    });
    // Participants and tags have no status: never a draft.
    expect(await one(tagIcon!.id)).toMatchObject({ resource: "tags", label: "Jazz", draft: false });
    expect(await one(sessImg!.id)).toMatchObject({
      resource: "activities",
      label: "Talk",
      eventId,
      editionId: null,
      draft: false,
    });
    expect(await one(activityStill!.id)).toMatchObject({
      resource: "activities",
      label: "Feature",
      kind: "collection",
      field: "data",
      path: '$."still"',
      fieldTitle: "Still",
    });
    expect(await one(bioRef!.id)).toMatchObject({
      resource: "participants",
      kind: "markdown",
      field: "bio",
      locales: ["fr"],
    });
    expect(await one(answerRef!.id)).toMatchObject({ resource: "faqs", label: "Where?" });
    expect(await one(draftOnly!.id)).toMatchObject({ label: "Draft", draft: true });
    expect(await one(itemGallery!.id)).toMatchObject({
      resource: "collection-items",
      entityType: "collection_item",
      kind: "collection",
      field: "data",
      fieldLabelId: null,
      path: '$."gallery"[*]',
      eventId,
      collectionId: col.id,
    });
    expect((await one(itemNested!.id)).path).toBe('$."booth"."plan"');
    // Labels in the asked locale; the same item through two fields, page by page.
    await s.request(`/v1/participants/${(await one(partImg!.id)).id}`, {
      method: "PATCH",
      cookie: owner,
      json: { name: { en: "Ada", fr: "Adèle" } },
    });
    expect((await usageOf(partImg!.id, 100, "&locale=fr"))[0]!.label).toBe("Adèle");
    const shared = await created(`/v1/articles?event=${eventId}`, {
      slug: { en: "shared" },
      title: { en: "Shared" },
      coverId: unused2!.id,
      seoImageId: unused2!.id,
      body: {
        en: `media:${unused2!.id}`,
        fr: `media:${unused2!.id} and again media:${unused2!.id}`,
      },
    });
    const twice = await usageOf(unused2!.id, 1);
    expect(twice.map((u) => [u.id, u.field, u.locales])).toEqual([
      [shared.id, "body", ["en", "fr"]],
      [shared.id, "coverId", []],
      [shared.id, "seoImageId", []],
    ]);
    await s.request(`/v1/articles/${shared.id}`, { method: "DELETE", cookie: owner });
    expect(await usageOf(unused2!.id)).toEqual([]);

    // Deleting: only what is still unused, in one go.
    const del = await post("/v1/media/unused/delete", {
      ids: [unused1!.id, partImg!.id, crypto.randomUUID(), unused1!.id],
    });
    const result = await json<{ deleted: string[]; inUse: string[]; notFound: string[] }>(del);
    expect(result.deleted).toEqual([unused1!.id]);
    expect(result.inUse).toEqual([partImg!.id]);
    expect(result.notFound).toHaveLength(1);
    expect((await s.request(`/v1/media/${unused1!.id}`, { cookie: owner })).status).toBe(404);
    const audit = await ownerQuery<{ action: string; summary: unknown }>(
      "SELECT action, summary FROM audit_log WHERE entity_id = $1 AND action = 'media.delete'",
      [unused1!.id],
    );
    expect(audit).toEqual([{ action: "media.delete", summary: { via: "deleteUnused" } }]);
    // Deleted media can be restored like any other.
    expect((await post(`/v1/media/${unused1!.id}/restore`, {})).status).toBe(200);
  });

  it("counts a promo's image in every locale, and a deleted item leaves the locales showing it", async () => {
    const [en, fr, spare] = [
      await uploaded(await img.png(1200, 360)),
      await uploaded(await img.png(1000, 400)),
      await uploaded(await img.png(1100, 360)),
    ];
    const promo = await created<{ id: string }>(`/v1/promos?event=${eventId}`, {
      name: "Brewery, all weekend",
      imageId: { en: en.id, fr: fr.id },
    });
    const usage = await json<{ items: Usage[] }>(
      await s.request(`/v1/media/${fr.id}/usage`, { cookie: viewer }),
    );
    expect(usage.items).toMatchObject([
      {
        resource: "promos",
        entityType: "promo",
        id: promo.id,
        label: "Brewery, all weekend",
        kind: "field",
        field: "imageId",
        fieldLabelId: "field.promo.imageId.label",
        locales: ["fr"],
        eventId,
      },
    ]);
    const del = await post("/v1/media/unused/delete", { ids: [en.id, fr.id, spare.id] });
    expect(await json(del)).toEqual({
      deleted: [spare.id],
      inUse: [en.id, fr.id],
      notFound: [],
    });
    // Deleting it anyway: the French image goes, and French shows the default locale's.
    expect(
      (await s.request(`/v1/media/${fr.id}`, { method: "DELETE", cookie: owner })).status,
    ).toBe(204);
    const after = await json<{ imageId: Record<string, string> }>(
      await s.request(`/v1/promos/${promo.id}`, { cookie: owner }),
    );
    expect(after.imageId).toEqual({ en: en.id });
  });

  it("covers the website: blocks, the site document and the live version", async () => {
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await s.request(path, { method, cookie: owner, json: body });
      expect(res.status, `${method} ${path} ${await res.clone().text()}`).toBeLessThan(300);
      return res.status === 204 ? null : json<any>(res);
    };
    const [hero, nested, inText, logoImg, footerImg, liveOnly, spare] = await Promise.all(
      [61, 62, 63, 64, 65, 66, 67].map(async (n) => uploaded(await img.png(n, n))),
    );
    const page = await call("POST", `/v1/pages?event=${eventId}`, {
      slug: { en: "site-home" },
      title: { en: "Site home" },
      status: "published",
      blocks: [
        { id: "hero", type: "hero@1", props: { imageId: hero!.id } },
        { id: "old", type: "hero@1", props: { imageId: liveOnly!.id } },
        {
          id: "sec",
          type: "section@1",
          props: {},
          children: [
            {
              id: "pics",
              type: "image@1",
              props: { items: [{ id: "one", imageId: nested!.id }] },
            },
          ],
        },
        {
          id: "text",
          type: "richText@1",
          props: { body: { en: "No picture", fr: `![Plan](media:${inText!.id})` } },
        },
      ],
    });
    const site = await call("PATCH", `/v1/site?event=${eventId}`, {
      title: { en: "The site" },
      homePageId: page.id,
      logoId: logoImg!.id,
      footer: {
        text: { en: `![a](media:${footerImg!.id})`, fr: `![a](media:${footerImg!.id})` },
        links: [],
      },
    });
    const usageOf = async (id: string) =>
      (await call("GET", `/v1/media/${id}/usage`)).items.map((u: Usage) => ({
        resource: u.resource,
        entityType: u.entityType,
        id: u.id,
        label: u.label,
        kind: u.kind,
        field: u.field,
        locales: u.locales,
      }));
    const unused = async () => {
      const ids: string[] = [];
      for (let cursor: string | null = null; ;) {
        const p: any = await call(
          "GET",
          `/v1/media/unused?limit=500${cursor ? `&cursor=${cursor}` : ""}`,
        );
        ids.push(...p.items.map((m: { id: string }) => m.id));
        if (!(cursor = p.nextCursor)) return ids;
      }
    };
    const inBlocks = {
      resource: "pages",
      entityType: "page",
      id: page.id,
      label: "Site home",
      kind: "field",
      field: "blocks",
      locales: [],
    };
    const ofSite = { resource: "site", entityType: "site", id: site.id, label: "The site" };
    for (const m of [hero, nested, inText, liveOnly]) {
      expect(await usageOf(m!.id), m!.id).toEqual([inBlocks]);
    }
    expect(await usageOf(logoImg!.id)).toEqual([
      { ...ofSite, kind: "field", field: "logoId", locales: [] },
    ]);
    expect(await usageOf(footerImg!.id)).toEqual([
      { ...ofSite, kind: "markdown", field: "footer", locales: ["en", "fr"] },
    ]);
    expect(await usageOf(spare!.id)).toEqual([]);
    const used = [hero, nested, inText, logoImg, footerImg, liveOnly].map((m) => m!.id);
    let listed = await unused();
    expect(listed).toContain(spare!.id);
    expect(listed.filter((id) => used.includes(id))).toEqual([]);

    // Published, then taken out of the draft: visitors still see it.
    await call("POST", `/v1/site/publish?event=${eventId}`, {});
    const live = { ...ofSite, kind: "field", field: "liveVersion", locales: [] };
    expect(await usageOf(hero!.id)).toEqual([inBlocks, live]);
    await call("DELETE", `/v1/page-blocks/${page.id}/old`);
    await call("PATCH", `/v1/site?event=${eventId}`, { logoId: null, footer: { links: [] } });
    for (const m of [liveOnly, logoImg, footerImg]) {
      expect(await usageOf(m!.id), m!.id).toEqual([live]);
    }
    expect((await unused()).filter((id) => used.includes(id))).toEqual([]);
    // The next publish lets go of them.
    await call("POST", `/v1/site/publish?event=${eventId}`, {});
    for (const m of [liveOnly, logoImg, footerImg]) expect(await usageOf(m!.id)).toEqual([]);
    listed = await unused();
    expect(listed).toEqual(expect.arrayContaining([liveOnly!.id, logoImg!.id, footerImg!.id]));
    // A deleted page no longer uses its media; the version that is live still shows it.
    await call("DELETE", `/v1/pages/${page.id}`);
    expect(await usageOf(nested!.id)).toEqual([live]);
    await call("POST", `/v1/site/unpublish?event=${eventId}`, {});
    expect(await usageOf(nested!.id)).toEqual([]);
    expect(await unused()).toEqual(expect.arrayContaining([hero!.id, nested!.id, inText!.id]));
  });

  it("lists the media one event uses (`usedInEvent`), as the usage names its event", async () => {
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await s.request(path, { method, cookie: owner, json: body });
      expect(res.status, `${method} ${path} ${await res.clone().text()}`).toBeLessThan(300);
      return res.status === 204 ? null : json<any>(res);
    };
    const event2 = (
      await created("/v1/events", {
        name: { en: "Fest" },
        slug: "other-media-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      })
    ).id;
    const made = await Promise.all(
      Array.from({ length: 14 }, async (_, i) => uploaded(await img.png(100 + i, 20))),
    );
    const [
      ofEvent,
      ofEdition,
      inText,
      inItem,
      inBlock,
      siteLogo,
      appIcon,
      overlay,
      draftOnly,
      deletedOnly,
      both,
      theirs,
      theirSession,
      spare,
    ] = made.map((m) => m.id) as [string, ...string[]];

    await created(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Scoped" },
      imageId: ofEvent,
      bio: { fr: `![x](media:${inText!.toUpperCase()})` },
    });
    await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Scoped talk" },
      imageId: ofEdition,
    });
    const col = await created(`/v1/collections?event=${eventId}`, {
      key: "scoped",
      name: { en: "Scoped" },
      jsonSchema: {
        type: "object",
        properties: { logo: { type: "string", "x-odeon-ref": "media" } },
      },
    });
    await created("/v1/collection-items", { collectionId: col.id, data: { logo: inItem } });
    await created(`/v1/pages?event=${eventId}`, {
      slug: { en: "scoped-page" },
      title: { en: "Scoped page" },
      blocks: [{ id: "hero", type: "hero@1", props: { imageId: inBlock } }],
    });
    await call("PATCH", `/v1/site?event=${eventId}`, { logoId: siteLogo });
    await call("PATCH", `/v1/app?event=${eventId}`, { iconId: appIcon });
    await created("/v1/maps", {
      editionId,
      name: { en: "Scoped map" },
      basemap: "none",
      overlays: [
        {
          id: "plan",
          imageId: overlay,
          corners: [
            [4.82, 45.76],
            [4.84, 45.76],
            [4.84, 45.75],
            [4.82, 45.75],
          ],
        },
      ],
    });
    await created(`/v1/articles?event=${eventId}`, {
      slug: { en: "scoped-draft" },
      title: { en: "Scoped draft" },
      status: "draft",
      coverId: draftOnly,
    });
    const gone = await created(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Scoped gone" },
      imageId: deletedOnly,
    });
    await call("DELETE", `/v1/participants/${gone.id}`);
    // The other event: its own picture, one both events use, one of its edition.
    await created(`/v1/tags?event=${eventId}`, {
      kind: "genre",
      name: { en: "Both" },
      iconId: both,
    });
    await created(`/v1/participants?event=${event2}`, {
      kind: "person",
      name: { en: "Theirs" },
      imageId: theirs,
      bio: { en: `media:${both}` },
    });
    await created(`/v1/activities?event=${event2}`, {
      title: { en: "Their talk" },
      imageId: theirSession,
    });

    const usedIn = async (event: string, query = "", limit = 500, cookie = viewer) => {
      const ids: string[] = [];
      for (let cursor: string | null = null; ;) {
        const res: Response = await s.request(
          `/v1/media?usedInEvent=${event}&limit=${limit}${query}${cursor ? `&cursor=${cursor}` : ""}`,
          { cookie },
        );
        expect(res.status, await res.clone().text()).toBe(200);
        const page = await json<{ items: Media[]; nextCursor: string | null }>(res);
        expect(page.items.length).toBeLessThanOrEqual(limit);
        ids.push(...page.items.map((m) => m.id));
        if (!(cursor = page.nextCursor)) return ids;
      }
    };
    const here = [ofEvent, ofEdition, inText, inItem, inBlock, siteLogo, appIcon, overlay];
    const mine = (ids: string[]) => ids.filter((id) => made.some((m) => m.id === id)).sort();
    expect(mine(await usedIn(eventId))).toEqual([...here, draftOnly, both].sort());
    expect(mine(await usedIn(event2))).toEqual([both, theirs, theirSession].sort());

    // The same answer as each item's usage: listed exactly when an entry names the event.
    const listed = new Set(await usedIn(eventId));
    for (const m of made) {
      const usage = await call("GET", `/v1/media/${m.id}/usage?limit=500`);
      const inEvent = usage.items.some((u: { eventId: string | null }) => u.eventId === eventId);
      expect(listed.has(m.id), m.id).toBe(inEvent);
    }
    expect(listed.has(spare!)).toBe(false);

    // It is one more filter of the list: pages, sorts and searches like the others.
    const paged = await usedIn(eventId, "&sort=-createdAt", 3);
    expect([...paged].sort()).toEqual([...listed].sort());
    expect(new Set(paged).size).toBe(paged.length);
    await call("PATCH", `/v1/media/${ofEvent}`, { alt: { en: "Zanzibar quartet" } });
    await call("PATCH", `/v1/media/${theirs}`, { alt: { en: "Zanzibar trio" } });
    expect(await usedIn(eventId, "&q=zanzibar")).toEqual([ofEvent]);
    expect(await usedIn(event2, "&q=zanzibar")).toEqual([theirs]);
    // Without it, the whole library, as before.
    const all = await call("GET", `/v1/media?q=zanzibar`);
    expect(all.items.map((m: Media) => m.id).sort()).toEqual([ofEvent, theirs].sort());

    // An event that uses nothing, an unknown one and a malformed id list nothing.
    const empty = (
      await created("/v1/events", {
        name: { en: "Fest" },
        slug: "empty-media-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      })
    ).id;
    expect(await usedIn(empty)).toEqual([]);
    expect(await usedIn(crypto.randomUUID())).toEqual([]);
    expect(await usedIn("nope")).toEqual([]);
    // Another organization's event names nothing here, and theirs is not read.
    expect(await usedIn(eventId, "", 500, other)).toEqual([]);
    // Deleted media is not used: the filter keeps to the live library.
    await call("DELETE", `/v1/media/${ofEdition}`);
    expect(await usedIn(eventId)).not.toContain(ofEdition);
  });

  it("validates its input", async () => {
    const m = await uploaded(await img.png(9, 9));
    const usage = (q: string) => s.request(`/v1/media/${m.id}/usage${q}`, { cookie: owner });
    expect((await usage("")).status).toBe(200);
    expect((await usage("?cursor=nope")).status).toBe(400);
    expect((await usage("?limit=0")).status).toBe(400);
    expect((await usage("?limit=501")).status).toBe(400);
    // As GET /v1/media/{id}: unknown, malformed and deleted items are not found.
    for (const id of [crypto.randomUUID(), "nope"]) {
      const res = await s.request(`/v1/media/${id}/usage`, { cookie: owner });
      expect(res.status).toBe(404);
      expect(await json(res)).toEqual({ error: { code: "not_found" } });
    }
    await s.request(`/v1/media/${m.id}`, { method: "DELETE", cookie: owner });
    expect((await usage("")).status).toBe(404);
    expect((await s.request("/v1/media/unused?cursor=nope", { cookie: owner })).status).toBe(400);
    expect((await s.request("/v1/media/unused?limit=0", { cookie: owner })).status).toBe(400);
    expect((await post("/v1/media/unused/delete", { ids: [] })).status).toBe(400);
    expect((await post("/v1/media/unused/delete", { ids: ["x"] })).status).toBe(400);
  });
});

describe("with the S3 driver", () => {
  it("uploads, serves and renders", async () => {
    const t = await testServer(s3Files(MAX), {
      media: { baseUrl: BASE_URL },
    });
    try {
      const cookie = await t.signIn("s3@media.test");
      await t.createOrg(cookie, "media-s3");
      const form = new FormData();
      const bytes = await img.jpeg(640, 480);
      form.set("file", new Blob([bytes]), "a.jpg");
      const up = await t.request("/v1/media/upload", { method: "POST", cookie, body: form });
      expect(up.status).toBe(201);
      const m = await json<Media>(up);
      const orig = await t.request(m.url.slice(BASE_URL.length));
      expect(new Uint8Array(await orig.arrayBuffer())).toEqual(bytes);
      const v = await t.request(`${m.url.slice(BASE_URL.length)}/w320.webp`);
      expect(await img.info(await v.arrayBuffer())).toMatchObject({ format: "webp", width: 320 });
    } finally {
      await t.close();
    }
  });
});
