/**
 * The organization's mail identity: owners and admins set the name and reply
 * address of mail sent on its behalf, nothing can reach a header unescaped, and invitations and form
 * notifications go out with them under the install's sender address. Sign-in codes keep the
 * install's identity.
 */
import nodemailer from "nodemailer";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notificationMail } from "../../src/jobs/tasks/forms.ts";
import { invitationMessage } from "../../src/jobs/tasks/organizations.ts";
import { envelope, senderAddress } from "../../src/mail.ts";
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
  it("is empty at first, and an owner sets and clears it, with an audit log entry", async () => {
    const first = await s.request("/v1/mail-identity", { cookie: s.cookie });
    expect(await json(first)).toEqual({ fromName: null, replyTo: null });
    const set = await put({ fromName: "  Acme Festival  ", replyTo: "hello@acme.example" });
    expect(set.status).toBe(200);
    expect(await json(set)).toEqual({ fromName: "Acme Festival", replyTo: "hello@acme.example" });
    // Any member reads it.
    const read = await s.request("/v1/mail-identity", { cookie: editor });
    expect(await json(read)).toEqual({ fromName: "Acme Festival", replyTo: "hello@acme.example" });
    const entry = await owner.query(
      "SELECT summary FROM audit_log WHERE org_id = $1 AND action = 'organization.mail_update'",
      [s.orgId],
    );
    expect(entry.rows).toEqual([
      { summary: { fromName: "Acme Festival", replyTo: "hello@acme.example" } },
    ]);
    expect(await json(await put({ fromName: null, replyTo: null }))).toEqual({
      fromName: null,
      replyTo: null,
    });
    const rows = await owner.query("SELECT 1 FROM organization_mail WHERE org_id = $1", [s.orgId]);
    expect(rows.rows).toEqual([]);
  });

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

describe("the mail it is used for", () => {
  const identity = { fromName: 'Acme "Summer" Festival, Paris', replyTo: "hello@acme.example" };

  it("goes on invitations and form notifications; a form's own reply address goes first", () => {
    const invite = invitationMessage(
      {
        email: "a@b.test",
        organizationName: "Acme",
        role: "owner",
        expiresAt: "2026-11-23T10:00:00Z",
        locale: null,
      },
      "https://odeon.example.org/",
      identity,
    );
    expect(invite).toMatchObject({ fromName: identity.fromName, replyTo: identity.replyTo });
    const n = {
      formId: "f",
      formName: "Contact",
      submissionId: "s",
      orgSlug: "acme",
      locale: "en",
      to: ["team@acme.example"],
      lines: [],
    };
    expect(notificationMail({ ...n, replyTo: null } as never, "https://x", identity)).toMatchObject(
      { fromName: identity.fromName, replyTo: "hello@acme.example" },
    );
    expect(
      notificationMail({ ...n, replyTo: "visitor@example.org" } as never, "https://x", identity),
    ).toMatchObject({ fromName: identity.fromName, replyTo: "visitor@example.org" });
    // Without an identity, as before.
    const plain = notificationMail({ ...n, replyTo: null } as never, "https://x");
    expect(plain.fromName).toBeUndefined();
    expect(plain.replyTo).toBeUndefined();
  });

  it("keeps the install's sender address and writes the name and reply address as headers safely", async () => {
    expect(senderAddress("openodeon <noreply@odeon.example>")).toBe("noreply@odeon.example");
    expect(senderAddress("noreply@odeon.example")).toBe("noreply@odeon.example");
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
    const send = async (fromName?: string, replyTo?: string) => {
      const info = await transport.sendMail({
        ...envelope("openodeon <noreply@odeon.example>", { fromName, replyTo }),
        to: ["team@acme.example"],
        subject: "Hi",
        text: "Body",
      });
      const raw = (info.message as Buffer).toString("utf8");
      return raw.slice(0, raw.indexOf("\r\n\r\n"));
    };
    const head = await send(identity.fromName, identity.replyTo);
    expect(head).toContain('From: "Acme \\"Summer\\" Festival, Paris" <noreply@odeon.example>');
    expect(head).toContain("Reply-To: hello@acme.example");
    // Even values that slipped past every check cannot add a header.
    const forged = await send(
      "Acme\r\nBcc: victim@example.org",
      "a@b.example\r\nBcc: v@example.org",
    );
    expect(forged).not.toMatch(/^Bcc:/im);
    expect(forged).toContain("<noreply@odeon.example>");
    expect(forged).not.toContain("Reply-To");
    // Without an identity: the install's sender as configured, no Reply-To.
    const none = await send();
    expect(none).toContain("From: openodeon <noreply@odeon.example>");
    expect(none).not.toContain("Reply-To");
  });
});
