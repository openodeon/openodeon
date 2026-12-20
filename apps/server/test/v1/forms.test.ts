/**
 * Website forms through the API: the form as content with its permissions and its feed, a
 * visitor's post and its rate limit, submissions deleted and restored, the CSV export, one
 * submission per address, and tenancy.
 */
import { solveFormChallenge, type FormSubmit } from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeTransport } from "../../src/push/index.ts";
import { localFiles, testServer } from "../helpers.ts";
import { feedSettled, json } from "./helpers.ts";

const SECRET = "forms-test-secret-forms-test-secret-0123456789";
// Few bits keep the proof of work fast; core's tests cover the default difficulty.
const BITS = 8;

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server & { db: ReturnType<typeof import("@openodeon/db").createDb> };
let owner: pg.Pool;
let cookie: string;
let orgId: string;
let eventId: string;
let editionId: string;
let formId: string;
let draftId: string;
const cookies: Record<string, string> = {};
const ROLES = ["admin", "editor", "translator", "viewer"];

type Item = Record<string, unknown> & { id: string };
type Body<T> = T & { error?: Record<string, unknown> };

async function call<T = Item>(method: string, path: string, body?: unknown, as = cookie) {
  const res = await s.request(path, {
    method,
    cookie: as,
    ...(body !== undefined ? { json: body } : {}),
  });
  const text = await res.text();
  return { status: res.status, res, body: (text ? JSON.parse(text) : {}) as Body<T> };
}
const get = <T = Item>(path: string, as = cookie) => call<T>("GET", path, undefined, as);
const post = <T = Item>(path: string, body: unknown, as = cookie) =>
  call<T>("POST", path, body, as);
const patch = <T = Item>(path: string, body: unknown, as = cookie) =>
  call<T>("PATCH", path, body, as);

