/**
 * The build agent's protocol. Every call carries the agent's token
 * (`Authorization: Bearer odeon_ba_...`), which an instance admin issued; calls about a job also
 * carry the job token the claim answered (`X-Odeon-Job-Token`).
 *
 *   POST /v1/build-agent/claim                         the next build, or 204
 *   GET  /v1/build-agent/jobs/{id}/files/{sha256}      a file the manifest names
 *   GET  /v1/build-agent/jobs/{id}/credentials         the build's store credentials (real builds)
 *   PUT  /v1/build-agent/jobs/{id}/credentials/apple_dist_cert
 *                                                      the distribution certificate the build made
 *   POST /v1/build-agent/jobs/{id}/logs                log lines, redacted
 *   POST /v1/build-agent/jobs/{id}/heartbeat           renews the lease
 *   POST /v1/build-agent/jobs/{id}/status              building, built, uploaded or failed
 *   POST /v1/build-agent/jobs/{id}/artifacts           what the build produced
 *   POST /v1/build-agent/builds/{id}/review            the store's review status of an upload
 *
 * Organization sessions and OAuth tokens are not accepted here, and the agent token is accepted
 * nowhere else.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  agentDistCertInputSchema,
  artifactsInputSchema,
  claimInputSchema,
  claimSchema,
  LOG_LINE_BYTES,
  LOG_LINES_MAX,
  logInputSchema,
  reviewInputSchema,
  statusInputSchema,
  type AgentCaller,
} from "@openodeon/core";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";
import { body, json } from "./openapi.ts";

const jobParams = z.object({ id: z.string() });
const jobHeaders = z.object({
  "x-odeon-job-token": z.string().openapi({ description: "The job token the claim answered" }),
});
const ok = z.object({ ok: z.literal(true) }).openapi("BuildAgentOk");
const NO_STORE = "no-store";
/**
 * The largest log batch an agent sends: every line at its longest, each character JSON-escaped to
 * `\uXXXX` (6 bytes), with quotes and commas, and room for `from`.
 */
const LOG_BODY_MAX = LOG_LINES_MAX * (LOG_LINE_BYTES * 6 + 3) + 64;

/** Authenticates the agent of the request's token: the gate's check of `buildAgent`. */
export function buildAgentAuthenticator(deps: Pick<Container, "builds">): MiddlewareHandler<V1Env> {
  return async (c, next) => {
    c.set("agent", await deps.builds.agents.authenticate(c.req.header("authorization")));
    await next();
  };
}

