/**
 * Forms beyond their resources.
 *
 * Public, with no session, for the website (whose `/_/forms/*` routes forward here) and the apps
 * (on an event's domain under `/_/api`, `APP_API_PATHS`):
 *
 *   GET  /v1/forms/{id}/challenge      a proof-of-work challenge for a public form
 *   POST /v1/forms/{id}/submissions    a visitor's answers, with the solved challenge
 *
 * For staff, with `content:read`, for the admin's Share panel and "Shown on":
 *
 *   GET  /v1/forms/{id}/link           the address of the form's own page
 *   GET  /v1/forms/{id}/usage          where the form is shown or linked from
 *
 * For staff, with `forms:read`:
 *
 *   GET  /v1/form-submissions/export?form=   a form's submissions as CSV
 *   GET  /v1/form-submissions/counts?event=  how many submissions each form of an event holds
 *   GET  /v1/forms/{id}/summary              what a form's submissions of a range of days say
 *
 * The forms themselves, their settings and the submissions are resources (content.ts). These
 * routes are registered before them, so `export` and `counts` are not taken for a submission's
 * id, nor `link`, `usage` and `summary` by a form's routes.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  FORM_BODY_MAX,
  formChallengeSchema,
  formSubmissionCountsSchema,
  formSubmitSchema,
  formSummarySchema,
  formUsageListSchema,
  ServiceError,
  type PublicForm,
} from "@openodeon/core";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { clientAddress } from "../client-address.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";
import { callerOf } from "./org.ts";

const idParam = z.object({ id: z.string() });
const formParam = z.object({ id: z.string().openapi({ description: "The form's id" }) });

const formLinkSchema = z
  .object({
    url: z
      .string()
      .nullable()
      .describe(
        "`https://{host}/form/{key}` on the event's canonical host, else `{ODEON_SITE_URL}/form/{eventId}/{key}`; null when the install has neither a base domain nor a site URL.",
      ),
  })
  .meta({ id: "FormLink" });

/** The public form a request names, found before its body is read. */
type SubmitEnv = V1Env & { Variables: { form: PublicForm } };