const created = async (path: string, body: unknown) => {
  const r = await post(path, body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};

const FIELDS = [
  { key: "name", type: "text", label: { en: "Your name", fr: "Votre nom" }, required: true },
  { key: "email", type: "email", label: { en: "Email", fr: "E-mail" }, required: true },
  {
    key: "topic",
    type: "select",
    label: { en: "Topic", fr: "Sujet" },
    options: [
      { value: "tickets", label: { en: "Tickets", fr: "Billetterie" } },
      { value: "press", label: { en: "Press" } },
    ],
  },
  { key: "message", type: "textarea", label: { en: "Message" } },
  { key: "news", type: "checkbox", label: { en: "Send me news", fr: "Recevoir les nouvelles" } },
];

const form = (patch: Record<string, unknown> = {}) => ({
  key: "contact",
  name: "Contact",
  fields: FIELDS,
  submitLabel: { en: "Send", fr: "Envoyer" },
  successMessage: { en: "Thank you." },
  consentText: { en: "I accept the [notice](https://f.example/p).", fr: "J'accepte." },
  status: "published",
  ...patch,
});

const ANSWERS = {
  name: "  Ann  ",
  email: "Ann@Example.COM",
  topic: "press",
  message: "Hello there",
  news: "yes",
};

let senders = 0;
/** A new address prefix for each call, so one test never meets another's rate limit. */
const sender = () => `198.${18 + (++senders >> 8)}.${senders & 255}.7`;

async function challengeOf(id: string) {
  const res = await s.request(`/v1/forms/${id}/challenge`);
  return { res, body: await json<{ challenge: string; bits: number }>(res) };
}

async function solve(id = formId): Promise<string> {
  const { body } = await challengeOf(id);
  return (await solveFormChallenge(body.challenge, body.bits))!;
}

interface Send {
  id?: string;
  pow?: string | null;
  data?: Record<string, unknown>;
  consent?: boolean;
  locale?: string;
  source?: FormSubmit["source"];
  ip?: string;
  headers?: Record<string, string>;
}

async function send(o: Send = {}) {
  const id = o.id ?? formId;
  const pow = o.pow === null ? undefined : (o.pow ?? (await solve(id)));
  const res = await s.request(`/v1/forms/${id}/submissions`, {
    method: "POST",
    headers: { "x-forwarded-for": `203.0.113.9, ${o.ip ?? sender()}`, ...o.headers },
    json: {
      data: o.data ?? ANSWERS,
      ...(o.consent === undefined ? { consent: true } : { consent: o.consent }),
      ...(pow === undefined ? {} : { pow }),
      ...(o.locale ? { locale: o.locale } : {}),
      source: o.source ?? "web",
    } satisfies FormSubmit,
  });
  const text = await res.text();
  return { status: res.status, res, body: text ? JSON.parse(text) : null };
}

const rows = async (query: string, values: unknown[] = []) =>
  (await owner.query(query, values)).rows as Record<string, any>[];

const submissionsOf = (id = formId) =>
  rows("SELECT * FROM form_submissions WHERE form_id = $1 ORDER BY created_at, id", [id]);

const notifyJobs = async () =>
  rows(
    `SELECT j.payload FROM graphile_worker._private_jobs j
     JOIN graphile_worker._private_tasks t ON t.id = j.task_id
     WHERE t.identifier = 'forms.notify' ORDER BY j.id`,
  );

beforeAll(async () => {
  const server = await testServer(localFiles(), {
    config: { authSecret: SECRET, forms: { powBits: BITS }, push: { powBits: BITS } },
    pushTransport: fakeTransport(),
  });
  const { createDb } = await import("@openodeon/db");
  s = { ...server, db: createDb(server.pool) };
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@forms.test");
  orgId = await s.createOrg(cookie, "forms-org");
  eventId = (
    await created("/v1/events", {
      name: { en: "Fest" },
      slug: "forms-fest",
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
  for (const role of ROLES) {
    cookies[role] = await s.memberWithRole(`${role}@forms.test`, orgId, role);
  }
  formId = (await created(`/v1/forms?event=${eventId}`, form())).id;
  draftId = (
    await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "draft", name: "Draft", status: "draft" }),
    )
  ).id;
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("a form is content", () => {
  it("is created, read and listed like any content, with its key unique in the event", async () => {
    const got = await get(`/v1/forms/${formId}`);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ key: "contact", name: "Contact", status: "published" });
    expect(got.body.fields).toEqual(FIELDS);
    const list = await get<{ items: Item[] }>(`/v1/forms?event=${eventId}&sort=name`);
    expect(list.body.items.map((f) => f.key)).toEqual(["contact", "draft"]);
    const found = await get<{ items: Item[] }>(`/v1/forms?event=${eventId}&q=draf`);
    expect(found.body.items.map((f) => f.id)).toEqual([draftId]);
    const taken = await post(`/v1/forms?event=${eventId}`, form({ status: "draft" }));
    expect(taken.status).toBe(409);
    expect(taken.body.error).toEqual({ code: "key_taken" });
  });

  it("needs content:write to write and content:publish to publish", async () => {
    for (const role of ["viewer", "translator"]) {
      const r = await post(
        `/v1/forms?event=${eventId}`,
        form({ key: `by-${role}`, status: "draft" }),
        cookies[role],
      );
      expect(r.status, role).toBe(403);
      expect(r.body.error, role).toEqual({ code: "forbidden", permission: "content:write" });
      expect((await get(`/v1/forms/${formId}`, cookies[role])).status, role).toBe(200);
    }
    const mine = await post(
      `/v1/forms?event=${eventId}`,
      form({ key: "by-editor", status: "draft" }),
      cookies.editor,
    );
    expect(mine.status).toBe(201);
    const published = await post(`/v1/forms/${mine.body.id}/publish`, {}, cookies.editor);
    expect(published.body.status).toBe("published");
    const back = await post(`/v1/forms/${mine.body.id}/unpublish`, {}, cookies.editor);
    expect(back.body.status).toBe("draft");
  });
});

describe("the forms feed", () => {
  const feed = async (query = "") => {
    await feedSettled(s.pool);
    const res = await s.request(`/v1/feeds/forms?edition=${editionId}${query}`);
    expect(res.status, await res.clone().text()).toBe(200);
    return json<{
      collection: string;
      upserts: Record<string, any>[];
      tombstones: { id: string }[];
    }>(res);
  };

  it("serves published forms only, flattened to a locale, labels inside fields included", async () => {
    const en = await feed();
    expect(en.collection).toBe("forms");
    expect(en.upserts.map((f) => f.id)).toEqual([formId]);
    expect(en.tombstones.map((t) => t.id)).toContain(draftId);
    const fr = (await feed("&locale=fr")).upserts[0]!;
    expect(fr).toMatchObject({
      id: formId,
      key: "contact",
      name: "Contact",
      submitLabel: "Envoyer",
      // No French text: the event's default locale answers.
      successMessage: "Thank you.",
      consentText: "J'accepte.",
      status: "published",
    });
    expect(fr.fields).toEqual([
      { key: "name", type: "text", label: "Votre nom", required: true },
      { key: "email", type: "email", label: "E-mail", required: true },
      {
        key: "topic",
        type: "select",
        label: "Sujet",
        options: [
          { value: "tickets", label: "Billetterie" },
          { value: "press", label: "Press" },
        ],
      },
      { key: "message", type: "textarea", label: "Message" },
      { key: "news", type: "checkbox", label: "Recevoir les nouvelles" },
    ]);
    expect(en.upserts[0]!.fields[0].label).toBe("Your name");
  });
});

describe("a visitor's post", () => {
  it("is stored as validated, with what is kept of the sender, and enqueues the notification", async () => {
    const before = (await notifyJobs()).length;
    const audit = (await rows("SELECT count(*)::int AS n FROM audit_log"))[0]!.n;
    const r = await send({
      locale: "fr",
      ip: "203.0.113.77",
      headers: { "user-agent": `Mozilla/5.0 ${"x".repeat(400)}` },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    const [row] = (await submissionsOf()).slice(-1);
    expect(row).toMatchObject({
      org_id: orgId,
      event_id: eventId,
      form_id: formId,
      data: {
        name: "Ann",
        email: "Ann@Example.COM",
        topic: "press",
        message: "Hello there",
        news: true,
      },
      emails: ["ann@example.com"],
      consent: true,
      consent_text: "J'accepte.",
      locale: "fr",
      source: "web",
      ip_prefix: "203.0.113.0",
      handled_at: null,
      deleted_at: null,
    });
    expect(row!.user_agent).toHaveLength(300);
    const jobs = await notifyJobs();
    expect(jobs).toHaveLength(before + 1);
    expect(jobs.at(-1)!.payload).toEqual({
      orgId,
      runId: null,
      data: { submissionId: row!.id },
      group: orgId,
    });
    // Not a staff action: nothing in the audit log.
    expect((await rows("SELECT count(*)::int AS n FROM audit_log"))[0]!.n).toBe(audit);
  });

  it("lets 5 posts per form and address prefix through in 10 minutes, then answers 429", async () => {
    const f = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "limited", consentText: undefined }),
    );
    // The same /24, and whatever the client claims in front of the proxy's entry.
    for (let i = 0; i < 5; i++) {
      const r = await send({ id: f.id, ip: `192.0.2.${i + 1}`, pow: "nope" });
      expect(r.status, String(i)).toBe(422);
    }
    const pow = await solve(f.id);
    const r = await send({ id: f.id, ip: "192.0.2.200", pow });
    expect(r.status).toBe(429);
    expect(r.body.error).toMatchObject({ code: "rate_limited" });
    const retry = Number(r.res.headers.get("retry-after"));
    expect(retry).toBeGreaterThan(590);
    expect(retry).toBeLessThanOrEqual(600);
    expect(r.body.error.retryAfter).toBe(retry);
    // Refused before the challenge was looked at: it is still good, from another network.
    expect(
      (await send({ id: f.id, ip: "192.0.3.1", pow, data: { name: "Ann", email: "a@b.co" } }))
        .status,
    ).toBe(204);
    // Another form is not limited by this one.
    expect((await send({ ip: "192.0.2.200" })).status).toBe(204);
  });
});

