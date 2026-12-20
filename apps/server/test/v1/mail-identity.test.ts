import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let owner: pg.Pool;
let editor: string;

const put = (body: unknown, cookie = s.cookie) =>
  s.request("/v1/mail-identity", { method: "PUT", cookie, json: body });

beforeAll(async () => {
  s = await sliceServer("mail-org");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  editor = await s.memberWithRole("editor@mail.test", s.orgId, "editor");
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("PUT /v1/mail-identity", () => {
  it("is refused to an editor", async () => {
    const r = await put({ fromName: "Editor's", replyTo: null }, editor);
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({
      error: { code: "forbidden", permission: "members:manage" },
    });
  });

  it("refuses anything that could break or add a header", async () => {
    const bad: Record<string, unknown>[] = [
      { fromName: "Acme\r\nBcc: victim@example.org", replyTo: null },
      { fromName: "Acme\nFestival", replyTo: null },
      { fromName: "Acme\u0000", replyTo: null },
      { fromName: "Acme\u0085Festival", replyTo: null },
      { fromName: "x".repeat(101), replyTo: null },
      { fromName: "", replyTo: null },
      { fromName: null, replyTo: "a@acme.example\r\nBcc: victim@example.org" },
      { fromName: null, replyTo: "a@acme.example, b@acme.example" },
      { fromName: null, replyTo: "Acme <a@acme.example>" },
      { fromName: null, replyTo: '"a b"@acme.example' },
      { fromName: null, replyTo: "not an address" },
      { fromName: null },
      { fromName: null, replyTo: null, from: "spoof@example.org" },
    ];
    for (const body of bad) {
      const r = await put(body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect((await json<{ error: { code: string } }>(r)).error.code).toBe("invalid_body");
    }
    // The database refuses the same, whatever writes it.
    await expect(
      owner.query("INSERT INTO organization_mail (org_id, from_name) VALUES ($1, $2)", [
        s.orgId,
        "Acme\r\nBcc: x@example.org",
      ]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      owner.query("INSERT INTO organization_mail (org_id, reply_to) VALUES ($1, $2)", [
        s.orgId,
        "a@b.example, c@d.example",
      ]),
    ).rejects.toThrow(/check constraint/);
  });
});
