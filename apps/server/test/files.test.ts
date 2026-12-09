/**
 * `POST /v1/files` and `GET /v1/files/{id}`: library files are sniffed and checked as media
 * uploads are, other files keep their type; each needs the permission of what uses it; downloads
 * are attachments that never load as a page, a script or a stylesheet of this origin.
 */
import { OpenAPIHono } from "@hono/zod-openapi";
import { ServiceError } from "@openodeon/core";
import { createDb } from "@openodeon/db";
import { createMiddleware } from "hono/factory";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStorage } from "../src/storage/index.ts";
import { gate } from "../src/v1/access.ts";
import type { V1Env } from "../src/v1/env.ts";
import { fileRoutes } from "../src/v1/files.ts";
import { localFiles, s3Files, testServer } from "./helpers.ts";
import * as img from "./media/images.ts";

let png: Uint8Array;

describe.each([
  ["local", localFiles],
  ["s3", s3Files],
])("files with the %s driver", (_driver, files) => {
  let s: Awaited<ReturnType<typeof import("./helpers.ts").testServer>>;
  let ada: string;
  let bob: string;
  let viewer: string;
  let orgId: string;
  const config = files(1024);

  beforeAll(async () => {
    png = await img.png(4, 3);
    s = await testServer(config);
    ada = await s.signIn("ada@example.test");
    orgId = await s.createOrg(ada, "fest-a");
    bob = await s.signIn("bob@example.test");
    await s.createOrg(bob, "fest-b");
    viewer = await s.memberWithRole("viewer@example.test", orgId, "viewer");
  });
  afterAll(() => s?.close());

  const store = (body: Uint8Array | string, type?: string, cookie = ada) =>
    s.request("/v1/files", {
      method: "POST",
      cookie,
      ...(type ? { headers: { "content-type": type } } : {}),
      body,
    });
  const stored = async (body: Uint8Array | string, type?: string) => {
    const res = await store(body, type);
    expect(res.status, await res.clone().text()).toBe(201);
    return (await res.json()) as { id: string; size: number; sha256: string; contentType: string };
  };

  it("uploads and downloads a file", async () => {
    // The type is the sniffed one, not the request's.
    const meta = await stored(png, "image/gif");
    expect(meta).toMatchObject({ size: png.length, contentType: "image/png" });

    const down = await s.request(`/v1/files/${meta.id}`, { cookie: ada });
    expect(down.status).toBe(200);
    expect(down.headers.get("content-type")).toBe("image/png");
    expect(down.headers.get("content-disposition")).toBe("attachment");
    expect(down.headers.get("x-content-type-options")).toBe("nosniff");
    expect(down.headers.get("content-security-policy")).toContain("sandbox");
    expect(down.headers.get("etag")).toBe(`"${meta.sha256}"`);
    expect(new Uint8Array(await down.arrayBuffer())).toEqual(png);

    // Another organization cannot see it.
    const other = await s.request(`/v1/files/${meta.id}`, { cookie: bob });
    expect(other.status).toBe(404);
    expect(await other.json()).toEqual({ error: { code: "not_found" } });
  });

  it("keeps an import file's type, but never a library type its bytes are not", async () => {
    const csv = await stored("a,b\n1,2\n", "text/csv; charset=utf-8");
    expect(csv.contentType).toBe("text/csv");
    const fake = await stored(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), "image/png");
    expect(fake.contentType).toBe("application/octet-stream");
    const none = await stored(new TextEncoder().encode("hello"));
    expect(none.contentType).toBe("application/octet-stream");
  });

  it("refuses library bytes the media library would refuse", async () => {
    const broken = await store(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]), "image/jpeg");
    expect([broken.status, await broken.json()]).toEqual([
      422,
      { error: { code: "unreadable_image" } },
    ]);
    const huge = await store(img.svg(20000, 20000), "image/svg+xml");
    expect(await huge.json()).toEqual({ error: { code: "image_too_large" } });
  });

  it("serves a type that could run in this origin as bytes", async () => {
    for (const type of ["text/javascript", "text/html", "text/css", "application/xml"]) {
      const f = await stored("alert(1)", type);
      expect(f.contentType).toBe(type);
      const down = await s.request(`/v1/files/${f.id}`, { cookie: ada });
      expect(down.headers.get("content-type"), type).toBe("application/octet-stream");
      expect(down.headers.get("content-disposition")).toBe("attachment");
      expect(down.headers.get("x-content-type-options")).toBe("nosniff");
    }
    const csv = await stored("a,b\n", "text/csv");
    const down = await s.request(`/v1/files/${csv.id}`, { cookie: ada });
    expect(down.headers.get("content-type")).toBe("text/csv");
  });

  it("needs import:run for an import file and media:write for a library file", async () => {
    for (const [body, type] of [
      ["a,b\n", "text/csv"],
      [png, "image/png"],
    ] as const) {
      const res = await store(body, type, viewer);
      expect([res.status, await res.json()], type).toEqual([
        403,
        { error: { code: "forbidden", permission: "import:run" } },
      ]);
    }
    // A viewer sees what media items show, and no import file.
    const image = await stored(png, "image/png");
    expect((await s.request(`/v1/files/${image.id}`, { cookie: viewer })).status).toBe(200);
    const csv = await stored("x,y\n", "text/csv");
    const res = await s.request(`/v1/files/${csv.id}`, { cookie: viewer });
    expect([res.status, await res.json()]).toEqual([
      403,
      { error: { code: "forbidden", permission: "import:run" } },
    ]);
  });

  it("requires an active organization", async () => {
    const cookie = await s.signIn("nobody@example.test");
    const res = await s.request("/v1/files", { method: "POST", cookie, body: png });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "no_active_organization" } });
  });

  it("enforces the size limit", async () => {
    const res = await store(new Uint8Array(1025));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: { code: "payload_too_large" } });
  });

  it("returns 404 for an unknown or malformed id", async () => {
    expect((await s.request(`/v1/files/${crypto.randomUUID()}`, { cookie: ada })).status).toBe(404);
    expect((await s.request("/v1/files/not-a-uuid", { cookie: ada })).status).toBe(404);
  });

  it("narrows to a token's scopes", async () => {
    const userId = (
      await s.pool.query<{ id: string }>("SELECT id FROM users WHERE email = 'ada@example.test'")
    ).rows[0]!.id;
    const image = await stored(png, "image/png");
    const csv = await stored("a,b\n", "text/csv");
    // The routes as /v1 mounts them, behind its gate and a bearer token of the owner with `scopes`.
    const withScopes = (scopes: string[]) => {
      const app = new OpenAPIHono<V1Env>();
      app.onError((err, c) =>
        err instanceof ServiceError
          ? c.json({ error: { code: err.code, ...err.details } }, err.status as 403)
          : c.json({ error: { code: "internal" } }, 500),
      );
      const auth = createMiddleware<V1Env>(async (c, next) => {
        c.set("orgId", orgId);
        c.set("userId", userId);
        c.set("role", "owner");
        c.set("scopes", scopes);
        await next();
      });
      const db = createDb(s.pool);
      app.use(
        gate(
          app,
          { db },
          {
            member: auth,
            instanceAdmin: auth,
            operator: auth,
            device: auth,
            buildAgent: auth,
            scanner: auth,
          },
        ),
      );
      fileRoutes(app, {
        db,
        storage: createStorage(config),
        config: { ...s.container.config, files: { ...config, maxBytes: 1024 } },
      });
      return app;
    };
    const none = withScopes([]);
    const post = (app: OpenAPIHono<V1Env>, body: Uint8Array | string, type: string) =>
      app.request("/files", { method: "POST", headers: { "content-type": type }, body });
    for (const res of [
      await post(none, "a,b\n", "text/csv"),
      await post(none, png, "image/png"),
      await none.request(`/files/${image.id}`),
      await none.request(`/files/${csv.id}`),
    ]) {
      expect(res.status).toBe(403);
    }
    const imports = withScopes(["import:run"]);
    expect((await post(imports, "a,b\n", "text/csv")).status).toBe(201);
    expect(await (await post(imports, png, "image/png")).json()).toEqual({
      error: { code: "forbidden", permission: "media:write" },
    });
    expect((await imports.request(`/files/${csv.id}`)).status).toBe(200);
    const media = withScopes(["media:write", "content:read"]);
    expect((await post(media, png, "image/png")).status).toBe(201);
    expect((await media.request(`/files/${image.id}`)).status).toBe(200);
    expect((await media.request(`/files/${csv.id}`)).status).toBe(403);
  });
});