describe("submissions", () => {
  let f: Item;
  let ids: string[];

  beforeAll(async () => {
    f = await created(`/v1/forms?event=${eventId}`, form({ key: "inbox", consentText: undefined }));
    const people = [
      { name: "Ann", email: "ann@example.com", message: "First" },
      { name: "Bob", email: "bob@example.com", message: "=1+1" },
      { name: "Ann again", email: "ANN@example.com", message: 'A "quoted", line\nand another' },
    ];
    for (const data of people) {
      expect((await send({ id: f.id, data, consent: false })).status).toBe(204);
    }
    ids = (await submissionsOf(f.id)).map((r) => r.id as string);
  });

  const list = async (query = "", as = cookie) =>
    (await get<{ items: Item[] }>(`/v1/form-submissions?form=${f.id}${query}`, as)).body.items;

  it("are deleted and restored by staff, audited without what the visitor wrote", async () => {
    const del = await s.request(`/v1/form-submissions/${ids[2]}`, {
      method: "DELETE",
      cookie: cookies.editor,
    });
    expect(del.status).toBe(204);
    expect((await list()).map((i) => i.id)).toEqual([ids[0], ids[1]]);
    expect((await list("&deleted=true")).map((i) => i.id)).toEqual([ids[2]]);
    expect((await get(`/v1/form-submissions/${ids[2]}`)).status).toBe(404);
    const back = await post(`/v1/form-submissions/${ids[2]}/restore`, {}, cookies.editor);
    expect(back.status).toBe(200);
    expect((await list()).map((i) => i.id)).toEqual(ids);
    const log = await rows(
      `SELECT action, summary FROM audit_log WHERE entity_type = 'form_submission'
       AND entity_id = ANY($1) ORDER BY created_at, id`,
      [ids],
    );
    expect(log.map((e) => e.action)).toEqual(["form_submission.delete", "form_submission.restore"]);
    expect(JSON.stringify(log)).not.toMatch(/Ann|example\.com|quoted/);
  });

  it("export as CSV: the form's fields in order, older keys after, formulas defused", async () => {
    // The form loses a field and gains one: the removed one stays in older rows.
    await patch(`/v1/forms/${f.id}`, {
      fields: [FIELDS[1], FIELDS[0], { key: "phone", type: "text", label: { en: "Phone" } }],
    });
    await send({
      id: f.id,
      data: { name: "@Cy", email: "cy@example.com", phone: "+33 1 23" },
      consent: false,
      locale: "fr",
      source: "link",
    });
    const res = await s.request(`/v1/form-submissions/export?form=${f.id}`, {
      cookie: cookies.editor,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="inbox-submissions.csv"',
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    // A byte order mark, so spreadsheets read the file as UTF-8.
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    const lines = text.split("\r\n");
    expect(lines[0]).toBe(
      "createdAt,locale,source,email,name,phone,message,news,topic,consent,handledAt",
    );
    const at = (await submissionsOf(f.id)).map((r) => (r.created_at as Date).toISOString());
    expect(lines[1]!.startsWith(`${at[0]!.slice(0, 19)}`)).toBe(true);
    expect(lines[1]!.replace(/^[^,]+/, "")).toBe(",en,web,ann@example.com,Ann,,First,false,,,");
    expect(lines[2]!.replace(/^[^,]+/, "")).toBe(",en,web,bob@example.com,Bob,,'=1+1,false,,,");
    expect(text).toContain(
      ',ANN@example.com,Ann again,,"A ""quoted"", line\nand another",false,,,',
    );
    expect(text).toContain(",fr,link,cy@example.com,'@Cy,'+33 1 23,,,,,\r\n");
    expect(text.endsWith("\r\n")).toBe(true);
    // one audit log entry, with the count and no value.
    const log = await rows(
      `SELECT entity_type, entity_id, summary, actor_user_id FROM audit_log
       WHERE action = 'form_submission.export'`,
    );
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      entity_type: "form_submission",
      entity_id: null,
      summary: { formId: f.id, count: 4 },
    });
    expect(log[0]!.actor_user_id).not.toBeNull();
  });
});