export function formRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "forms">) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/forms/{id}/challenge",
      operationId: "forms.challenge",
      tags: ["forms"],
      summary: "A proof-of-work challenge for posting to a public form",
      description:
        "Public. Find `n` such that sha256(`{challenge}:{n}`) starts with `bits` zero bits, and send `{challenge}:{n}` as `pow` with the submission. A challenge is good for 20 minutes and for one submission.",
      ...access.public,
      request: { params: idParam },
      responses: {
        200: {
          description: "The challenge. Never cached.",
          content: { "application/json": { schema: formChallengeSchema } },
        },
        ...errors(404),
      },
    }),
    async (c) => {
      const challenge = await deps.forms.challenge(c.req.valid("param").id);
      c.header("cache-control", "no-store");
      return c.json(challenge, 200);
    },
  );

  // The checks run in this order: the form, then the size of the body, then the rest.
  const submissions = "/forms/:id/submissions";
  app.post(submissions, async (c: Context<SubmitEnv>, next) => {
    c.set("form", await deps.forms.find(c.req.param("id")!));
    await next();
  });
  app.post(
    submissions,
    bodyLimit({ maxSize: FORM_BODY_MAX, onError: (c) => fail(c, 413, "payload_too_large") }),
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/forms/{id}/submissions",
      operationId: "forms.submit",
      tags: ["forms"],
      summary: "Send a visitor's answers to a public form",
      description:
        "Public. Checked in this order: the form is public (404 `form_not_found`), the body is at most 64 KB (413), the form is open (409 `form_closed`: its `closesAt` has not passed and it holds fewer submissions that are not deleted than its `maxSubmissions`), the rate limits (429 `rate_limited`, with `Retry-After`), the proof of work (422 `challenge_invalid`), the answers (422 `invalid_submission`, with `fields: [{ key, code }]`, `code` one of `required`, `email`, `option`, `too_long`, `consent`, `phone`, `number`, `range`, `date`, `duplicate`; the consent box is the key `_consent`). Only the fields that show are checked and stored: a layout element (`info`, `step`) takes no answer, and a field is hidden with its step or by its `showIf`. The answer of a `text`, `email`, `phone`, `number` or `date` field is stored on one line: each run of line breaks in it becomes a space. `duplicate` names the first email field whose address a submission of a form with `onePerEmail` that is not deleted already holds, whatever its case. A deleted submission frees its place and its address. The sender's address is read from `X-Forwarded-For` and only its /24 or /48 prefix is kept. The first rate limit is 5 posts per form and address prefix in 10 minutes. The second is 1,000 posts per form in an hour.",
      ...access.public,
      request: {
        params: idParam,
        body: { required: true, content: { "application/json": { schema: formSubmitSchema } } },
      },
      responses: {
        204: { description: "Stored" },
        ...errors(400, 404, 409, 413, 422, 429),
      },
    }),
    async (c) => {
      try {
        const form = (c as unknown as Context<SubmitEnv>).get("form");
        await deps.forms.submit(form, c.req.valid("json"), {
          // Behind the trusted proxies. Null when nothing names an address: such posts
          // are stored without a prefix and share one rate-limit window per form.
          address: clientAddress(c),
          userAgent: c.req.header("user-agent") ?? null,
        });
      } catch (err) {
        if (err instanceof ServiceError && typeof err.details.retryAfter === "number") {
          c.header("retry-after", String(err.details.retryAfter));
        }
        throw err;
      }
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/forms/{id}/link",
      operationId: "forms.link",
      tags: ["forms"],
      summary: "The address of a form's own page",
      description:
        "Needs `content:read`. The link to share: the form's own page on the event's canonical host (its primary custom name, else its platform hostname), else under the event's id on the install's site URL. Given whatever the form's status: the page answers only while the form is public. An unknown or deleted form is `not_found`, as for `GET /v1/forms/{id}`.",
      ...access.member("content:read"),
      request: { params: formParam },
      responses: {
        200: {
          description: "The link",
          content: { "application/json": { schema: formLinkSchema } },
        },
        ...errors(401, 403, 404),
      },
    }),
    async (c) => c.json(await deps.forms.link(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/forms/{id}/usage",
      operationId: "forms.listUsage",
      tags: ["forms"],
      summary: "List where a form is shown or linked from",
      description:
        "Needs `content:read`. In the form's event, drafts included: a form block naming it in a page's or an app screen's blocks, at any depth (`kind: block`), and a link that opens it (`kind: link`) in a block, the site document, the app document or a promo, with the locales of a promo's link. One entry per block or document part, with what holds it, its label (a title in `locale`, else the event's default locale) and whether it is a draft. Ordered: pages by position, the site document, screens in the app's order, the app document, promos by name. Not paginated: an event has few pages. An unknown or deleted form is `not_found`, as for `GET /v1/forms/{id}`.",
      ...access.member("content:read"),
      request: {
        params: formParam,
        query: z.object({
          locale: z
            .string()
            .optional()
            .describe("The locale of the labels; the event's default locale when absent."),
        }),
      },
      responses: {
        200: {
          description: "Where the form is used",
          content: { "application/json": { schema: formUsageListSchema } },
        },
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(
        await deps.forms.listUsage(callerOf(c), c.req.valid("param").id, {
          locale: c.req.valid("query").locale,
        }),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/form-submissions/export",
      operationId: "formSubmissions.export",
      tags: ["form-submissions"],
      summary: "A form's submissions as CSV",
      description:
        "Needs `forms:read`. Columns: `createdAt`, `locale`, `source`, the form's fields in order by key (its `info` and `step` elements are no columns), then keys only older submissions have, `consent`, `handledAt`. The values of a `multiselect` are joined with `; `. Deleted submissions are left out. A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet does not run it as a formula; a plain decimal number below zero (`-5`, `-12.5`) is left as it is. A phone number written with a leading `+` therefore reads `'+34 600 123 456`. Writes one audit log entry with the count.",
      ...access.member("forms:read"),
      request: { query: z.object({ form: z.string().describe("The form (uuid).") }) },
      responses: {
        200: { description: "The file", content: { "text/csv": { schema: z.string() } } },
        ...errors(400, 401, 403, 404),
      },
    }),
    (async (c: Context<V1Env>) => {
      const file = await deps.forms.exportSubmissions(callerOf(c), c.req.query("form"));
      const chunks = file.chunks[Symbol.asyncIterator]();
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await chunks.next();
          if (next.done) controller.close();
          else controller.enqueue(encoder.encode(next.value));
        },
      });
      return c.body(body, 200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${file.formKey}-submissions.csv"`,
        "cache-control": "no-store",
      });
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/form-submissions/counts",
      operationId: "formSubmissions.counts",
      tags: ["form-submissions"],
      summary: "How many submissions each form of an event holds",
      description:
        "Needs `forms:read`. One entry per form of the event that is not deleted, those without a submission included, ordered by form id. Deleted submissions are not counted. `open` counts those not marked handled, `last7Days` those sent in the last 7 days.",
      ...access.member("forms:read"),
      request: { query: z.object({ event: z.string().describe("The event (uuid).") }) },
      responses: {
        200: {
          description: "The counts",
          content: { "application/json": { schema: formSubmissionCountsSchema } },
        },
        ...errors(400, 401, 403),
      },
    }),
    async (c) => c.json(await deps.forms.counts(callerOf(c), c.req.valid("query").event), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/forms/{id}/summary",
      operationId: "forms.summary",
      tags: ["forms"],
      summary: "What a form's submissions of a range of days say",
      description:
        "Needs `forms:read`. Over the form's submissions sent from `from` to `to`, both days included, that are not deleted: how many, how many are not handled, a count for every day of the range, per source and per locale (most first), and per field that takes an answer: how many answered, and by type the count of each option (`select`, `multiselect`), ticked and not (`checkbox`), the smallest, largest and average (`number`), or the 5 most recent answers (`text`, `textarea`, `email`, `phone`, `date`). Days are those of `timeZone`. Without `to` the range ends today; without `from` it starts 13 days before its end. A range of more than 366 days, or one that ends before it starts, is `invalid_query` on `from`. An unknown or deleted form is `not_found`.",
      ...access.member("forms:read"),
      request: {
        params: formParam,
        query: z.object({
          from: z.string().optional().describe("The first day, `YYYY-MM-DD`."),
          to: z.string().optional().describe("The last day, `YYYY-MM-DD`."),
          timeZone: z
            .string()
            .optional()
            .describe("The IANA time zone the days are in. UTC when absent."),
        }),
      },
      responses: {
        200: {
          description: "The summary",
          content: { "application/json": { schema: formSummarySchema } },
        },
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(
        await deps.forms.summary(callerOf(c), c.req.valid("param").id, c.req.valid("query")),
        200,
      ),
  );
}
