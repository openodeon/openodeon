/**
 * `POST /v1/files` and `GET /v1/files/{id}`: library files are sniffed, each file needs the
 * permission of what uses it, and downloads are attachments that never load as a page, a script
 * or a stylesheet of this origin.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localFiles, testServer } from "./helpers.ts";
import * as img from "./media/images.ts";

let png: Uint8Array;

describe("files", () => {
  let s: Awaited<ReturnType<typeof import("./helpers.ts").testServer>>;
  let ada: string;
  let bob: string;
  let viewer: string;
  let orgId: string;
  const config = localFiles(1024);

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
});