describe("a closed form", () => {
  const open = (patch: Record<string, unknown>) =>
    created(`/v1/forms?event=${eventId}`, form({ consentText: undefined, ...patch }));

  it("with onePerEmail, refuses an address a live submission of the form holds", async () => {
    const f = await open({
      key: "once",
      onePerEmail: true,
      fields: [
        FIELDS[0],
        { key: "backup", type: "email", label: { en: "Backup address" } },
        FIELDS[1],
      ],
    });
    const data = { name: "Ann", email: "ann@example.com" };
    expect((await send({ id: f.id, data, consent: false })).status).toBe(204);
    const again = await send({ id: f.id, data: { ...data, email: " ANN@Example.com " } });
    expect(again.status).toBe(422);
    expect(again.body.error).toEqual({
      code: "invalid_submission",
      fields: [{ key: "email", code: "duplicate" }],
    });
    // The first email field that holds a known address is the one named.
    const backup = await send({
      id: f.id,
      data: { name: "Bob", backup: "ann@example.com", email: "bob@example.com" },
    });
    expect(backup.body.error.fields).toEqual([{ key: "backup", code: "duplicate" }]);
    expect(await submissionsOf(f.id)).toHaveLength(1);
    // Another address, and the same one on another form, are taken.
    const other = { name: "Bob", email: "bob@example.com" };
    expect((await send({ id: f.id, data: other, consent: false })).status).toBe(204);
    expect((await send({ data })).status).toBe(204);
    // A deleted submission frees its address.
    const [first] = await submissionsOf(f.id);
    await s.request(`/v1/form-submissions/${first!.id}`, { method: "DELETE", cookie });
    expect((await send({ id: f.id, data, consent: false })).status).toBe(204);
    // Without the option the same address posts as often as it likes.
    await patch(`/v1/forms/${f.id}`, { onePerEmail: null });
    expect((await send({ id: f.id, data, consent: false })).status).toBe(204);
  });
});

