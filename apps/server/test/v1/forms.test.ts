/**
 * Website forms through the API: the form as content with its feed, the private settings
 * and submissions with their permissions, the public submit path with every check in its order,
 * the notification, the export, the purge of the trash and the cleanup of spent challenges.
 */
import {
  createFormsService,
  formNotification,
  purgeDeletedFormSubmissions,
  solveFormChallenge,
  type FormSubmit,
} from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import { FORM_TRASH_DAYS } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  formsCleanupTask,
  formsNotifyTask,
  formsPurgeTask,
  notificationMail,
} from "../../src/jobs/tasks/forms.ts";
import { startWorker } from "../../src/jobs/index.ts";
import { fakeTransport } from "../../src/push/index.ts";
import type { MailMessage } from "../../src/mail.ts";
import { localFiles, testServer } from "../helpers.ts";
import type { TaskDeps } from "../../src/jobs/task.ts";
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

const jobContext = (logs: Record<string, unknown>[] = s.logs) => ({
  log: s.log,
  deps: s.container.taskDeps,
  jobs: s.jobs,
  job: { id: "1", attempts: 1, maxAttempts: 1 },
  signal: new AbortController().signal,
  logs,
});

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

  it("refuses fields the schema refuses", async () => {
    const bad = async (fields: unknown) =>
      (await post(`/v1/forms?event=${eventId}`, form({ key: "bad", status: "draft", fields })))
        .status;
    expect(await bad([{ key: "_hp", type: "text", label: { en: "x" } }])).toBe(400);
    expect(await bad([{ key: "a", type: "file", label: { en: "x" } }])).toBe(400);
    expect(await bad([FIELDS[0], FIELDS[0]])).toBe(400);
    expect(await bad([{ key: "a", type: "select", label: { en: "x" } }])).toBe(400);
    expect(await bad([{ key: "a", type: "text", label: { en: "x" }, min: 1 }])).toBe(400);
    expect(await bad([{ key: "a", type: "info", label: { en: "x" }, required: true }])).toBe(400);
    expect(
      await bad([
        { key: "a", type: "text", label: { en: "x" }, showIf: { field: "b", in: ["x"] } },
      ]),
    ).toBe(400);
    const button = await post(
      `/v1/forms?event=${eventId}`,
      form({ key: "bad", status: "draft", successButtonUrl: "/tickets" }),
    );
    expect(button.status).toBe(400);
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

  it("lets a translator write labels outside the default locale, inside fields too", async () => {
    const fields = structuredClone(FIELDS) as Record<string, any>[];
    fields[3]!.label.fr = "Votre message";
    fields[2]!.options[1].label.fr = "Presse";
    const ok = await patch(
      `/v1/forms/${draftId}`,
      { fields, successMessage: { en: "Thank you.", fr: "Merci." } },
      cookies.translator,
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    fields[3]!.label.en = "Your message";
    const source = await patch(`/v1/forms/${draftId}`, { fields }, cookies.translator);
    expect(source.status).toBe(403);
    fields[3]!.label.en = "Message";
    fields[3]!.required = true;
    const other = await patch(`/v1/forms/${draftId}`, { fields }, cookies.translator);
    expect(other.status).toBe(403);
    expect((await patch(`/v1/forms/${draftId}`, { name: "X" }, cookies.translator)).status).toBe(
      403,
    );
  });

  it("has translation units for its texts and for the labels inside its fields", async () => {
    const units = await get<{ items: { id: string; source: string; target: string | null }[] }>(
      `/v1/translations/units?event=${eventId}&locale=fr&entityType=form&entity=${formId}`,
    );
    expect(units.status).toBe(200);
    const items = units.body.items.map((u) => [u.id, u.source, u.target]);
    // Labels of fields and options are units of their own, named by key and value.
    expect(items).toContainEqual([
      `form:${formId}:fields:topic:options:tickets:label`,
      "Tickets",
      "Billetterie",
    ]);
    expect(items).toContainEqual([`form:${formId}:fields:message:label`, "Message", null]);
    expect(items.filter(([id]) => !id!.includes(":fields:"))).toEqual([
      [`form:${formId}:submitLabel`, "Send", "Envoyer"],
      [`form:${formId}:successMessage`, "Thank you.", null],
      [`form:${formId}:consentText`, "I accept the [notice](https://f.example/p).", "J'accepte."],
    ]);
  });
  it("has translation units for its title and intro", async () => {
    const titled = await created(
      `/v1/forms?event=${eventId}`,
      form({
        key: "titled",
        name: "Titled",
        status: "draft",
        title: { en: "Write to us", fr: "Écrivez-nous" },
        intro: { en: "We read *everything*." },
      }),
    );
    const units = await get<{ items: { id: string; source: string; target: string | null }[] }>(
      `/v1/translations/units?event=${eventId}&locale=fr&entityType=form&entity=${titled.id}`,
    );
    const items = units.body.items.map((u) => [u.id, u.source, u.target]);
    expect(items).toContainEqual([`form:${titled.id}:title`, "Write to us", "Écrivez-nous"]);
    expect(items).toContainEqual([`form:${titled.id}:intro`, "We read *everything*.", null]);
    await s.request(`/v1/forms/${titled.id}`, { method: "DELETE", cookie });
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

  it("drops a form that is unpublished and brings it back when published again", async () => {
    const f = await created(`/v1/forms?event=${eventId}`, form({ key: "comes-and-goes" }));
    expect((await feed()).upserts.map((u) => u.id)).toContain(f.id);
    await post(`/v1/forms/${f.id}/unpublish`, {});
    const hidden = await feed();
    expect(hidden.upserts.map((u) => u.id)).not.toContain(f.id);
    expect(hidden.tombstones.map((t) => t.id)).toContain(f.id);
    await post(`/v1/forms/${f.id}/publish`, {});
    expect((await feed()).upserts.map((u) => u.id)).toContain(f.id);
    await s.request(`/v1/forms/${f.id}`, { method: "DELETE", cookie });
    expect((await feed()).tombstones.map((t) => t.id)).toContain(f.id);
  });

  it("serves a label no enabled locale holds as the field's key", async () => {
    const f = await created(
      `/v1/forms?event=${eventId}`,
      form({
        key: "german-only",
        consentText: undefined,
        fields: [
          {
            key: "city",
            type: "select",
            label: { de: "Stadt" },
            options: [{ value: "berlin", label: { de: "Berlin" } }],
          },
        ],
      }),
    );
    const item = (await feed()).upserts.find((u) => u.id === f.id)!;
    expect(item.fields).toEqual([
      {
        key: "city",
        type: "select",
        label: "city",
        options: [{ value: "berlin", label: "berlin" }],
      },
    ]);
    await s.request(`/v1/forms/${f.id}`, { method: "DELETE", cookie });
  });
});

describe("a form's settings", () => {
  it("are made with the form, under its id, in the event's default locale", async () => {
    const r = await get(`/v1/form-settings/${formId}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      id: formId,
      formId,
      eventId,
      notifyEmails: [],
      mailLocale: "en",
    });
  });

  it("are read with forms:read and changed with forms:write: owners, admins and editors", async () => {
    for (const role of ["admin", "editor"]) {
      expect((await get(`/v1/form-settings/${draftId}`, cookies[role])).status, role).toBe(200);
      const u = await patch(
        `/v1/form-settings/${draftId}`,
        { notifyEmails: [` ${role}@Festival.Example `] },
        cookies[role],
      );
      expect(u.status, JSON.stringify(u.body)).toBe(200);
      expect(u.body).toMatchObject({ notifyEmails: [`${role}@festival.example`] });
    }
    for (const role of ["viewer", "translator"]) {
      const r = await get(`/v1/form-settings/${draftId}`, cookies[role]);
      expect(r.status, role).toBe(403);
      expect(r.body.error, role).toEqual({ code: "forbidden", permission: "forms:read" });
      const w = await patch(`/v1/form-settings/${draftId}`, { mailLocale: "fr" }, cookies[role]);
      expect(w.status, role).toBe(403);
      expect(w.body.error, role).toEqual({ code: "forbidden", permission: "forms:write" });
    }
  });

  it("hold at most 10 addresses, and belong to one form for good", async () => {
    const many = Array.from({ length: 11 }, (_, i) => `a${i}@festival.example`);
    expect((await patch(`/v1/form-settings/${draftId}`, { notifyEmails: many })).status).toBe(400);
    expect((await patch(`/v1/form-settings/${draftId}`, { notifyEmails: ["nope"] })).status).toBe(
      400,
    );
    // The form is not among what an update takes: naming another one changes nothing.
    const moved = await patch(`/v1/form-settings/${draftId}`, { formId });
    expect(moved.body).toMatchObject({ id: draftId, formId: draftId });
  });

  it("have no list, no create and no delete", async () => {
    expect((await get("/v1/form-settings")).status).toBe(404);
    expect((await post("/v1/form-settings", { eventId, formId, mailLocale: "en" })).status).toBe(
      404,
    );
    const del = await s.request(`/v1/form-settings/${formId}`, { method: "DELETE", cookie });
    expect(del.status).toBe(404);
  });

  it("never reach the feed or the snapshot", async () => {
    await patch(`/v1/form-settings/${formId}`, { notifyEmails: ["team-zzleak@festival.example"] });
    await feedSettled(s.pool);
    for (const locale of ["en", "fr"]) {
      const feed = await s.request(`/v1/feeds/forms?edition=${editionId}&locale=${locale}`);
      const text = await feed.text();
      expect(text).toContain(formId);
      expect(text).not.toMatch(/zzleak|notifyEmails|mailLocale/i);
    }
    const pointer = await s.request("/v1/snapshots/current?slug=forms-fest");
    expect(pointer.status).toBe(200);
    const { name } = await json<{ name: string }>(pointer);
    const snapshot = await (await s.request(`/v1/snapshots/${name}`)).text();
    expect(snapshot).not.toMatch(/zzleak|notifyEmails/i);
  });
});

describe("a challenge", () => {
  it("is issued for a public form only, and never cached", async () => {
    const { res, body } = await challengeOf(formId);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.bits).toBe(BITS);
    expect(body.challenge.split(".")).toHaveLength(5);
    expect(body.challenge.startsWith(`${formId}.`)).toBe(true);
    for (const id of [draftId, crypto.randomUUID(), "nope"]) {
      const r = await s.request(`/v1/forms/${id}/challenge`);
      expect(r.status, id).toBe(404);
      expect(await r.json()).toEqual({ error: { code: "form_not_found" } });
    }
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

  it("stores no consent for a form that asks for none, and the default locale for an unknown one", async () => {
    const f = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "plain", consentText: undefined }),
    );
    const r = await send({ id: f.id, consent: false, locale: "de", headers: {} });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    const [row] = await submissionsOf(f.id);
    expect(row).toMatchObject({ consent: null, consent_text: null, locale: "en" });
    // An IPv6 sender is cut to /48.
    await send({ id: f.id, consent: false, ip: "2001:db8:abcd:12::1" });
    expect((await submissionsOf(f.id)).at(-1)!.ip_prefix).toBe("2001:db8:abcd::");
  });

  it("answers 404 form_not_found first: a draft, a deleted or an unknown form", async () => {
    const gone = await created(`/v1/forms?event=${eventId}`, form({ key: "gone" }));
    const pow = await solve(gone.id);
    await s.request(`/v1/forms/${gone.id}`, { method: "DELETE", cookie });
    for (const id of [draftId, gone.id, crypto.randomUUID(), "nope"]) {
      const r = await send({ id, pow });
      expect(r.status, id).toBe(404);
      expect(r.body).toEqual({ error: { code: "form_not_found" } });
    }
    // Before the body is looked at.
    const big = await s.request(`/v1/forms/${draftId}/submissions`, {
      method: "POST",
      json: { data: { message: "x".repeat(70_000) } },
    });
    expect(big.status).toBe(404);
  });

  it("answers 413 for a body over 64 KB", async () => {
    const before = (await submissionsOf()).length;
    const r = await send({ pow: "x", data: { ...ANSWERS, message: "x".repeat(70_000) } });
    expect(r.status).toBe(413);
    expect(r.body).toEqual({ error: { code: "payload_too_large" } });
    expect(await submissionsOf()).toHaveLength(before);
  });

  it("answers 400 for a body that is not a submission", async () => {
    const r = await s.request(`/v1/forms/${formId}/submissions`, {
      method: "POST",
      json: { data: "nope", source: "web" },
    });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: { code: "invalid_body", field: "data" } });
    // Where it was sent from is required, and one of web, link and app.
    for (const source of [undefined, "email"]) {
      const bad = await s.request(`/v1/forms/${formId}/submissions`, {
        method: "POST",
        json: { data: ANSWERS, consent: true, ...(source ? { source } : {}) },
      });
      expect(bad.status, String(source)).toBe(400);
      expect(await bad.json()).toMatchObject({ error: { code: "invalid_body", field: "source" } });
    }
  });

  it("answers 422 challenge_invalid without a solved challenge of this form", async () => {
    const before = (await submissionsOf()).length;
    const other = await created(`/v1/forms?event=${eventId}`, form({ key: "other" }));
    const { body } = await challengeOf(formId);
    for (const pow of [null, "nope", `${body.challenge}:x`, await solve(other.id)]) {
      const r = await send({ pow });
      expect(r.status, String(pow)).toBe(422);
      expect(r.body).toEqual({ error: { code: "challenge_invalid" } });
    }
    expect(await submissionsOf()).toHaveLength(before);
  });

  it("accepts a challenge once", async () => {
    const pow = await solve();
    expect((await send({ pow })).status).toBe(204);
    const again = await send({ pow });
    expect(again.status).toBe(422);
    expect(again.body).toEqual({ error: { code: "challenge_invalid" } });
    const nonce = pow.split(".")[2];
    const spent = await rows("SELECT org_id, expires_at FROM form_challenges WHERE nonce = $1", [
      nonce,
    ]);
    expect(spent).toHaveLength(1);
    expect(spent[0]!.org_id).toBe(orgId);
    // Kept until the challenge would be refused for its age: 20 minutes and the clock skew.
    const left = new Date(spent[0]!.expires_at).getTime() - Date.now();
    expect(left).toBeGreaterThan(20 * 60_000);
    expect(left).toBeLessThanOrEqual(21 * 60_000);
  });

  it("refuses a replay on another server process", async () => {
    // Two processes share the secret and the database, and nothing in memory.
    const [a, b] = [1, 2].map(() => createFormsService(s.db, { secret: SECRET, bits: BITS }));
    const found = await a!.find(formId);
    const { challenge, bits } = await a!.challenge(formId);
    const pow = (await solveFormChallenge(challenge, bits))!;
    const input: FormSubmit = { data: ANSWERS, consent: true, pow, source: "web" };
    const who = { address: "192.0.2.1", userAgent: null };
    await expect(b!.submit(found, input, who)).resolves.toMatchObject({ id: expect.any(String) });
    await expect(a!.submit(found, input, who)).rejects.toMatchObject({ code: "challenge_invalid" });
    await expect(b!.submit(found, input, who)).rejects.toMatchObject({ code: "challenge_invalid" });
  });

  it("answers 422 invalid_submission with every failing field and its code", async () => {
    const before = (await submissionsOf()).length;
    const r = await send({
      data: { email: "nope", topic: "other", message: "x".repeat(5001), extra: "ignored" },
      consent: false,
    });
    expect(r.status).toBe(422);
    expect(r.body).toEqual({
      error: {
        code: "invalid_submission",
        fields: [
          { key: "name", code: "required" },
          { key: "email", code: "email" },
          { key: "topic", code: "option" },
          { key: "message", code: "too_long" },
          { key: "_consent", code: "consent" },
        ],
      },
    });
    expect(await submissionsOf()).toHaveLength(before);
    // Consent is the visitor's to give: the box of the form data does not stand in for it.
    const unticked = await send({ data: { ...ANSWERS, _consent: "yes" }, consent: false });
    expect(unticked.body.error.fields).toEqual([{ key: "_consent", code: "consent" }]);
  });

  it("validates against the form as it is now", async () => {
    const f = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "changing", consentText: undefined, fields: [FIELDS[0]] }),
    );
    expect((await send({ id: f.id, data: { name: "Ann" } })).status).toBe(204);
    await patch(`/v1/forms/${f.id}`, { fields: [FIELDS[0], FIELDS[1]] });
    const r = await send({ id: f.id, data: { name: "Ann" } });
    expect(r.body.error.fields).toEqual([{ key: "email", code: "required" }]);
  });

  it("reads the address behind the trusted proxies, the rightmost that is not one of them", async () => {
    const f = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "proxied", consentText: undefined }),
    );
    const data = { name: "Ann", email: "a@b.co" };
    // The site's own hop is private, so the visitor is the address before it; what a client
    // wrote in front of that is not believed.
    const headers = { "x-forwarded-for": "198.51.100.1, 203.0.113.80, 10.1.2.3" };
    expect((await send({ id: f.id, data, headers })).status).toBe(204);
    expect((await submissionsOf(f.id)).at(-1)!.ip_prefix).toBe("203.0.113.0");
  });

  it("stores no prefix for a post without an address, and counts those posts together", async () => {
    const f = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "nameless", consentText: undefined }),
    );
    const data = { name: "Ann", email: "a@b.co" };
    // Nothing names the sender: no connection in tests, and no usable X-Forwarded-For.
    const headers = { "x-forwarded-for": "unknown" };
    expect((await send({ id: f.id, data, headers })).status).toBe(204);
    expect((await submissionsOf(f.id)).at(-1)!.ip_prefix).toBeNull();
    for (let i = 0; i < 4; i++) {
      expect((await send({ id: f.id, headers, pow: "nope" })).status, String(i)).toBe(422);
    }
    // The sixth in the window is refused, like six posts from one network.
    expect((await send({ id: f.id, data, headers })).status).toBe(429);
    // A post with an address is counted apart.
    expect((await send({ id: f.id, data })).status).toBe(204);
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

  it("are read by owners, admins and editors: an editor holds forms:read", async () => {
    for (const role of ["admin", "editor"]) {
      const items = await list("", cookies[role]);
      expect(
        items.map((i) => i.id),
        role,
      ).toEqual(ids);
      const one = await get(`/v1/form-submissions/${ids[0]}`, cookies[role]);
      expect(one.status, role).toBe(200);
      expect(one.body).toMatchObject({
        formId: f.id,
        eventId,
        data: { name: "Ann", email: "ann@example.com", message: "First" },
        emails: ["ann@example.com"],
        locale: "en",
      });
      expect(one.body).not.toHaveProperty("consent");
    }
    const me = await get<{ permissions: string[] }>("/v1/me", cookies.editor);
    expect(me.body.permissions).toEqual(expect.arrayContaining(["forms:read", "forms:write"]));
  });

  it("are closed to everyone else", async () => {
    for (const role of ["viewer", "translator"]) {
      for (const path of [
        `/v1/form-submissions?form=${f.id}`,
        `/v1/form-submissions/${ids[0]}`,
        `/v1/form-submissions/export?form=${f.id}`,
      ]) {
        const r = await get(path, cookies[role]);
        expect(r.status, `${role} ${path}`).toBe(403);
        expect(r.body.error, `${role} ${path}`).toEqual({
          code: "forbidden",
          permission: "forms:read",
        });
      }
      const w = await patch(`/v1/form-submissions/${ids[0]}`, { handledAt: null }, cookies[role]);
      expect(w.body.error, role).toEqual({ code: "forbidden", permission: "forms:write" });
      const d = await s.request(`/v1/form-submissions/${ids[0]}`, {
        method: "DELETE",
        cookie: cookies[role],
      });
      expect(d.status, role).toBe(403);
    }
    const anonymous = await s.request(`/v1/form-submissions?form=${f.id}`);
    expect(anonymous.status).toBe(401);
  });

  it("filter by form, source, handled, email and time", async () => {
    expect((await list("&source=web")).map((i) => i.id)).toEqual(ids);
    expect(await list("&source=app")).toEqual([]);
    expect((await get(`/v1/form-submissions?form=${f.id}&source=email`)).status).toBe(400);
    expect((await list("&email=Ann@Example.com")).map((i) => i.id)).toEqual([ids[0], ids[2]]);
    expect(await list("&email=nobody@example.com")).toEqual([]);
    // Exact addresses of email fields only: no free text.
    expect(await list("&email=First")).toEqual([]);
    const handled = await patch(
      `/v1/form-submissions/${ids[1]}`,
      { handledAt: "2027-07-01T10:00:00Z" },
      cookies.editor,
    );
    expect(handled.status, JSON.stringify(handled.body)).toBe(200);
    expect(handled.body.handledAt).toBe("2027-07-01T10:00:00Z");
    expect((await list("&handled=true")).map((i) => i.id)).toEqual([ids[1]]);
    expect((await list("&handled=false")).map((i) => i.id)).toEqual([ids[0], ids[2]]);
    const second = (await get(`/v1/form-submissions/${ids[1]}`)).body.createdAt as string;
    expect((await list(`&from=${second}`)).map((i) => i.id)).toEqual([ids[1], ids[2]]);
    expect((await list(`&to=${second}`)).map((i) => i.id)).toEqual([ids[0]]);
    expect(await list("&from=yesterday")).toEqual([]);
    expect((await list("&sort=-createdAt&limit=1")).map((i) => i.id)).toEqual([ids[2]]);
    const all = await get<{ items: Item[] }>(`/v1/form-submissions?event=${eventId}&limit=500`);
    expect(all.body.items.length).toBeGreaterThan(3);
    expect((await get(`/v1/form-submissions?form=${f.id}&handled=maybe`)).status).toBe(400);
  });

  it("let staff set handledAt, a note and tags and nothing else, and are never created through the API", async () => {
    // Only these three are among what an update takes: the rest stays as the visitor sent it.
    const before = (await get(`/v1/form-submissions/${ids[0]}`)).body;
    const r = await patch(`/v1/form-submissions/${ids[0]}`, {
      data: { name: "Changed" },
      emails: ["changed@example.com"],
      locale: "fr",
      ipPrefix: "10.0.0.0",
      userAgent: "changed",
      consent: true,
      consentText: "changed",
      formId,
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual(before);
    const cleared = await patch(`/v1/form-submissions/${ids[1]}`, { handledAt: null });
    expect(cleared.body).not.toHaveProperty("handledAt");
    const noted = await patch(
      `/v1/form-submissions/${ids[1]}`,
      { note: "Called back, 100% sure", tags: ["vip", "press_2027"] },
      cookies.editor,
    );
    expect(noted.status, JSON.stringify(noted.body)).toBe(200);
    expect(noted.body).toMatchObject({
      note: "Called back, 100% sure",
      tags: ["vip", "press_2027"],
      data: { name: "Bob" },
    });
    expect((await get(`/v1/form-submissions/${ids[1]}`)).body).toEqual(noted.body);
    for (const bad of [
      { note: "x".repeat(2001) },
      { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) },
      { tags: ["a", "a"] },
      { tags: ["x".repeat(41)] },
      { tags: [""] },
    ]) {
      expect((await patch(`/v1/form-submissions/${ids[1]}`, bad)).status).toBe(400);
    }
    const emptied = await patch(`/v1/form-submissions/${ids[1]}`, { note: null, tags: [] });
    expect(emptied.status).toBe(200);
    expect(emptied.body).not.toHaveProperty("note");
    expect(emptied.body).not.toHaveProperty("tags");
    await patch(`/v1/form-submissions/${ids[1]}`, {
      note: "Called back, 100% sure",
      tags: ["vip", "press_2027"],
    });
    await patch(`/v1/form-submissions/${ids[2]}`, { tags: ["vip"] });
    const make = await post("/v1/form-submissions", { eventId, formId: f.id, data: {} });
    expect(make.status).toBe(404);
    expect((await post("/v1/form-submissions/bulk", { items: [] })).status).toBe(404);
  });

  it("filter by free text over the answers and the note, and by tag", async () => {
    const found = async (query: string) => (await list(query)).map((i) => i.id);
    // Anywhere in an answer, whatever the case.
    expect(await found("&q=fir")).toEqual([ids[0]]);
    expect(await found("&q=ANN")).toEqual([ids[0], ids[2]]);
    expect(await found(`&q=${encodeURIComponent('"quoted", line')}`)).toEqual([ids[2]]);
    // The note too, and never a field's key.
    expect(await found("&q=called%20back")).toEqual([ids[1]]);
    expect(await found("&q=message")).toEqual([]);
    expect(await found("&q=email")).toEqual([]);
    // `%` and `_` are the characters themselves.
    expect(await found(`&q=${encodeURIComponent("100%")}`)).toEqual([ids[1]]);
    expect(await found(`&q=${encodeURIComponent("%")}`)).toEqual([ids[1]]);
    expect(await found("&q=_")).toEqual([]);
    expect(await found(`&q=${encodeURIComponent("\\")}`)).toEqual([]);
    expect(await found(`&q=${encodeURIComponent("1+1")}`)).toEqual([ids[1]]);
    // A checkbox's answer is no text: every row here holds `news: false`.
    expect(await found("&q=false")).toEqual([]);
    expect(await found("&q=true")).toEqual([]);
    expect(await found("&q=nothing-like-it")).toEqual([]);
    expect(await found("&q=")).toEqual(ids);
    expect(await found("&q=%20")).toEqual(ids);
    expect(await found("&q=ann&handled=false&sort=-createdAt")).toEqual([ids[2], ids[0]]);
    const long = await get(`/v1/form-submissions?form=${f.id}&q=${"x".repeat(101)}`);
    expect(long.status).toBe(400);
    expect(long.body.error).toEqual({ code: "invalid_query", field: "q" });
    expect(await found(`&q=${"x".repeat(100)}`)).toEqual([]);
    // A tag, exactly.
    expect(await found("&tag=vip")).toEqual([ids[1], ids[2]]);
    expect(await found("&tag=press_2027")).toEqual([ids[1]]);
    expect(await found("&tag=VIP")).toEqual([]);
    expect(await found("&tag=vi")).toEqual([]);
    expect(await found("&tag=vip&q=bob")).toEqual([ids[1]]);
  });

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
    expect(log.map((e) => e.action)).toEqual([
      "form_submission.update",
      "form_submission.update",
      "form_submission.update",
      "form_submission.update",
      "form_submission.update",
      "form_submission.update",
      "form_submission.delete",
      "form_submission.restore",
    ]);
    expect(JSON.stringify(log)).not.toMatch(/Ann|example\.com|quoted/);
    expect(Object.keys(log[0]!.summary.changes)).toEqual(["handledAt"]);
  });

  it("stay when their form is deleted", async () => {
    const g = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "short-lived", consentText: undefined }),
    );
    await send({ id: g.id, data: { name: "Ann", email: "ann@example.com" }, consent: false });
    await s.request(`/v1/forms/${g.id}`, { method: "DELETE", cookie });
    const kept = await get<{ items: Item[] }>(`/v1/form-submissions?form=${g.id}`);
    expect(kept.body.items).toHaveLength(1);
  });

  it("hold a note and tags as the schema has them, in the database too", async () => {
    const g = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "noted", consentText: undefined }),
    );
    await send({ id: g.id, data: { name: "Ann", email: "ann@example.com" }, consent: false });
    const [row] = await submissionsOf(g.id);
    const path = `/v1/form-submissions/${row!.id}`;
    // A note is stored trimmed; one of whitespace alone is no note, and null removes it.
    expect((await patch(path, { note: "  Called back \n" })).body.note).toBe("Called back");
    const blank = await patch(path, { note: " \n\t " });
    expect(blank.status).toBe(400);
    expect(blank.body.error).toEqual({ code: "invalid_body", field: "note" });
    expect((await get(path)).body.note).toBe("Called back");
    expect((await patch(path, { note: null })).body.note).toBeUndefined();
    // The table refuses what the schema refuses, whoever writes the row.
    const write = (column: string, value: unknown) =>
      owner
        .query(`UPDATE form_submissions SET ${column} = $2 WHERE id = $1`, [row!.id, value])
        .then(
          () => "written",
          (err: { constraint?: string }) => err.constraint,
        );
    expect(await write("tags", ["vip", "x".repeat(40)])).toBe("written");
    for (const tags of [
      ["x".repeat(41)],
      ["vip", ""],
      ["vip", "  "],
      ["vip", "vip"],
      ["vip", null],
      Array.from({ length: 11 }, (_, i) => `t${i}`),
    ]) {
      expect(await write("tags", tags), JSON.stringify(tags)).toBe("form_submissions_tags_check");
    }
    expect(await write("note", "x".repeat(2000))).toBe("written");
    for (const note of ["", " \n ", "x".repeat(2001)]) {
      expect(await write("note", note), JSON.stringify(note)).toBe("form_submissions_note_check");
    }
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

  it("export nothing deleted, and refuse a form that is not theirs to name", async () => {
    await s.request(`/v1/form-submissions/${ids[0]}`, { method: "DELETE", cookie });
    const text = await (
      await s.request(`/v1/form-submissions/export?form=${f.id}`, { cookie })
    ).text();
    expect(text).not.toContain("First");
    expect(text.trim().split("\r\n")).toHaveLength(4);
    expect((await get("/v1/form-submissions/export")).status).toBe(400);
    expect((await get(`/v1/form-submissions/export?form=${crypto.randomUUID()}`)).status).toBe(404);
    expect((await get("/v1/form-submissions/export?form=nope")).status).toBe(404);
  });
});

describe("the field types", () => {
  const option = (value: string) => ({ value, label: { en: value } });
  const RICH = [
    { key: "name", type: "text", label: { en: "Name" }, required: true },
    { key: "phone", type: "phone", label: { en: "Phone" } },
    { key: "shifts", type: "step", label: { en: "Your shifts" } },
    {
      key: "days",
      type: "multiselect",
      label: { en: "Days", fr: "Jours" },
      required: true,
      options: [option("fri"), option("sat"), option("sun")],
    },
    {
      key: "team",
      type: "select",
      display: "radio",
      label: { en: "Team" },
      options: [option("bar"), option("other")],
    },
    {
      key: "which",
      type: "text",
      label: { en: "Which team?" },
      required: true,
      showIf: { field: "team", in: ["other"] },
    },
    { key: "hours", type: "number", label: { en: "Hours" }, min: 1, max: 12 },
    { key: "arrival", type: "date", label: { en: "Arrival" } },
    { key: "thanks", type: "info", label: { en: "Thank you" }, help: { en: "See you there." } },
    { key: "driver", type: "checkbox", label: { en: "I drive" } },
    {
      key: "car",
      type: "step",
      label: { en: "Your car" },
      showIf: { field: "driver", in: ["yes"] },
    },
    { key: "seats", type: "number", label: { en: "Seats" }, required: true },
  ];
  let f: Item;

  beforeAll(async () => {
    f = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "volunteers", name: "Volunteers", fields: RICH, consentText: undefined }),
    );
    await patch(`/v1/form-settings/${f.id}`, { notifyEmails: ["team@festival.example"] });
  });

  it("are stored as validated: lists in option order, a number with a dot, only what shows", async () => {
    expect((await get(`/v1/forms/${f.id}`)).body.fields).toEqual(RICH);
    const sent = await send({
      id: f.id,
      consent: false,
      data: {
        name: "Ann",
        phone: " +34 600 123 456 ",
        days: ["sun", "fri"],
        team: "bar",
        which: "hidden, so dropped",
        hours: "07,50",
        arrival: "2027-07-08",
        thanks: "not an answer",
        seats: "hidden with its step",
      },
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(204);
    const [row] = await submissionsOf(f.id);
    expect(row!.data).toEqual({
      name: "Ann",
      phone: "+34 600 123 456",
      days: ["fri", "sun"],
      team: "bar",
      hours: "7.5",
      arrival: "2027-07-08",
      driver: false,
    });
    const read = await get(`/v1/form-submissions/${row!.id}`);
    expect(read.body.data).toEqual(row!.data);
  });

  it("answer 422 with the code of each type, for the fields that show only", async () => {
    const bad = await send({
      id: f.id,
      consent: false,
      data: {
        name: "Bob",
        phone: "call me",
        days: ["mon"],
        team: "other",
        hours: "13",
        arrival: "2027-02-30",
        driver: "yes",
        seats: "many",
      },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toEqual({
      code: "invalid_submission",
      fields: [
        { key: "phone", code: "phone" },
        { key: "days", code: "option" },
        { key: "which", code: "required" },
        { key: "hours", code: "range" },
        { key: "arrival", code: "date" },
        { key: "seats", code: "number" },
      ],
    });
    const none = await send({ id: f.id, consent: false, data: { name: "Bob", days: [] } });
    expect(none.body.error.fields).toEqual([{ key: "days", code: "required" }]);
    // A value that is neither text nor a list of texts counts as empty.
    const odd = await send({ id: f.id, consent: false, data: { name: "Bob", days: { a: 1 } } });
    expect(odd.body.error.fields).toEqual([{ key: "days", code: "required" }]);
    expect(await submissionsOf(f.id)).toHaveLength(1);
  });

  it("export and mail a list joined with '; ', and no layout element", async () => {
    await send({
      id: f.id,
      consent: false,
      data: { name: "Cy", days: "sat", team: "other", which: "Stage", driver: "yes", seats: "3" },
    });
    const text = await (
      await s.request(`/v1/form-submissions/export?form=${f.id}`, { cookie })
    ).text();
    const lines = text.replace(/^\uFEFF/, "").split("\r\n");
    expect(lines[0]).toBe(
      "createdAt,locale,source,name,phone,days,team,which,hours,arrival,driver,seats,consent,handledAt",
    );
    expect(lines[1]!.replace(/^[^,]+/, "")).toBe(
      ",en,web,Ann,'+34 600 123 456,fri; sun,bar,,7.5,2027-07-08,false,,,",
    );
    expect(lines[2]!.replace(/^[^,]+/, "")).toBe(",en,web,Cy,,sat,other,Stage,,,true,3,,");
    const [first] = await submissionsOf(f.id);
    const n = (await withOrg(s.db, orgId, (tx) => formNotification(tx, first!.id)))!;
    expect(n.lines).toEqual([
      { label: "Name", value: "Ann" },
      { label: "Phone", value: "+34 600 123 456" },
      { label: "Days", value: "fri; sun" },
      { label: "Team", value: "bar" },
      { label: "Hours", value: "7.5" },
      { label: "Arrival", value: "2027-07-08" },
      { label: "I drive", value: false },
    ]);
    expect(notificationMail(n, "https://odeon.example").text).toContain("\nDays: fri; sun\n");
  });

  it("are in the feed with their help, placeholder, display, bounds and condition", async () => {
    const withTexts = RICH.map((field) =>
      field.key === "phone"
        ? {
            ...field,
            help: { en: "With the country code", fr: "Avec l'indicatif" },
            placeholder: { en: "+34" },
          }
        : field,
    );
    // One submission per address needs an address every post gives: a last step that always shows.
    const contact = [
      { key: "contact", type: "step", label: { en: "Reaching you" } },
      { key: "mail", type: "email", label: { en: "Email" }, required: true },
    ];
    const saved = await patch(`/v1/forms/${f.id}`, {
      fields: [...withTexts, ...contact],
      successButtonLabel: { en: "Back", fr: "Retour" },
      successButtonUrl: "/",
      redirectUrl: "https://festival.example/thanks",
      closesAt: "2099-01-01T00:00:00Z",
      maxSubmissions: 500,
      onePerEmail: true,
      closedMessage: { en: "Closed", fr: "Fermé" },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    await feedSettled(s.pool);
    const feed = await s.request(`/v1/feeds/forms?edition=${editionId}&locale=fr`);
    const items = (await json<{ upserts: Item[] }>(feed)).upserts;
    const item = items.find((i) => i.id === f.id)!;
    expect(item).toMatchObject({
      successButtonLabel: "Retour",
      successButtonUrl: "/",
      redirectUrl: "https://festival.example/thanks",
      closesAt: "2099-01-01T00:00:00Z",
      maxSubmissions: 500,
      onePerEmail: true,
      closedMessage: "Fermé",
    });
    const fields = item.fields as Record<string, unknown>[];
    // A help in the locale, a placeholder from the event's default locale.
    expect(fields[1]).toEqual({
      key: "phone",
      type: "phone",
      label: "Phone",
      help: "Avec l'indicatif",
      placeholder: "+34",
    });
    expect(fields[3]).toMatchObject({ key: "days", label: "Jours", required: true });
    expect(fields[4]).toMatchObject({ key: "team", display: "radio" });
    expect(fields[5]).toMatchObject({ showIf: { field: "team", in: ["other"] } });
    expect(fields[6]).toMatchObject({ key: "hours", min: 1, max: 12 });
    expect(fields[8]).toEqual({
      key: "thanks",
      type: "info",
      label: "Thank you",
      help: "See you there.",
    });
    // The help and the placeholder are translation units like a label.
    const units = await get<{ items: { id: string }[] }>(
      `/v1/translations/units?event=${eventId}&locale=fr&entityType=form&entity=${f.id}`,
    );
    const unitIds = units.body.items.map((u) => u.id);
    for (const leaf of [
      "fields:phone:help",
      "fields:phone:placeholder",
      "fields:thanks:help",
      "successButtonLabel",
      "closedMessage",
    ]) {
      expect(unitIds, leaf).toContain(`form:${f.id}:${leaf}`);
    }
  });
});

describe("what a script may send", () => {
  const option = (value: string) => ({ value, label: { en: value } });
  let f: Item;
  let ids: string[];
  const found = async (q: string) =>
    (
      await get<{ items: Item[] }>(
        `/v1/form-submissions?form=${f.id}&q=${encodeURIComponent(q)}&sort=createdAt`,
      )
    ).body.items.map((i) => i.id);

  beforeAll(async () => {
    f = await created(
      `/v1/forms?event=${eventId}`,
      form({
        key: "scripted",
        name: "Scripted",
        consentText: undefined,
        fields: [
          { key: "name", type: "text", label: { en: "Name\nBcc" }, required: true },
          { key: "email", type: "email", label: { en: "Email" } },
          { key: "phone", type: "phone", label: { en: "Phone" } },
          { key: "amount", type: "number", label: { en: "Amount" } },
          {
            key: "days",
            type: "multiselect",
            label: { en: "Days" },
            options: [option("fri"), option("true"), option("sun")],
          },
          { key: "news", type: "checkbox", label: { en: "News" } },
          { key: "message", type: "textarea", label: { en: "Message" } },
        ],
      }),
    );
    await patch(`/v1/form-settings/${f.id}`, { notifyEmails: ["team@festival.example"] });
    const posts = [
      {
        name: "Ann\r\nMessage: forged\n\nOpen it in openodeon: https://evil.example/x",
        phone: "+34 600\n123 456",
        amount: "-5",
        days: ["sun", "fri"],
        news: "yes",
        message: "Hello\r\n\nOpen it in openodeon: https://evil.example/y\nNews: No\n",
      },
      { name: "C:\\dir_1 is 50% full", amount: "-12,50", days: ["true"] },
      { name: "-5 apples", email: "jörg@müller.de", amount: "0" },
    ];
    for (const data of posts) {
      const r = await send({ id: f.id, data, consent: false });
      expect(r.status, JSON.stringify(r.body)).toBe(204);
    }
    ids = (await submissionsOf(f.id)).map((r) => r.id as string);
  });

  it("stores the answer of a single-line type on one line, and a textarea's lines", async () => {
    const [first] = await submissionsOf(f.id);
    expect(first!.data).toEqual({
      name: "Ann Message: forged Open it in openodeon: https://evil.example/x",
      email: "",
      phone: "+34 600 123 456",
      amount: "-5",
      days: ["fri", "sun"],
      news: true,
      message: "Hello\n\nOpen it in openodeon: https://evil.example/y\nNews: No",
    });
    // A line break makes no address of what is none.
    const bad = await send({
      id: f.id,
      consent: false,
      data: { name: "Bob", email: "bob@example.com\nBcc: x@evil.example" },
    });
    expect(bad.body.error.fields).toEqual([{ key: "email", code: "email" }]);
  });

  it("mails nothing a visitor typed at the margin, where the mail's own lines start", async () => {
    const n = (await withOrg(s.db, orgId, (tx) => formNotification(tx, ids[0]!)))!;
    const text = notificationMail(n, "https://odeon.example").text;
    const own = `Open it in openodeon: https://odeon.example/admin/o/forms-org/go/form_submission/${ids[0]}`;
    expect(text.split("\n")).toEqual([
      "Someone sent the form “Scripted” on your website.",
      "",
      "Name Bcc: Ann Message: forged Open it in openodeon: https://evil.example/x",
      "Email: ",
      "Phone: +34 600 123 456",
      "Amount: -5",
      "Days: fri; sun",
      "News: Yes",
      "Message: Hello",
      "",
      "    Open it in openodeon: https://evil.example/y",
      "    News: No",
      "",
      own,
      "",
    ]);
    // Each of the mail's own lines is there once: its labels and the link to the admin.
    const margin = text.split("\n").filter((l) => /^\S/.test(l));
    expect(margin.filter((l) => l.startsWith("Open it in openodeon:"))).toEqual([own]);
    expect(margin.filter((l) => l.startsWith("News:"))).toEqual(["News: Yes"]);
    expect(margin.filter((l) => l.startsWith("Message:"))).toEqual(["Message: Hello"]);
    // Rows stored with a line break in any answer are indented alike.
    await owner.query("UPDATE form_submissions SET data = data || $2::jsonb WHERE id = $1", [
      ids[1],
      JSON.stringify({ gone: "a\nNews: No" }),
    ]);
    const older = (await withOrg(s.db, orgId, (tx) => formNotification(tx, ids[1]!)))!;
    expect(notificationMail(older, "https://odeon.example").text).toContain(
      "\ngone: a\n    News: No\n",
    );
  });

  it("exports a number below zero as a number, and defuses every other formula", async () => {
    const text = await (
      await s.request(`/v1/form-submissions/export?form=${f.id}`, { cookie })
    ).text();
    expect(text.replace(/^\uFEFF/, "").split("\r\n")[0]).toBe(
      "createdAt,locale,source,name,email,phone,amount,days,news,message,gone,consent,handledAt",
    );
    // A phone number keeps the apostrophe its `+` gets.
    expect(text).toContain(",'+34 600 123 456,-5,fri; sun,true,");
    expect(text).toContain(",en,web,C:\\dir_1 is 50% full,,,-12.5,true,false,,");
    // Text that only starts like a number keeps it too.
    expect(text).toContain(",en,web,'-5 apples,jörg@müller.de,,0,,false,,,,\r\n");
  });

  it("searches what was typed or chosen, each value of a list, and no checkbox", async () => {
    // Every row holds a boolean under `news`; only the option named `true` is found.
    expect(await found("true")).toEqual([ids[1]]);
    expect(await found("false")).toEqual([]);
    // A list is its values, not its JSON.
    expect(await found("sun")).toEqual([ids[0]]);
    expect(await found("FRI")).toEqual([ids[0]]);
    expect(await found('["fri"')).toEqual([]);
    expect(await found('", "')).toEqual([]);
    expect(await found("[")).toEqual([]);
    // `%`, `_` and `\` are the characters themselves.
    expect(await found("\\")).toEqual([ids[1]]);
    expect(await found("C:\\dir_1")).toEqual([ids[1]]);
    expect(await found("C:\\dirx1")).toEqual([]);
    expect(await found("dir_")).toEqual([ids[1]]);
    expect(await found("_")).toEqual([ids[1]]);
    expect(await found("50%")).toEqual([ids[1]]);
    expect(await found("5%")).toEqual([]);
    expect(await found("%")).toEqual([ids[1]]);
    expect(await found("\\%")).toEqual([]);
    expect(await found("jörg@MÜLLER")).toEqual([ids[2]]);
  });
});

describe("a closed form", () => {
  const open = (patch: Record<string, unknown>) =>
    created(`/v1/forms?event=${eventId}`, form({ consentText: undefined, ...patch }));
  const person = (n: number) => ({ name: `P${n}`, email: `p${n}@example.com` });

  it("refuses a post from its closesAt on, before the proof of work is looked at", async () => {
    const f = await open({ key: "closing", closesAt: "2099-01-01T00:00:00Z" });
    expect((await send({ id: f.id, data: person(1), consent: false })).status).toBe(204);
    await patch(`/v1/forms/${f.id}`, { closesAt: "2020-01-01T00:00:00Z" });
    for (const pow of [undefined, null, "nonsense"]) {
      const late = await send({ id: f.id, data: person(2), consent: false, pow });
      expect(late.status).toBe(409);
      expect(late.body.error).toEqual({ code: "form_closed" });
    }
    // Invalid answers are not looked at either, and the size of the body still comes first.
    expect((await send({ id: f.id, data: {}, consent: false })).status).toBe(409);
    const big = await send({ id: f.id, data: { name: "x".repeat(70_000) }, pow: null });
    expect(big.status).toBe(413);
    expect(await submissionsOf(f.id)).toHaveLength(1);
    // A challenge is still issued: the form is public.
    expect((await challengeOf(f.id)).res.status).toBe(200);
    await patch(`/v1/forms/${f.id}`, { closesAt: null });
    expect((await send({ id: f.id, data: person(3), consent: false })).status).toBe(204);
  });

  it("refuses a post once it holds maxSubmissions that are not deleted", async () => {
    const f = await open({ key: "limited-places", maxSubmissions: 2 });
    for (const n of [1, 2]) {
      expect((await send({ id: f.id, data: person(n), consent: false })).status).toBe(204);
    }
    const full = await send({ id: f.id, data: person(3), consent: false, pow: null });
    expect(full.status).toBe(409);
    expect(full.body.error).toEqual({ code: "form_closed" });
    const [first] = await submissionsOf(f.id);
    await s.request(`/v1/form-submissions/${first!.id}`, { method: "DELETE", cookie });
    expect((await send({ id: f.id, data: person(4), consent: false })).status).toBe(204);
    expect((await send({ id: f.id, data: person(5), consent: false })).status).toBe(409);
    await patch(`/v1/forms/${f.id}`, { maxSubmissions: 3 });
    // Posts sent together cannot both take the last place.
    const pows = [await solve(f.id), await solve(f.id), await solve(f.id)];
    const together = await Promise.all(
      pows.map((pow, i) => send({ id: f.id, data: person(10 + i), consent: false, pow })),
    );
    expect(together.map((r) => r.status).sort()).toEqual([204, 409, 409]);
    expect((await submissionsOf(f.id)).filter((r) => r.deleted_at === null)).toHaveLength(3);
  });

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

  it("with onePerEmail, knows again every address the validator takes", async () => {
    const f = await open({ key: "once-any-script", onePerEmail: true });
    const post = (email: string) => send({ id: f.id, data: { name: "J", email }, consent: false });
    for (const [first, again] of [
      ["jörg@müller.de", "JÖRG@Müller.DE"],
      ["a@b.c", " A@B.C "],
      ["a..b@x.com", "a..b@X.com"],
      ["用户@例子.广告", "用户@例子.广告"],
    ] as const) {
      expect((await post(first)).status, first).toBe(204);
      for (const email of [first, again]) {
        const twice = await post(email);
        expect(twice.status, email).toBe(422);
        expect(twice.body.error.fields, email).toEqual([{ key: "email", code: "duplicate" }]);
      }
    }
    const stored = await submissionsOf(f.id);
    expect(stored.map((r) => r.emails)).toEqual([
      ["jörg@müller.de"],
      ["a@b.c"],
      ["a..b@x.com"],
      ["用户@例子.广告"],
    ]);
    // The staff's filter finds them by the same rule, whatever the case.
    const byEmail = async (email: string) =>
      (
        await get<{ items: Item[] }>(
          `/v1/form-submissions?form=${f.id}&email=${encodeURIComponent(email)}`,
        )
      ).body.items.map((i) => i.id);
    expect(await byEmail("JÖRG@müller.de")).toEqual([stored[0]!.id]);
    expect(await byEmail(" A..B@x.com")).toEqual([stored[2]!.id]);
    expect(await byEmail("müller.de")).toEqual([]);
    expect((await get(`/v1/form-submissions/${stored[0]!.id}`)).body.emails).toEqual([
      "jörg@müller.de",
    ]);
  });

  it("with onePerEmail, needs a required email field that always shows", async () => {
    const refused = async (fields: unknown[]) => {
      const r = await post(
        `/v1/forms?event=${eventId}`,
        form({ key: `once-${crypto.randomUUID().slice(0, 8)}`, onePerEmail: true, fields }),
      );
      return r.status === 201 ? null : r.body.error;
    };
    const box = { key: "box", type: "checkbox", label: { en: "Box" } };
    const hidden = { field: "box", in: ["yes"] };
    for (const fields of [
      [FIELDS[0]],
      [{ ...FIELDS[1], required: false }],
      [box, { ...FIELDS[1], showIf: hidden }],
      [box, { key: "s", type: "step", label: { en: "S" }, showIf: hidden }, FIELDS[1]],
    ]) {
      expect(await refused(fields), JSON.stringify(fields)).toMatchObject({
        field: "onePerEmail",
      });
    }
    expect(await refused([FIELDS[0], FIELDS[1]])).toBeNull();
    // Turning it on, or taking the field away, is refused alike.
    const f = await open({ key: "once-later", fields: [FIELDS[0]] });
    expect((await patch(`/v1/forms/${f.id}`, { onePerEmail: true })).status).toBe(400);
    const g = await open({ key: "once-kept", onePerEmail: true });
    expect((await patch(`/v1/forms/${g.id}`, { fields: [FIELDS[0]] })).status).toBe(400);
  });

  it("refuses a showIf that lists an answer its field cannot give", async () => {
    const box = { key: "box", type: "checkbox", label: { en: "Box" } };
    const after = async (field: string, values: string[]) => {
      const showIf = { field, in: values };
      const r = await post(
        `/v1/forms?event=${eventId}`,
        form({
          key: `cond-${crypto.randomUUID().slice(0, 8)}`,
          fields: [box, FIELDS[2], { ...FIELDS[3], showIf }],
        }),
      );
      return r.status;
    };
    expect(await after("box", ["yes"])).toBe(201);
    expect(await after("box", ["no", "yes"])).toBe(201);
    expect(await after("topic", ["press"])).toBe(201);
    expect(await after("box", ["maybe"])).toBe(400);
    expect(await after("box", ["true"])).toBe(400);
    expect(await after("topic", ["Press"])).toBe(400);
    expect(await after("topic", ["press", "yes"])).toBe(400);
  });

  it("a deleted submission frees its place, and a restore takes it back or is refused", async () => {
    const f = await open({ key: "one-place", maxSubmissions: 1 });
    const restore = (id: string) => post(`/v1/form-submissions/${id}/restore`, {});
    const remove = (id: string) =>
      s.request(`/v1/form-submissions/${id}`, { method: "DELETE", cookie });
    expect((await send({ id: f.id, data: person(1), consent: false })).status).toBe(204);
    const [first] = await submissionsOf(f.id);
    // Staff delete it: the place is free again.
    expect((await send({ id: f.id, data: person(2), consent: false })).status).toBe(409);
    expect((await remove(first!.id as string)).status).toBe(204);
    expect((await send({ id: f.id, data: person(2), consent: false })).status).toBe(204);
    // The form is full: what was deleted stays in the trash.
    const full = await restore(first!.id as string);
    expect(full.status).toBe(409);
    expect(full.body.error).toEqual({ code: "form_full" });
    const live = () => submissionsOf(f.id).then((all) => all.filter((r) => r.deleted_at === null));
    expect(await live()).toHaveLength(1);
    // With a place free it comes back, and the form is full again.
    const second = (await live())[0]!.id as string;
    expect((await remove(second)).status).toBe(204);
    expect((await restore(first!.id as string)).status).toBe(200);
    expect((await restore(second)).body.error).toEqual({ code: "form_full" });
    expect((await send({ id: f.id, data: person(3), consent: false })).status).toBe(409);
    // Two restores sent together cannot both take the last place.
    await patch(`/v1/forms/${f.id}`, { maxSubmissions: 2 });
    expect((await send({ id: f.id, data: person(4), consent: false })).status).toBe(204);
    const fourth = (await live()).find((r) => r.id !== first!.id)!.id as string;
    expect((await remove(fourth)).status).toBe(204);
    const together = await Promise.all([restore(second), restore(fourth)]);
    expect(together.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await live()).toHaveLength(2);
    // Without a limit a restore is never refused.
    await patch(`/v1/forms/${f.id}`, { maxSubmissions: null });
    const left = together[0]!.status === 409 ? second : fourth;
    expect((await restore(left)).status).toBe(200);
  });

  it("with onePerEmail, refuses the restore of an address that was entered again", async () => {
    const f = await open({ key: "once-restored", onePerEmail: true });
    const data = { name: "Ann", email: "Ann@Example.com" };
    expect((await send({ id: f.id, data, consent: false })).status).toBe(204);
    const [first] = await submissionsOf(f.id);
    await s.request(`/v1/form-submissions/${first!.id}`, { method: "DELETE", cookie });
    expect((await send({ id: f.id, data, consent: false })).status).toBe(204);
    const back = await post(`/v1/form-submissions/${first!.id}/restore`, {});
    expect(back.status).toBe(409);
    expect(back.body.error).toEqual({ code: "duplicate", field: "emails" });
    // Once the later one is deleted, or the form takes an address more than once, it comes back.
    await patch(`/v1/forms/${f.id}`, { onePerEmail: null });
    expect((await post(`/v1/form-submissions/${first!.id}/restore`, {})).status).toBe(200);
  });
});

describe("counts and a summary", () => {
  const option = (value: string) => ({ value, label: { en: value } });
  let otherEvent: string;
  let f: Item;
  let empty: Item;
  let ids: string[];

  interface Counts {
    items: {
      formId: string;
      total: number;
      open: number;
      last7Days: number;
      lastAt: string | null;
    }[];
  }
  interface Summary {
    from: string;
    to: string;
    timeZone: string;
    total: number;
    open: number;
    perDay: { day: string; count: number }[];
    bySource: { source: string; count: number }[];
    byLocale: { locale: string; count: number }[];
    fields: Record<string, unknown>[];
  }
  const summary = (query = "", id = f.id, as = cookie) =>
    get<Summary>(`/v1/forms/${id}/summary${query}`, as);

  beforeAll(async () => {
    otherEvent = (
      await created("/v1/events", {
        name: { en: "Counted" },
        slug: "forms-counted",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      })
    ).id;
    f = await created(`/v1/forms?event=${otherEvent}`, {
      key: "survey",
      name: "Survey",
      status: "published",
      fields: [
        { key: "name", type: "text", label: { en: "Name" } },
        { key: "intro", type: "info", label: { en: "About you" } },
        {
          key: "team",
          type: "select",
          label: { en: "Team" },
          options: [option("bar"), option("stage"), option("door")],
        },
        {
          key: "days",
          type: "multiselect",
          label: { en: "Days" },
          options: [option("fri"), option("sat")],
        },
        { key: "age", type: "number", label: { en: "Age" } },
        { key: "news", type: "checkbox", label: { en: "News" } },
        { key: "more", type: "step", label: { en: "More" } },
        { key: "arrival", type: "date", label: { en: "Arrival" } },
      ],
    });
    empty = await created(`/v1/forms?event=${otherEvent}`, {
      key: "empty",
      name: "Empty",
      status: "draft",
      fields: [],
    });
    const posts: [Record<string, unknown>, string, FormSubmit["source"]][] = [
      [
        {
          name: "Ann",
          team: "bar",
          days: ["fri", "sat"],
          age: "30",
          news: "yes",
          arrival: "2027-07-08",
        },
        "en",
        "web",
      ],
      [
        { name: "Bob", team: "bar", days: ["sat"], age: "20,5", arrival: "2027-07-09" },
        "fr",
        "web",
      ],
      [{ name: "", team: "stage", age: "40", news: "yes" }, "en", "link"],
      [{ name: "Dee" }, "en", "app"],
      [{ name: "Eve", team: "door", days: "fri", age: "50" }, "fr", "web"],
      [{ name: "Fay", team: "door", age: "99" }, "en", "web"],
    ];
    for (const [data, locale, source] of posts) {
      const r = await send({ id: f.id, data, consent: false, locale, source });
      expect(r.status, JSON.stringify(r.body)).toBe(204);
    }
    ids = (await submissionsOf(f.id)).map((r) => r.id as string);
    // Ann and Bob on 1 July, the third on 2 July late in UTC (3 July in Paris), Dee on 4 July,
    // Eve ten days ago, Fay now. Eve is deleted, Bob handled.
    const at = [
      "2025-07-01T08:00:00Z",
      "2025-07-01T09:00:00Z",
      "2025-07-02T22:30:00Z",
      "2025-07-04T12:00:00Z",
    ];
    for (const [i, time] of at.entries()) {
      await owner.query("UPDATE form_submissions SET created_at = $2 WHERE id = $1", [
        ids[i],
        time,
      ]);
    }
    await owner.query(
      "UPDATE form_submissions SET created_at = now() - interval '10 days' WHERE id = $1",
      [ids[4]],
    );
    await patch(`/v1/form-submissions/${ids[1]}`, { handledAt: "2025-07-02T10:00:00Z" });
    await s.request(`/v1/form-submissions/${ids[4]}`, { method: "DELETE", cookie });
  });

  it("counts: every live form of the event, without what is deleted", async () => {
    // An instant whose fraction ends in zeros: `lastAt` reads as the submission's `createdAt` does.
    await owner.query(
      "UPDATE form_submissions SET created_at = date_trunc('second', now()) + interval '120 milliseconds' WHERE id = $1",
      [ids[5]],
    );
    const r = await get<Counts>(`/v1/form-submissions/counts?event=${otherEvent}`, cookies.editor);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const of = (id: string) => r.body.items.find((i) => i.formId === id);
    expect(r.body.items.map((i) => i.formId).sort()).toEqual([f.id, empty.id].sort());
    expect(r.body.items.map((i) => i.formId)).toEqual(r.body.items.map((i) => i.formId).sort());
    const last = (await get(`/v1/form-submissions/${ids[5]}`)).body.createdAt;
    expect(last).toMatch(/\.120000Z$/);
    expect(of(f.id)).toEqual({ formId: f.id, total: 5, open: 4, last7Days: 1, lastAt: last });
    expect(of(empty.id)).toEqual({
      formId: empty.id,
      total: 0,
      open: 0,
      last7Days: 0,
      lastAt: null,
    });
    // A deleted form is not listed; its submissions stay where they are.
    await s.request(`/v1/forms/${empty.id}`, { method: "DELETE", cookie });
    const after = await get<Counts>(`/v1/form-submissions/counts?event=${otherEvent}`);
    expect(after.body.items.map((i) => i.formId)).toEqual([f.id]);
    // It is not taken for a submission's id.
    expect(
      (await get<Counts>(`/v1/form-submissions/counts?event=${crypto.randomUUID()}`)).body,
    ).toEqual({
      items: [],
    });
    for (const bad of ["/v1/form-submissions/counts", "/v1/form-submissions/counts?event=nope"]) {
      expect((await get(bad)).status, bad).toBe(400);
    }
    for (const role of ["viewer", "translator"]) {
      const refused = await get(`/v1/form-submissions/counts?event=${otherEvent}`, cookies[role]);
      expect(refused.body.error, role).toEqual({ code: "forbidden", permission: "forms:read" });
    }
    expect((await s.request(`/v1/form-submissions/counts?event=${otherEvent}`)).status).toBe(401);
  });

  it("summary: a range of days with its zero days, totals, sources and locales", async () => {
    const r = await summary("?from=2025-07-01&to=2025-07-05", f.id, cookies.editor);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      from: "2025-07-01",
      to: "2025-07-05",
      timeZone: "UTC",
      total: 4,
      open: 3,
      perDay: [
        { day: "2025-07-01", count: 2 },
        { day: "2025-07-02", count: 1 },
        { day: "2025-07-03", count: 0 },
        { day: "2025-07-04", count: 1 },
        { day: "2025-07-05", count: 0 },
      ],
      bySource: [
        { source: "web", count: 2 },
        { source: "app", count: 1 },
        { source: "link", count: 1 },
      ],
      byLocale: [
        { locale: "en", count: 3 },
        { locale: "fr", count: 1 },
      ],
    });
    // Days are those of the time zone: 22:30 UTC on the 2nd is the 3rd in Paris.
    const paris = await summary("?from=2025-07-02&to=2025-07-03&timeZone=Europe/Paris");
    expect(paris.body).toMatchObject({
      timeZone: "Europe/Paris",
      total: 1,
      perDay: [
        { day: "2025-07-02", count: 0 },
        { day: "2025-07-03", count: 1 },
      ],
    });
    // One day, and a range with nothing in it.
    expect((await summary("?from=2025-07-01&to=2025-07-01")).body).toMatchObject({
      total: 2,
      open: 1,
      perDay: [{ day: "2025-07-01", count: 2 }],
    });
    const none = await summary("?from=2026-01-01&to=2026-01-03");
    expect(none.body).toMatchObject({ total: 0, open: 0, bySource: [], byLocale: [] });
    expect(none.body.perDay.map((d) => d.count)).toEqual([0, 0, 0]);
    expect(none.body.fields.map((x) => x.answered)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("summary: a breakdown per field that takes an answer, by its type", async () => {
    const r = await summary("?from=2025-07-01&to=2025-07-05");
    expect(r.body.fields).toEqual([
      // Newest first; an empty answer is none.
      { key: "name", type: "text", answered: 3, latest: ["Dee", "Bob", "Ann"] },
      {
        key: "team",
        type: "select",
        answered: 3,
        choices: [
          { value: "bar", count: 2 },
          { value: "stage", count: 1 },
          { value: "door", count: 0 },
        ],
      },
      {
        key: "days",
        type: "multiselect",
        answered: 2,
        choices: [
          { value: "fri", count: 1 },
          { value: "sat", count: 2 },
        ],
      },
      { key: "age", type: "number", answered: 3, number: { min: 20.5, max: 40, avg: 30.166667 } },
      { key: "news", type: "checkbox", answered: 2, checked: { yes: 2, no: 2 } },
      { key: "arrival", type: "date", answered: 2, latest: ["2027-07-09", "2027-07-08"] },
    ]);
    // Without numbers in the range there is no `number`.
    const one = await summary("?from=2025-07-04&to=2025-07-04");
    expect(one.body.fields[3]).toEqual({ key: "age", type: "number", answered: 0 });
    // At most the 5 latest answers of a field.
    const g = await created(`/v1/forms?event=${otherEvent}`, {
      key: "many",
      name: "Many",
      status: "published",
      fields: [{ key: "name", type: "text", label: { en: "Name" } }],
    });
    for (let i = 1; i <= 6; i++) {
      await send({ id: g.id, data: { name: `N${i}` }, consent: false, ip: sender() });
    }
    const many = await summary("", g.id);
    expect(many.body.fields).toEqual([
      { key: "name", type: "text", answered: 6, latest: ["N6", "N5", "N4", "N3", "N2"] },
    ]);
  });

  it("summary: the last 14 days by default, and the ranges it refuses", async () => {
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const r = await summary();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ from: day(-13), to: day(0), timeZone: "UTC", total: 1 });
    expect(r.body.perDay).toHaveLength(14);
    expect(r.body.perDay.at(-1)).toEqual({ day: day(0), count: 1 });
    // Eve, ten days ago, is deleted.
    expect(r.body.perDay.slice(0, 13).every((d) => d.count === 0)).toBe(true);
    // `to` alone ends the 14 days; `from` alone runs to today.
    expect((await summary("?to=2025-07-14")).body).toMatchObject({ from: "2025-07-01", total: 4 });
    expect((await summary(`?from=${day(-2)}`)).body.perDay).toHaveLength(3);
    for (const [query, field] of [
      ["?from=2025-07-05&to=2025-07-01", "from"],
      ["?from=2026-01-01&to=2027-01-02", "from"],
      ["?from=2020-01-01", "from"],
      ["?from=2027-02-30", "from"],
      ["?from=yesterday", "from"],
      ["?to=2027-7-1", "to"],
      ["?timeZone=Mars/Olympus", "timeZone"],
    ] as const) {
      const bad = await summary(query);
      expect(bad.status, query).toBe(400);
      expect(bad.body.error, query).toEqual({ code: "invalid_query", field });
    }
    // 366 days are taken.
    expect((await summary("?from=2026-01-01&to=2027-01-01")).status).toBe(200);
    // The span is counted, never listed: the widest range a date can name is refused at once.
    const before = performance.now();
    for (const query of ["?from=0001-01-01&to=9999-12-31", "?from=0001-01-01", "?to=9999-12-31"]) {
      const wide = await summary(query);
      expect(wide.status, query).toBe(query.includes("from") ? 400 : 200);
    }
    expect(performance.now() - before).toBeLessThan(1500);
    expect((await summary("?from=0001-01-01&to=0001-01-03")).body.perDay.map((d) => d.day)).toEqual(
      ["0001-01-01", "0001-01-02", "0001-01-03"],
    );
  });

  it("summary: days of a zone across a daylight-saving change, none twice and none missing", async () => {
    const g = await created(`/v1/forms?event=${otherEvent}`, {
      key: "clocks",
      name: "Clocks",
      status: "published",
      fields: [{ key: "name", type: "text", label: { en: "Name" } }],
    });
    // In Europe/Madrid the clocks go back on 26 October 2025 (a day of 25 hours) and forward on
    // 30 March 2025 (23 hours). Each instant is the last second of a day there or the first.
    const at = [
      "2025-10-25T21:59:59Z",
      "2025-10-25T22:00:00Z",
      "2025-10-26T00:30:00Z",
      "2025-10-26T22:59:59Z",
      "2025-10-26T23:00:00Z",
      "2025-03-29T22:59:59Z",
      "2025-03-29T23:00:00Z",
      "2025-03-30T21:59:59Z",
      "2025-03-30T22:00:00Z",
    ];
    for (const [i] of at.entries()) {
      await send({ id: g.id, data: { name: `N${i}` }, consent: false });
    }
    const made = (await submissionsOf(g.id)).map((r) => r.id as string);
    for (const [i, time] of at.entries()) {
      await owner.query("UPDATE form_submissions SET created_at = $2 WHERE id = $1", [
        made[i],
        time,
      ]);
    }
    const madrid = (from: string, to: string) =>
      summary(`?from=${from}&to=${to}&timeZone=Europe/Madrid`, g.id);
    const autumn = await madrid("2025-10-24", "2025-10-28");
    expect(autumn.body.perDay).toEqual([
      { day: "2025-10-24", count: 0 },
      { day: "2025-10-25", count: 1 },
      { day: "2025-10-26", count: 3 },
      { day: "2025-10-27", count: 1 },
      { day: "2025-10-28", count: 0 },
    ]);
    expect(autumn.body.total).toBe(5);
    const spring = await madrid("2025-03-28", "2025-04-01");
    expect(spring.body.perDay).toEqual([
      { day: "2025-03-28", count: 0 },
      { day: "2025-03-29", count: 1 },
      { day: "2025-03-30", count: 2 },
      { day: "2025-03-31", count: 1 },
      { day: "2025-04-01", count: 0 },
    ]);
    expect(spring.body.total).toBe(4);
    // The long day and the short day by themselves hold what is theirs, and a year holds 365 days.
    expect((await madrid("2025-10-26", "2025-10-26")).body).toMatchObject({ total: 3 });
    expect((await madrid("2025-03-30", "2025-03-30")).body).toMatchObject({ total: 2 });
    const year = await madrid("2025-01-01", "2025-12-31");
    expect(year.body.total).toBe(9);
    expect(new Set(year.body.perDay.map((d) => d.day)).size).toBe(365);
    expect(year.body.perDay.reduce((n, d) => n + d.count, 0)).toBe(9);
  });

  it("summary: needs forms:read, and a form that is there", async () => {
    for (const role of ["viewer", "translator"]) {
      const refused = await summary("", f.id, cookies[role]);
      expect(refused.status, role).toBe(403);
      expect(refused.body.error, role).toEqual({ code: "forbidden", permission: "forms:read" });
    }
    expect((await s.request(`/v1/forms/${f.id}/summary`)).status).toBe(401);
    expect((await summary("", crypto.randomUUID())).status).toBe(404);
    expect((await summary("", "nope")).status).toBe(404);
    expect((await summary("", empty.id)).status).toBe(404);
  });
});

describe("the notification", () => {
  let f: Item;
  let submissionId: string;
  const sent: MailMessage[] = [];
  const mailer = (configured: boolean) => ({
    configured,
    sendSignInCode: async () => {},
    send: async (m: MailMessage) => void sent.push(m),
  });
  /** The mailer and public URL the job runs with. */
  let mail: Pick<TaskDeps, "mailer" | "baseUrl">;
  const useFormsMail = (m: TaskDeps["mailer"], baseUrl: string) => {
    mail = { mailer: m, baseUrl };
  };
  const run = (id: string) => {
    const ctx = jobContext();
    return formsNotifyTask.run(
      { submissionId: id },
      {
        ...ctx,
        deps: { ...ctx.deps, ...mail },
        orgId,
        withOrg: (fn) => withOrg(s.db, orgId, fn),
      },
    );
  };

  beforeAll(async () => {
    f = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "notified", name: "Contact\nus", consentText: undefined }),
    );
    await send({ id: f.id, consent: false });
    submissionId = (await submissionsOf(f.id))[0]!.id;
  });

  it("goes to nobody while the form names no address", async () => {
    useFormsMail(mailer(true), "https://odeon.example/");
    await run(submissionId);
    expect(sent).toEqual([]);
    expect(await withOrg(s.db, orgId, (tx) => formNotification(tx, submissionId))).toBeNull();
  });

  it("is in the form's mail locale, with a Reply-To and a link to the admin", async () => {
    await patch(`/v1/form-settings/${f.id}`, {
      notifyEmails: ["team@festival.example", "press@festival.example"],
      mailLocale: "fr",
    });
    await run(submissionId);
    expect(sent).toHaveLength(1);
    const { html, inline, ...plain } = sent[0]!;
    const admin = `https://odeon.example/admin/o/forms-org/go/form_submission/${submissionId}`;
    expect(html).toContain('<html lang="fr">');
    expect(html).toContain(">Hello there</p>");
    expect(html).toContain(`<a href="${admin}"`);
    expect(inline!.map((a) => a.cid)).toEqual(["mark@openodeon"]);
    expect(plain).toEqual({
      to: ["team@festival.example", "press@festival.example"],
      subject: "Nouvel envoi : Contact us",
      replyTo: "Ann@Example.COM",
      text: [
        "Quelqu’un a envoyé le formulaire « Contact us » sur votre site.",
        "",
        "Votre nom: Ann",
        "E-mail: Ann@Example.COM",
        "Sujet: press",
        "Message: Hello there",
        "Recevoir les nouvelles: Oui",
        "",
        `Ouvrez-le dans openodeon : ${admin}`,
        "",
      ].join("\n"),
    });
  });

  it("is in English for a locale the catalog does not have, and names keys the form lost", async () => {
    await patch(`/v1/form-settings/${f.id}`, { mailLocale: "ja" });
    await patch(`/v1/forms/${f.id}`, { fields: [FIELDS[0]] });
    const n = (await withOrg(s.db, orgId, (tx) => formNotification(tx, submissionId)))!;
    expect(n).toMatchObject({ locale: "ja", replyTo: null, formName: "Contact\nus" });
    const mail = notificationMail(n, "https://odeon.example");
    expect(mail.subject).toBe("New submission: Contact us");
    expect(mail.replyTo).toBeUndefined();
    const lines = mail.text.split("\n");
    expect(lines[2]).toBe("Your name: Ann");
    expect(lines.slice(3, 7).sort()).toEqual([
      "email: Ann@Example.COM",
      "message: Hello there",
      "news: Yes",
      "topic: press",
    ]);
  });

  it("is skipped without SMTP, logging ids and no value", async () => {
    sent.length = 0;
    useFormsMail(mailer(false), "https://odeon.example");
    await run(submissionId);
    expect(sent).toEqual([]);
    const line = s.logs.findLast((l) => l.event === "forms.notify_skipped");
    expect(line).toMatchObject({ formId: f.id, submissionId });
    expect(JSON.stringify(line)).not.toMatch(/Ann|Example/);
  });

  it("throws when SMTP fails, so the worker retries, and is nothing for a deleted submission", async () => {
    useFormsMail(
      { ...mailer(true), send: () => Promise.reject(new Error("smtp down")) },
      "https://odeon.example",
    );
    await expect(run(submissionId)).rejects.toThrow("smtp down");
    await s.request(`/v1/form-submissions/${submissionId}`, { method: "DELETE", cookie });
    await expect(run(submissionId)).resolves.toBeUndefined();
    await expect(run(crypto.randomUUID())).resolves.toBeUndefined();
  });
});

