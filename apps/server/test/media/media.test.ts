/**
 * The media library through /v1: uploads, sniffing and limits, the public original and variant
 * URLs (sharp), signatures, upload links, unused media across every kind of reference and tenant
 * isolation.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL, localFiles, testServer } from "../helpers.ts";
import { UPLOAD_LINK_SECONDS, uploadLinkToken } from "@openodeon/core";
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

beforeAll(async () => {
  s = await testServer(files, { media: { baseUrl: BASE_URL } });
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
});
afterAll(() => s?.close());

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

describe("media by id", () => {
  const byIds = (ids: string[], cookie = owner) =>
    s.request(`/v1/media?ids=${ids.join(",")}`, { cookie });

  it("lists the live items named, of the caller's organization only", async () => {
    const a = await uploaded(await img.png(42, 42));
    const b = await uploaded(await img.png(43, 43));
    await uploaded(await img.png(44, 44));
    const gone = await uploaded(await img.png(45, 45));
    const del = await s.request(`/v1/media/${gone.id}`, { method: "DELETE", cookie: owner });
    expect(del.status).toBe(204);
    const theirs = await uploaded(await img.png(46, 46), { cookie: other });
    const named = [a.id, b.id, gone.id, theirs.id, crypto.randomUUID()];
    const res = await byIds(named);
    expect(res.status).toBe(200);
    const found = (await json<{ items: Media[] }>(res)).items.map((m) => m.id);
    expect(found.sort()).toEqual([a.id, b.id].sort());
    const across = await json<{ items: Media[] }>(await byIds(named, other));
    expect(across.items.map((m) => m.id)).toEqual([theirs.id]);
  });

  it("refuses more than 100 ids and what is not an id", async () => {
    const ids = Array.from({ length: 101 }, () => crypto.randomUUID());
    expect((await byIds(ids.slice(1))).status).toBe(200);
    for (const bad of [ids, ["nope"], [ids[0]!, ""], [""]]) {
      const res = await byIds(bad);
      expect(res.status, String(bad.length)).toBe(400);
      expect((await json(res)).error).toMatchObject({ code: "invalid_query", field: "ids" });
    }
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
});