describe("tenancy", () => {
  it("keeps forms, settings, submissions and spent challenges inside their organization", async () => {
    const other = await s.signIn("owner@other-forms.test");
    const otherOrg = await s.createOrg(other, "other-forms-org");
    const submission = (await submissionsOf())[0]!.id as string;
    for (const path of [
      `/v1/forms/${formId}`,
      `/v1/form-settings/${formId}`,
      `/v1/form-submissions/${submission}`,
      `/v1/form-submissions/export?form=${formId}`,
      `/v1/forms/${formId}/link`,
      `/v1/forms/${formId}/usage`,
      `/v1/forms/${formId}/summary`,
      `/v1/forms/${formId}/summary?from=2025-07-01&to=2025-07-05`,
    ]) {
      expect((await get(path, other)).status, path).toBe(404);
    }
    // Another organization's event has no forms to count, whatever it holds for its own.
    const counts = `/v1/form-submissions/counts?event=${eventId}`;
    expect((await get<{ items: Item[] }>(counts)).body.items.length).toBeGreaterThan(0);
    expect(await get(counts, other)).toMatchObject({ status: 200, body: { items: [] } });
    const mine = await get<{ items: Item[] }>("/v1/form-submissions?limit=500", other);
    expect(mine.body.items).toEqual([]);
    expect((await get<{ items: Item[] }>(`/v1/forms?event=${eventId}`, other)).body.items).toEqual(
      [],
    );
    const tables = ["forms", "form_settings", "form_submissions", "form_challenges"];
    for (const table of tables) {
      const count = (tx: Parameters<Parameters<typeof withOrg>[2]>[0]) =>
        tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM ${sql.raw(table)}`);
      expect((await withOrg(s.db, otherOrg, count)).rows[0]!.n, table).toBe(0);
      expect((await withOrg(s.db, orgId, count)).rows[0]!.n, table).toBeGreaterThan(0);
      // Without an organization the server's role sees nothing at all.
      expect((await s.pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, table).toBe(
        0,
      );
    }
    // The public lookup gives an organization id and nothing else, to the server's role.
    const lookup = await s.pool.query("SELECT * FROM odeon_public_form($1)", [formId]);
    expect(lookup.rows).toEqual([{ org_id: orgId }]);
    // A row cannot be written into another organization.
    await expect(
      withOrg(s.db, otherOrg, (tx) =>
        tx.execute(sql`INSERT INTO form_challenges (org_id, nonce, expires_at)
          VALUES (${orgId}, 'forged', now())`),
      ),
    ).rejects.toThrow();
  });
});