export function buildAgentRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "builds">) {
  const caller = (c: Context<V1Env>): AgentCaller => c.get("agent")!;
  const jobToken = (c: Context<V1Env>) => c.req.header("x-odeon-job-token");

  app.openapi(
    createRoute({
      method: "post",
      path: "/build-agent/claim",
      operationId: "buildAgent.claim",
      tags: ["build-agent"],
      summary: "Claim the next build",
      description:
        "The oldest requested build of a platform the agent builds, or a claimed one whose lease ran out (at most three attempts, then `claim_expired`). Machines on one token each hold the build they claimed. `logFrom` is where this attempt's log lines go on from. The answer holds the frozen manifest and the job token for the other calls. 204 when there is nothing to build.",
      ...access.buildAgent,
      request: {
        body: { required: false, content: { "application/json": { schema: claimInputSchema } } },
      },
      responses: {
        200: json(claimSchema, "The claimed build"),
        204: { description: "Nothing to build" },
        ...errors(400, 401, 403),
      },
    }),
    async (c) => {
      const agent = caller(c);
      const input = (await c.req.json().catch(() => ({}))) as unknown;
      const claim = await deps.builds.agents.claim(agent, input);
      c.header("cache-control", NO_STORE);
      if (!claim) return c.body(null, 204);
      return c.json(claim, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/build-agent/jobs/{id}/files/{sha256}",
      operationId: "buildAgent.file",
      tags: ["build-agent"],
      summary: "A file the manifest names, by its sha256",
      description:
        "Bundled content (with the maps' styles, tile files and overlay images), icon and splash. The agent checks the bytes against the hash.",
      ...access.buildAgent,
      request: { params: jobParams.extend({ sha256: z.string() }), headers: jobHeaders },
      responses: {
        200: {
          description: "The file",
          content: {
            "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) },
          },
        },
        ...errors(401, 404, 409),
      },
    }),
    async (c) => {
      const agent = caller(c);
      const p = c.req.valid("param");
      const f = await deps.builds.agents.file(agent, p.id, jobToken(c), p.sha256);
      // A tile file is streamed from the file driver, never held whole.
      return c.body(f.body instanceof Uint8Array ? new Uint8Array(f.body) : f.body, 200, {
        "content-type": f.contentType,
        "content-length": String(f.size),
        "cache-control": NO_STORE,
      }) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/build-agent/jobs/{id}/credentials",
      operationId: "buildAgent.credentials",
      tags: ["build-agent"],
      summary: "The store credentials of the build the agent holds",
      description:
        "The kinds the manifest references, opened, for a real build (`409 dry_run_has_no_credentials`), and for an iOS build the event's distribution certificate (`apple_dist_cert`) when it has one: `privateKey` (PEM) and `certificate` (DER, base64) for one an agent made, `p12` (base64) and `password` for one a person stored. Keep them in memory, on disk only where a tool needs a file, and never log them. Each read is in the organization's audit log.",
      ...access.buildAgent,
      request: { params: jobParams, headers: jobHeaders },
      responses: {
        200: json(
          z
            .object({
              credentials: z.array(
                z.object({ kind: z.string(), values: z.record(z.string(), z.string()) }),
              ),
            })
            .openapi("BuildCredentials"),
          "The credentials",
        ),
        ...errors(401, 404, 409),
      },
    }),
    async (c) => {
      const agent = caller(c);
      const credentials = await deps.builds.agents.credentials(
        agent,
        c.req.valid("param").id,
        jobToken(c),
      );
      c.header("cache-control", NO_STORE);
      return c.json({ credentials }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/build-agent/jobs/{id}/credentials/apple_dist_cert",
      operationId: "buildAgent.storeDistCert",
      tags: ["build-agent"],
      summary: "Store the distribution certificate the build made",
      description:
        "A real iOS build whose event had no usable distribution certificate makes one with the App Store Connect key, and stores it here with its private key so the builds that follow sign with the same one: Apple allows a team only a few. It replaces the event's. `422 invalid_credential` when the key is not the certificate's; `409 build_takes_no_certificate` for a dry run or an Android build. In the organization's audit log, without the key.",
      ...access.buildAgent,
      request: { params: jobParams, headers: jobHeaders, body: body(agentDistCertInputSchema) },
      responses: { 200: json(ok, "Stored"), ...errors(400, 401, 404, 409, 422) },
    }),
    async (c) => {
      const agent = caller(c);
      await deps.builds.agents.storeDistCert(
        agent,
        c.req.valid("param").id,
        jobToken(c),
        c.req.valid("json"),
      );
      return c.json({ ok: true as const }, 200);
    },
  );

  // After the gate: the agent is authenticated before the body is read.
  app.post(
    "/build-agent/jobs/:id/logs",
    bodyLimit({ maxSize: LOG_BODY_MAX, onError: (c) => fail(c, 413, "payload_too_large") }),
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/build-agent/jobs/{id}/logs",
      operationId: "buildAgent.logs",
      tags: ["build-agent"],
      summary: "Append log lines",
      description:
        "Up to 500 lines from `from`, the `seq` of the first: a retried call stores nothing twice. Lines are cut at 8000 characters; the server masks the job's credentials again. Renews the lease. " +
        `A body over ${Math.round(LOG_BODY_MAX / 1_000_000)} MB is 413.`,
      ...access.buildAgent,
      request: { params: jobParams, headers: jobHeaders, body: body(logInputSchema) },
      responses: {
        200: json(
          z.object({ next: z.int(), kept: z.boolean() }).openapi("BuildLogAck"),
          "The next `from`",
        ),
        ...errors(400, 401, 404, 409, 413),
      },
    }),
    async (c) => {
      const agent = caller(c);
      return c.json(
        await deps.builds.agents.logs(
          agent,
          c.req.valid("param").id,
          jobToken(c),
          c.req.valid("json"),
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/build-agent/jobs/{id}/heartbeat",
      operationId: "buildAgent.heartbeat",
      tags: ["build-agent"],
      summary: "Renew the lease of the build the agent holds",
      description: "`409 build_cancelled` tells the agent to stop.",
      ...access.buildAgent,
      request: { params: jobParams, headers: jobHeaders },
      responses: { 200: json(ok, "Renewed"), ...errors(401, 404, 409) },
    }),
    async (c) => {
      const agent = caller(c);
      await deps.builds.agents.heartbeat(agent, c.req.valid("param").id, jobToken(c));
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/build-agent/jobs/{id}/status",
      operationId: "buildAgent.status",
      tags: ["build-agent"],
      summary: "Report the build's state",
      description:
        "`building` once the agent starts; then `built` (a dry run), `uploaded` (a real build, handed to the store) or `failed` with an `error` code. Any of them ends the job token. A failure of the machine and not of the build (`agent_error`, `http_error`, `internal`) queues the build again, up to three attempts: the answer's state is then `requested`.",
      ...access.buildAgent,
      request: { params: jobParams, headers: jobHeaders, body: body(statusInputSchema) },
      responses: {
        200: json(z.object({ state: z.string() }).openapi("BuildStateAck"), "The new state"),
        ...errors(400, 401, 404, 409),
      },
    }),
    async (c) => {
      const agent = caller(c);
      return c.json(
        await deps.builds.agents.status(
          agent,
          c.req.valid("param").id,
          jobToken(c),
          c.req.valid("json"),
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/build-agent/jobs/{id}/artifacts",
      operationId: "buildAgent.artifacts",
      tags: ["build-agent"],
      summary: "Report what the build produced",
      description: "Names, kinds, sizes and hashes. The files stay with the agent or the store.",
      ...access.buildAgent,
      request: { params: jobParams, headers: jobHeaders, body: body(artifactsInputSchema) },
      responses: { 200: json(ok, "Recorded"), ...errors(400, 401, 404, 409) },
    }),
    async (c) => {
      const agent = caller(c);
      await deps.builds.agents.artifacts(
        agent,
        c.req.valid("param").id,
        jobToken(c),
        c.req.valid("json"),
      );
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/build-agent/builds/{id}/review",
      operationId: "buildAgent.review",
      tags: ["build-agent"],
      summary: "Report the store's review status of an uploaded build",
      description:
        "The hook a store poller calls with an agent token: `processing`, `waiting_for_review`, `in_review`, `approved`, `rejected`, `live`. Only for an uploaded build (`409 build_not_uploaded`).",
      ...access.buildAgent,
      request: { params: jobParams, body: body(reviewInputSchema) },
      responses: { 200: json(ok, "Recorded"), ...errors(400, 401, 404, 409) },
    }),
    async (c) => {
      const agent = caller(c);
      await deps.builds.agents.review(agent, c.req.valid("param").id, c.req.valid("json"));
      return c.json({ ok: true as const }, 200);
    },
  );
}