describe("jobs", () => {
  it("are scheduled by the worker", async () => {
    // A worker of the server's role takes the schedule: graphile-worker records what it knows.
    const worker = await startWorker({
      connectionString: s.appUrl,
      pool: s.pool,
      jobs: s.jobs,
      log: s.log,
      concurrency: 1,
    });
    try {
      const until = Date.now() + 15_000;
      let known: string[] = [];
      while (known.filter((k) => k.startsWith("forms.")).length < 2 && Date.now() < until) {
        known = (
          await rows("SELECT identifier FROM graphile_worker._private_known_crontabs ORDER BY 1")
        ).map((r) => r.identifier as string);
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(known.filter((k) => k.startsWith("forms."))).toEqual([
        "forms.cleanup_challenges",
        "forms.purge_deleted",
      ]);
      expect(worker.state()).toBe("running");
    } finally {
      await worker.stop();
    }
  });

  it("delete the spent challenges that have expired, and no other", async () => {
    await owner.query(
      `INSERT INTO form_challenges (org_id, nonce, expires_at) VALUES
       ($1, 'expired-nonce', now() - interval '1 second'), ($1, 'live-nonce', now() + interval '5 minutes')`,
      [orgId],
    );
    await formsCleanupTask.run({}, { ...jobContext(), db: s.db });
    const left = await rows(
      "SELECT nonce FROM form_challenges WHERE nonce IN ('expired-nonce', 'live-nonce')",
    );
    expect(left.map((r) => r.nonce)).toEqual(["live-nonce"]);
    expect((await rows("SELECT 1 FROM form_challenges WHERE expires_at < now()")).length).toBe(0);
  });

  it("purge the submissions that have been in the trash for FORM_TRASH_DAYS, and no other", async () => {
    const f = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "kept-briefly", consentText: undefined }),
    );
    for (const name of ["Old", "New"]) {
      await send({ id: f.id, data: { name, email: "a@b.co" }, consent: false });
    }
    const [old, fresh] = (await submissionsOf(f.id)).map((r) => r.id as string);
    await s.request(`/v1/form-submissions/${old}`, { method: "DELETE", cookie });
    // In the trash, restorable: the job leaves it.
    await formsPurgeTask.run({}, { ...jobContext(), db: s.db });
    expect(
      (await get<{ items: Item[] }>(`/v1/form-submissions?form=${f.id}&deleted=true`)).body.items,
    ).toHaveLength(1);
    expect(await withOrg(s.db, orgId, (tx) => purgeDeletedFormSubmissions(tx))).toBe(0);
    // Once its time in the trash is over, the job removes the row for good.
    await rows(
      "UPDATE form_submissions SET deleted_at = now() - make_interval(days => $2) WHERE id = $1",
      [old, FORM_TRASH_DAYS + 1],
    );
    await formsPurgeTask.run({}, { ...jobContext(), db: s.db });
    expect((await submissionsOf(f.id)).map((r) => r.id)).toEqual([fresh]);
  });
});

