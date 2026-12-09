/**
 * App installs and their favorites. Public, with no session: an install registers with
 * a proof of work, then authenticates every call with `Authorization: Bearer <secret>`.
 *
 *   GET    /v1/devices/challenge?event=     a proof-of-work challenge for registering
 *   POST   /v1/devices                      register an install
 *   GET    /v1/devices/{id}                 the install as the server holds it
 *   PATCH  /v1/devices/{id}                 token, locale, permission, topics, app version
 *   DELETE /v1/devices/{id}                 the install and everything attached to it
 *   GET    /v1/devices/{id}/favorites       the install's favorites
 *   POST   /v1/devices/{id}/favorites       favorites merged last-writer-wins, the set back
 *   POST   /v1/devices/{id}/stats           the install's usage counters, added to the event's
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  DEVICE_BODY_MAX,
  deviceRegisteredSchema,
  deviceRegisterSchema,
  deviceSchema,
  deviceUpdateSchema,
  FAVORITES_BODY_MAX,
  favoritesMergeSchema,
  favoritesSchema,
  formChallengeSchema,
  ServiceError,
  type DeviceAuth,
} from "@openodeon/core";
import { STATS_BODY_MAX, statsBodySchema } from "@openodeon/schema";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { clientAddress } from "../client-address.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";

const idParam = z.object({ id: z.string() });
const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});

const AUTH_TEXT =
  "Authenticated with the install's secret: `Authorization: Bearer <secret>`. `401 device_unauthorized` when the install is unknown or the secret wrong: register again. Limited to 120 calls per install in 10 minutes (429 `rate_limited`, with `Retry-After`).";

/** Runs `fn`, answering a rate limit's `Retry-After` as a header too. */
async function guarded<T>(c: Context, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ServiceError && typeof err.details.retryAfter === "number") {
      c.header("retry-after", String(err.details.retryAfter));
    }
    throw err;
  }
}

/** The bearer token of a request, or null. */
export function bearer(c: Context): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
  return m ? m[1]! : null;
}

/** Authenticates the install of the path's `id` with its secret: the gate's check of `device`. */
export function deviceAuthenticator(deps: Pick<Container, "devices">): MiddlewareHandler<V1Env> {
  return async (c, next) => {
    // A code's claim, which an app asks every few seconds, is counted apart.
    const bucket = /\/devices\/[^/]+\/claims$/.test(c.req.path) ? "claims" : undefined;
    c.set("device", await deps.devices.authenticate(c.req.param("id") ?? "", bearer(c), bucket));
    await next();
  };
}

