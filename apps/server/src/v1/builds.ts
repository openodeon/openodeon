/**
 * An event's native apps and their builds.
 *
 *   GET    /v1/app-identity?event=                    the identity and what a build still lacks
 *   PATCH  /v1/app-identity?event=                    changes the identity (settings:manage)
 *   GET    /v1/app-identity/credentials?event=        what identifies the store credentials
 *   PUT    /v1/app-identity/credentials/{kind}?event= stores one, sealed (credentials:manage)
 *   DELETE /v1/app-identity/credentials/{kind}?event=
 *   POST   /v1/app-identity/apple-bundle-id?event=    registers the iOS bundle id at Apple
 *   GET    /v1/builds?event=                          an event's builds, newest first
 *   POST   /v1/builds?event=                          a draft (builds:write)
 *   GET    /v1/builds/{id}
 *   PATCH  /v1/builds/{id}                            changes a draft (builds:write)
 *   DELETE /v1/builds/{id}                            deletes a draft (builds:write)
 *   POST   /v1/builds/{id}/start                      freezes the manifest and queues the build
 *   POST   /v1/builds/{id}/cancel
 *   POST   /v1/builds/{id}/promote                    queues a promotion: sends a build the store
 *                                                     has for review (all three builds:start, a
 *                                                     signed-in person only)
 *   GET    /v1/builds/{id}/manifest                   the frozen manifest, named by its sha256
 *   GET    /v1/builds/{id}/logs?cursor=               the agent's log lines, read as a tail
 *   GET    /v1/builds/{id}/artifacts/{name}/file      the store file a `file` build kept
 *
 * Credentials are never returned and have no MCP tool; starting, cancelling and promoting have
 * none either.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  androidUploadKeyInputSchema,
  appIdentityInputSchema,
  appIdentitySchema,
  appleDistCertInputSchema,
  ascApiKeyInputSchema,
  buildDraftBodySchema,
  buildDraftUpdateSchema,
  buildListQuerySchema,
  buildLogPageSchema,
  buildLogQuerySchema,
  buildPageSchema,
  buildSchema,
  playServiceAccountInputSchema,
  storeCredentialsSchema,
} from "@openodeon/core";
import { buildManifestSchema, STORE_CREDENTIAL_KINDS } from "@openodeon/schema";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { body, json } from "./openapi.ts";
import { callerOf } from "./org.ts";

const eventQuery = z.object({ event: z.string().describe("The event whose apps these are.") });
const idParam = z.object({ id: z.string() });
const kindParam = z.object({ kind: z.enum(STORE_CREDENTIAL_KINDS) });

const manifestResponseSchema = z
  .object({
    sha256: z.string().describe("The manifest's name: the sha256 of its canonical JSON"),
    manifest: buildManifestSchema.meta({ id: "BuildManifest" }),
  })
  .openapi("BuildManifestResponse");

const credentialInputSchema = z
  .union([
    ascApiKeyInputSchema,
    androidUploadKeyInputSchema,
    playServiceAccountInputSchema,
    appleDistCertInputSchema,
  ])
  .openapi("StoreCredentialInput");

export function buildRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "builds">) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/app-identity",
      operationId: "appIdentity.get",
      tags: ["builds"],
      summary: "The identity of an event's apps",
      description:
        "Needs `content:read`. Bundle and application ids, names per locale, icon and splash, version, store configuration, the rollout ring, and what a real build of each platform still lacks.",
      ...access.member("content:read"),
      request: { query: eventQuery },
      responses: { 200: json(appIdentitySchema, "The identity"), ...errors(401, 403, 404) },
    }),
    async (c) =>
      c.json(await deps.builds.apps.getIdentity(callerOf(c), c.req.valid("query").event), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/app-identity",
      operationId: "appIdentity.update",
      tags: ["builds"],
      summary: "Change the identity of an event's apps",
      description:
        "Needs `settings:manage`. A merge patch: absent fields are kept, `null` removes one. The icon and the launch screen are the app document's (`PATCH /v1/app`). Builds already started keep the identity their manifest froze.",
      ...access.member("settings:manage"),
      request: { query: eventQuery, body: body(appIdentityInputSchema) },
      responses: {
        200: json(appIdentitySchema, "The identity"),
        ...errors(400, 401, 403, 404, 422),
      },
    }),
    async (c) =>
      c.json(
        await deps.builds.apps.updateIdentity(
          callerOf(c),
          c.req.valid("query").event,
          c.req.valid("json"),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/app-identity/credentials",
      operationId: "appIdentity.credentials",
      tags: ["builds"],
      summary: "What identifies an event's store credentials",
      description:
        "Needs `settings:manage`. Never the secret parts: only ids, the key alias, the service account's address and whether each can still be opened.",
      ...access.member("settings:manage"),
      request: { query: eventQuery },
      responses: { 200: json(storeCredentialsSchema, "The credentials"), ...errors(401, 403, 404) },
    }),
    async (c) =>
      c.json(await deps.builds.apps.getCredentials(callerOf(c), c.req.valid("query").event), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/app-identity/apple-bundle-id",
      operationId: "appIdentity.registerAppleBundleId",
      tags: ["builds"],
      summary: "Register the iOS bundle id in the organizer's Apple developer account",
      description:
        "Needs `credentials:manage`. Calls App Store Connect's API with the event's `asc_api_key` and registers the identity's `iosBundleId` as an identifier of the team, unless it is there already (`created: false`), and turns on the capabilities the app is signed for, Push Notifications and Associated Domains, where the identifier lacks them. The app itself is still added by hand in App Store Connect: Apple's API has no call for it. `409 build_incomplete` without a bundle id, `409 credentials_missing` without the key, `502 apple_refused` with Apple's `status` and `detail` when Apple refuses (a revoked key, a role without the right, an identifier another team holds).",
      ...access.member("credentials:manage"),
      request: { query: eventQuery },
      responses: {
        200: json(
          z
            .object({ identifier: z.string(), created: z.boolean() })
            .openapi("AppleBundleIdRegistration"),
          "The identifier, and whether this call registered it",
        ),
        ...errors(401, 403, 404, 409, 502),
      },
    }),
    async (c) =>
      c.json(
        await deps.builds.apps.registerAppleBundleId(callerOf(c), c.req.valid("query").event),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/app-identity/credentials/{kind}",
      operationId: "appIdentity.putCredential",
      tags: ["builds"],
      summary: "Store a store credential of an event's apps",
      description:
        "Needs `credentials:manage`. `asc_api_key`: an App Store Connect API key (`issuerId`, `keyId`, `p8`). `android_upload_key`: the upload keystore (`keystore` base64, `storePassword`, `keyAlias`, `keyPassword`). `play_service_account`: a service account with access to the Play Console (`serviceAccount`). `apple_dist_cert`: an Apple Distribution certificate with its key (`p12` base64, `password`), only for an organizer who brings their own: without one the first real iOS build makes it and stores it. Sealed at rest, never returned, never logged; `422 invalid_credential` names the field that is wrong.",
      ...access.member("credentials:manage"),
      request: { params: kindParam, query: eventQuery, body: body(credentialInputSchema) },
      responses: {
        200: json(storeCredentialsSchema, "The credentials"),
        ...errors(400, 401, 403, 404, 422),
      },
    }),
    async (c) => {
      const { kind } = c.req.valid("param");
      const { event } = c.req.valid("query");
      return c.json(
        await deps.builds.apps.putCredential(callerOf(c), event, kind, c.req.valid("json")),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/app-identity/credentials/{kind}",
      operationId: "appIdentity.deleteCredential",
      tags: ["builds"],
      summary: "Remove a store credential",
      description: "Needs `credentials:manage`.",
      ...access.member("credentials:manage"),
      request: { params: kindParam, query: eventQuery },
      responses: { 204: { description: "Removed" }, ...errors(401, 403, 404) },
    }),
    async (c) => {
      const { kind } = c.req.valid("param");
      await deps.builds.apps.removeCredential(callerOf(c), c.req.valid("query").event, kind);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/builds",
      operationId: "builds.list",
      tags: ["builds"],
      summary: "An event's builds, newest first",
      description: "Needs `content:read`. Filter by `platform` and `state`; page with `cursor`.",
      ...access.member("content:read"),
      request: { query: buildListQuerySchema },
      responses: { 200: json(buildPageSchema, "A page of builds"), ...errors(400, 401, 403, 404) },
    }),
    async (c) => c.json(await deps.builds.builds.list(callerOf(c), c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/builds",
      operationId: "builds.prepare",
      tags: ["builds"],
      summary: "Prepare a build request (a draft)",
      description:
        "Needs `builds:write`. A draft changes nothing until a person starts it (`POST /builds/{id}/start`). Nobody chooses where a build goes or its store version: the server does (`target` and `version` of the build).",
      ...access.member("builds:write"),
      request: { query: eventQuery, body: body(buildDraftBodySchema) },
      responses: { 201: json(buildSchema, "The draft"), ...errors(400, 401, 403, 404) },
    }),
    async (c) =>
      c.json(
        await deps.builds.builds.createDraft(callerOf(c), {
          ...c.req.valid("json"),
          event: c.req.valid("query").event,
        }),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/builds/{id}",
      operationId: "builds.get",
      tags: ["builds"],
      summary: "A build, with its state, store review status and artifacts",
      description: "Needs `content:read`.",
      ...access.member("content:read"),
      request: { params: idParam },
      responses: { 200: json(buildSchema, "The build"), ...errors(401, 403, 404) },
    }),
    async (c) => c.json(await deps.builds.builds.get(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/builds/{id}",
      operationId: "builds.updateDraft",
      tags: ["builds"],
      summary: "Change a draft",
      description: "Needs `builds:write`. Only a draft (`409 build_not_draft`).",
      ...access.member("builds:write"),
      request: { params: idParam, body: body(buildDraftUpdateSchema) },
      responses: { 200: json(buildSchema, "The draft"), ...errors(400, 401, 403, 404, 409) },
    }),
    async (c) =>
      c.json(
        await deps.builds.builds.updateDraft(
          callerOf(c),
          c.req.valid("param").id,
          c.req.valid("json"),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/builds/{id}",
      operationId: "builds.deleteDraft",
      tags: ["builds"],
      summary: "Delete a draft",
      description: "Needs `builds:write`. Only a draft (`409 build_not_draft`).",
      ...access.member("builds:write"),
      request: { params: idParam },
      responses: { 204: { description: "Deleted" }, ...errors(401, 403, 404, 409) },
    }),
    async (c) => {
      await deps.builds.builds.deleteDraft(callerOf(c), c.req.valid("param").id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/builds/{id}/start",
      operationId: "builds.start",
      tags: ["builds"],
      summary: "Start a build",
      description:
        "Needs `builds:start`, held by a signed-in person: a token or an MCP client is refused (`403`). The build goes to testers (TestFlight, or Play's internal testing track), or is an Android `file` while Play does not take the app's builds (the build's `target`); it reaches store review by a promotion (`POST /builds/{id}/promote`). Its `version` is the identity's, raised to the next one when that version was already sent for review. Freezes the manifest (identity, icon and splash, the bundled content of every enabled locale, credential references, toolchain) and queues the build for an agent. `409 build_incomplete` lists what is `missing`; `409 build_number_taken` gives the `highest` build number so far. On an event with a domain the app would call the API there: the domain is first asked for the event's pointer, and `409 api_domain_unreachable` gives the `url` and the `reason` (`unreachable` with a `detail`, `status` with the `status`, or `not_this_event`) when it does not answer it from this install. A build that is signed first asks the store, with the event's credential: `409 store_refused` gives the `store` (`apple` or `play`) and the `reason`: `key` (the store does not take the credential), `access` (the credential may not do this), `bundle_id` (Apple has no identifier with the bundle id) or `app` (the store has no app with this id). A store that does not answer refuses nothing.",
      ...access.member("builds:start"),
      request: { params: idParam },
      responses: { 200: json(buildSchema, "The build, requested"), ...errors(401, 403, 404, 409) },
    }),
    async (c) => c.json(await deps.builds.builds.start(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/builds/{id}/cancel",
      operationId: "builds.cancel",
      tags: ["builds"],
      summary: "Cancel a build that has not finished",
      description:
        "Needs `builds:start`, held by a signed-in person. The agent building it stops at its next call.",
      ...access.member("builds:start"),
      request: { params: idParam },
      responses: { 200: json(buildSchema, "The build, cancelled"), ...errors(401, 403, 404, 409) },
    }),
    async (c) => c.json(await deps.builds.builds.cancel(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/builds/{id}/promote",
      operationId: "builds.promote",
      tags: ["builds"],
      summary: "Send a build the store already has for store review",
      description:
        "Needs `builds:start`, held by a signed-in person: a token or an MCP client is refused (`403`). `id` is a build the store has: one uploaded with target `internal` (in TestFlight, or on the Play testing track), or an Android `file` build that ended `built`, whose file a person uploaded to the testing track. Queues a promotion of it and answers that new build: target `store`, the same version and build number, `promotes` naming `id`. An agent compiles nothing for it: it submits the build number for App Store review, or promotes the version code from the testing track to production, and the promotion ends `uploaded`. `409 build_not_promotable` for any other build (a draft, a dry run, a promotion, one that failed or went to another target); `409 build_already_promoted` with the `build` that promotes it while one is queued, running or uploaded (a failed or cancelled one may be tried again); `409 build_incomplete` lists the upload credentials that are `missing`. The store is asked first, as at a build's start: `409 store_refused` with the `store` and the `reason`.",
      ...access.member("builds:start"),
      request: { params: idParam },
      responses: {
        200: json(buildSchema, "The promotion, requested"),
        ...errors(401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await deps.builds.builds.promote(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/builds/{id}/manifest",
      operationId: "builds.manifest",
      tags: ["builds"],
      summary: "The frozen manifest of a started build",
      description:
        "Needs `content:read`. It names credentials, never their values. `409 build_not_started` for a draft.",
      ...access.member("content:read"),
      request: { params: idParam },
      responses: {
        200: json(manifestResponseSchema, "The manifest and its name"),
        ...errors(401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await deps.builds.builds.manifest(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/builds/{id}/artifacts/{name}/file",
      operationId: "builds.artifactFile",
      tags: ["builds"],
      summary: "The file of an artifact the server keeps",
      description:
        "Needs `content:read`. The store file (`.aab`, `.ipa`) of a build whose target is `file`, as a download: the artifacts of a build say which is `stored`. `404 not_found` for an artifact whose file stayed on the build machine or in the store, and once the event's next `file` build of the platform replaced it.",
      ...access.member("content:read"),
      request: { params: idParam.extend({ name: z.string() }) },
      responses: {
        200: {
          description: "The file",
          content: {
            "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) },
          },
        },
        ...errors(401, 403, 404),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      const f = await deps.builds.builds.artifactFile(callerOf(c), p.id, p.name);
      return c.body(f.body, 200, {
        "content-type": "application/octet-stream",
        "content-length": String(f.size),
        // The name is the agent's, of `[A-Za-z0-9._-]` only.
        "content-disposition": `attachment; filename="${f.name}"`,
        "cache-control": "private, no-store",
      }) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/builds/{id}/logs",
      operationId: "builds.listLogs",
      tags: ["builds"],
      summary: "The log lines of a build",
      description:
        "Needs `content:read`. Lines after `after` in order, redacted by the agent and again by the server. Poll with the `last` returned until `done`.",
      ...access.member("content:read"),
      request: { params: idParam, query: buildLogQuerySchema },
      responses: { 200: json(buildLogPageSchema, "Log lines"), ...errors(400, 401, 403, 404) },
    }),
    async (c) =>
      c.json(
        await deps.builds.builds.logs(callerOf(c), c.req.valid("param").id, c.req.valid("query")),
        200,
      ),
  );
}