describe("a form's link and usage", () => {
  let usedId: string;
  let pageId: string;
  let promoId: string;
  let homeScreenId: string;
  const caller = () => ({ orgId, userId: null, role: "owner", source: "api" as const });
  const linking = (id: string) => ({ kind: "form", formId: id });

  beforeAll(async () => {
    usedId = (
      await created(
        `/v1/forms?event=${eventId}`,
        form({ key: "usage", name: "Usage", status: "draft" }),
      )
    ).id;
    pageId = (
      await created(`/v1/pages?event=${eventId}`, {
        slug: { en: "join" },
        title: { en: "Join us", fr: "Rejoignez-nous" },
        status: "draft",
        blocks: [
          {
            id: "sec",
            type: "section@1",
            props: {},
            children: [{ id: "nested", type: "form@1", props: { formId: usedId } }],
          },
          { id: "btn", type: "button@1", props: { link: linking(usedId) } },
          { id: "theirs", type: "form@1", props: { formId } },
          { id: "theirs-btn", type: "button@1", props: { link: linking(formId) } },
        ],
      })
    ).id;
    const site = await patch(`/v1/site?event=${eventId}`, {
      title: { en: "Fest" },
      headerButton: linking(usedId),
    });
    expect(site.status, JSON.stringify(site.body)).toBe(200);
    const app = await get<{ homeScreenId: string; screens: Record<string, unknown>[] }>(
      `/v1/app?event=${eventId}`,
    );
    homeScreenId = app.body.homeScreenId;
    const screens = app.body.screens.map((sc) =>
      sc.id === homeScreenId
        ? { ...sc, blocks: [{ id: "app-form", type: "form@1", props: { formId: usedId } }] }
        : sc,
    );
    const saved = await patch(`/v1/app?event=${eventId}`, { screens });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    // Promos need media of a given ratio through the API: rows serve here.
    const promo = async (name: string, link: unknown) =>
      (
        await rows(
          `INSERT INTO promos (org_id, event_id, name, image_id, link, schema_version)
           VALUES ($1, $2, $3, '{}', $4, 1) RETURNING id`,
          [orgId, eventId, name, JSON.stringify(link)],
        )
      )[0]!.id as string;
    promoId = await promo("Beer", {
      en: linking(usedId),
      fr: { kind: "url", url: "https://beer.example" },
    });
    await promo("Another", { en: linking(formId) });
  });

  it("gives the form's own page on the platform host, else the site's URL, else null", async () => {
    expect(await get(`/v1/forms/${usedId}/link`)).toMatchObject({
      status: 200,
      body: { url: null },
    });
    const [platform] = await rows(
      "SELECT hostname FROM site_domains WHERE event_id = $1 AND kind = 'platform'",
      [eventId],
    );
    const linkWith = (address: { baseDomain: string | null; siteUrl: string | null }) =>
      createFormsService(s.db, { secret: SECRET, address }).link(caller(), usedId);
    expect(await linkWith({ baseDomain: "odeon.example", siteUrl: null })).toEqual({
      url: `https://${platform!.hostname}.odeon.example/form/usage`,
    });
    expect(await linkWith({ baseDomain: null, siteUrl: "https://site.example/" })).toEqual({
      url: `https://site.example/form/${eventId}/usage`,
    });
  });

  it("lists the blocks and links that name the form, drafts included, and no other form's", async () => {
    const usage = await get<{ items: Record<string, unknown>[] }>(`/v1/forms/${usedId}/usage`);
    expect(usage.status, JSON.stringify(usage.body)).toBe(200);
    const page = { in: "page", id: pageId, part: null, label: "Join us", locales: [], draft: true };
    expect(usage.body.items).toEqual([
      { ...page, kind: "block", blockId: "nested" },
      { ...page, kind: "link", blockId: "btn" },
      {
        kind: "link",
        in: "site",
        id: null,
        blockId: null,
        part: "headerButton",
        label: null,
        locales: [],
        draft: false,
      },
      {
        kind: "block",
        in: "screen",
        id: homeScreenId,
        blockId: "app-form",
        part: null,
        label: expect.any(String),
        locales: [],
        draft: false,
      },
      {
        kind: "link",
        in: "promo",
        id: promoId,
        blockId: null,
        part: null,
        label: "Beer",
        locales: ["en"],
        draft: true,
      },
    ]);
    const fr = await get<{ items: { label: string }[] }>(`/v1/forms/${usedId}/usage?locale=fr`);
    expect(fr.body.items[0]!.label).toBe("Rejoignez-nous");
    const theirs = await get<{ items: Record<string, unknown>[] }>(`/v1/forms/${formId}/usage`);
    expect(theirs.body.items.map((u) => [u.in, u.kind, u.blockId])).toEqual([
      ["page", "block", "theirs"],
      ["page", "link", "theirs-btn"],
      ["promo", "link", null],
    ]);
  });

  it("are read with content:read, and a deleted form is not found", async () => {
    const forms = createFormsService(s.db, { secret: SECRET });
    const narrow = { ...caller(), scopes: ["insights:read"] };
    await expect(forms.link(narrow, usedId)).rejects.toMatchObject({
      code: "forbidden",
      details: { permission: "content:read" },
    });
    await expect(forms.listUsage(narrow, usedId)).rejects.toMatchObject({ code: "forbidden" });
    expect((await get(`/v1/forms/${usedId}/usage`, cookies.viewer)).status).toBe(200);
    const gone = await created(
      `/v1/forms?event=${eventId}`,
      form({ key: "gone", name: "Gone", status: "draft" }),
    );
    await s.request(`/v1/forms/${gone.id}`, { method: "DELETE", cookie });
    for (const path of [
      `/v1/forms/${gone.id}/link`,
      `/v1/forms/${gone.id}/usage`,
      "/v1/forms/x/link",
    ]) {
      expect((await get(path)).status, path).toBe(404);
    }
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