export function deviceRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "devices">) {
  const authed = (c: Context<V1Env>): DeviceAuth => c.get("device")!;

  app.openapi(
    createRoute({
      method: "get",
      path: "/devices/challenge",
      operationId: "devices.challenge",
      tags: ["devices"],
      summary: "A proof-of-work challenge for registering an install",
      description:
        "Public. Find `n` such that sha256(`{challenge}:{n}`) starts with `bits` zero bits, and send `{challenge}:{n}` as `pow` when registering. A challenge is good for 20 minutes and once.",
      ...access.public,
      request: { query: z.object({ event: z.string().describe("The event (uuid).") }) },
      responses: {
        200: json(formChallengeSchema, "The challenge. Never cached."),
        ...errors(404),
      },
    }),
    async (c) => {
      const challenge = await deps.devices.challenge(c.req.valid("query").event);
      c.header("cache-control", "no-store");
      return c.json(challenge, 200);
    },
  );

  app.post(
    "/devices",
    bodyLimit({ maxSize: DEVICE_BODY_MAX, onError: (c) => fail(c, 413, "payload_too_large") }),
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/devices",
      operationId: "devices.register",
      tags: ["devices"],
      summary: "Register an app install",
      description:
        "Public. `event` is the event the app is for. Checked in this order: the body (400 `invalid_body` with `field`; at most 8 KB, else 413), the event exists (404 `event_not_found`), the rate limits (429 `rate_limited`, with `Retry-After`: 300 per event and address prefix and 20,000 per event in 10 minutes), the proof of work (422 `challenge_invalid`). Answers the install's `id` and `secret`, shown once: keep both in the Keychain or Keystore. A push token given here is taken from any other install of the event that held it.",
      ...access.public,
      request: {
        query: z.object({ event: z.string().describe("The event (uuid).") }),
        body: {
          required: true,
          content: { "application/json": { schema: deviceRegisterSchema } },
        },
      },
      responses: {
        201: json(deviceRegisteredSchema, "Registered"),
        ...errors(400, 404, 413, 422, 429),
      },
    }),
    async (c) =>
      guarded(c, async () => {
        const out = await deps.devices.register(c.req.valid("query").event, c.req.valid("json"), {
          address: clientAddress(c),
        });
        c.header("cache-control", "no-store");
        return c.json(out, 201);
      }),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/devices/{id}",
      operationId: "devices.get",
      tags: ["devices"],
      summary: "The install as the server holds it",
      description: AUTH_TEXT,
      ...access.device,
      request: { params: idParam },
      responses: { 200: json(deviceSchema, "The install"), ...errors(401, 429) },
    }),
    async (c) => guarded(c, async () => c.json(await deps.devices.get(authed(c)), 200)),
  );

  app.patch(
    "/devices/:id",
    bodyLimit({ maxSize: DEVICE_BODY_MAX, onError: (c) => fail(c, 413, "payload_too_large") }),
  );
  app.openapi(
    createRoute({
      method: "patch",
      path: "/devices/{id}",
      operationId: "devices.update",
      tags: ["devices"],
      summary: "Update an install",
      description: `Send what changed: a new push token, the locale, the notification permission, topics, the app version after an update. \`null\` removes \`pushToken\`, \`timeZone\` or \`build\`. Send it at least once a day while the app is used: an install with no push token and no call for 400 days is deleted. ${AUTH_TEXT}`,
      ...access.device,
      request: {
        params: idParam,
        body: { required: true, content: { "application/json": { schema: deviceUpdateSchema } } },
      },
      responses: { 200: json(deviceSchema, "The install"), ...errors(400, 401, 413, 429) },
    }),
    async (c) =>
      guarded(c, async () => {
        const auth = authed(c);
        return c.json(await deps.devices.update(auth, c.req.valid("json")), 200);
      }),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/devices/{id}",
      operationId: "devices.delete",
      tags: ["devices"],
      summary: "Delete an install and everything attached to it",
      description: `Deletes the install, its favorites, its delivery records, its claims of orders and tickets and its verified address with any code waiting, at once. ${AUTH_TEXT}`,
      ...access.device,
      request: { params: idParam },
      responses: { 204: { description: "Deleted" }, ...errors(401, 429) },
    }),
    async (c) =>
      guarded(c, async () => {
        await deps.devices.remove(authed(c));
        return c.body(null, 204);
      }),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/devices/{id}/favorites",
      operationId: "devices.favorites",
      tags: ["devices"],
      summary: "An install's favorites",
      description: `Every entry the server holds, un-favorites included, sorted by \`itemId\`. ${AUTH_TEXT}`,
      ...access.device,
      request: { params: idParam },
      responses: { 200: json(favoritesSchema, "The favorites"), ...errors(401, 429) },
    }),
    async (c) =>
      guarded(c, async () => c.json({ favorites: await deps.devices.favorites(authed(c)) }, 200)),
  );

  app.post(
    "/devices/:id/favorites",
    bodyLimit({ maxSize: FAVORITES_BODY_MAX, onError: (c) => fail(c, 413, "payload_too_large") }),
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/devices/{id}/favorites",
      operationId: "devices.mergeFavorites",
      tags: ["devices"],
      summary: "Merge favorites into an install's set",
      description: `Merges up to 500 entries into the stored set, last writer wins (per item the greater \`updatedAt\`, then \`deviceId\`, then \`favorite\`, as openodeon-sync merges), and answers the whole merged set. Sending the same entries again changes nothing. Every entry's \`deviceId\` is the install's id (422 \`device_mismatch\` with \`index\`). A set holds at most 5,000 entries (422 \`too_many_favorites\`). ${AUTH_TEXT}`,
      ...access.device,
      request: {
        params: idParam,
        body: {
          required: true,
          content: { "application/json": { schema: favoritesMergeSchema } },
        },
      },
      responses: {
        200: json(favoritesSchema, "The merged set"),
        ...errors(400, 401, 413, 422, 429),
      },
    }),
    async (c) =>
      guarded(c, async () => {
        const auth = authed(c);
        const merged = await deps.devices.mergeFavorites(auth, c.req.valid("json").favorites);
        return c.json({ favorites: merged }, 200);
      }),
  );

  app.post(
    "/devices/:id/stats",
    bodyLimit({ maxSize: STATS_BODY_MAX, onError: (c) => fail(c, 413, "payload_too_large") }),
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/devices/{id}/stats",
      operationId: "devices.addStats",
      tags: ["devices"],
      summary: "Add an install's usage counters to the event's",
      description: `Sums per UTC hour, metric, kind and ref id, added to the event's counters in one transaction. The \`d\` flag marks the install's first count of a day local to the current edition's time zone (the snapshot's \`event.timeZone\`). Nothing else is kept: not the install's id, not the time of the call. Limits, each refused with 400 \`invalid_body\` and its \`field\`: at most 200 counts over all hours, an hour (\`YYYY-MM-DDTHH\`, UTC) no older than seven days and no more than one hour ahead of the server's clock, \`n\` at most 10,000 (86,400 for \`session_seconds\`), a ref id of at most 64 characters (\`[A-Za-z0-9_-]\`), a kind that fits the metric, \`k\` and \`id\` together or not at all. A body over 16 KB is 413. Keep the rows until this answers 204: sending them twice counts them twice. When the live app's \`measurement\` is \`off\`, the call answers 204 and adds nothing. ${AUTH_TEXT}`,
      ...access.device,
      request: {
        params: idParam,
        body: { required: true, content: { "application/json": { schema: statsBodySchema } } },
      },
      responses: { 204: { description: "Added" }, ...errors(400, 401, 413, 429) },
    }),
    async (c) =>
      guarded(c, async () => {
        const auth = authed(c);
        await deps.devices.addStats(auth, c.req.valid("json"));
        return c.body(null, 204);
      }),
  );
}
