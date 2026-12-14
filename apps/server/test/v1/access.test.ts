// Who may call each /v1 operation (src/v1/access.ts): every operation of the OpenAPI document
// declares it, and the gate refuses a caller before the route's validators read the request.
import { randomUUID } from "node:crypto";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createDb } from "@openodeon/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACCESS, access, gate, type Access } from "../../src/v1/access.ts";
import type { V1Env } from "../../src/v1/env.ts";
import { openApiDocument } from "../../src/v1/index.ts";
import { authorize, startMcpServer, type McpTestServer } from "../mcp/harness.ts";

/** The operations anyone may call. Adding a public operation means adding it here. */
const PUBLIC = [
  "GET /app/draft",
  "GET /app/draft/live",
  "POST /app/link-claim",
  "GET /devices/challenge",
  "GET /events/{id}/availability",
  "GET /events/{id}/checkout",
  // A code is checked by whoever has it, rate-limited per sender.
  "POST /events/{id}/codes/check",
  // A check-in device's pairing: the pairing code is the credential.
  "POST /checkin/pair",
  // Buyers' orders and tickets: their token is the credential.
  "GET /events/{id}/orders/challenge",
  "POST /events/{id}/orders",
  "POST /events/{id}/orders/lookup",
  "GET /events/{id}/orders/{token}",
  "PATCH /events/{id}/orders/{token}",
  "DELETE /events/{id}/orders/{token}",
  "POST /events/{id}/orders/{token}/pay",
  "POST /events/{id}/orders/{token}/confirm",
  "GET /events/{id}/orders/{token}/calendar",
  "GET /events/{id}/tickets/{token}",
  "PATCH /events/{id}/tickets/{token}",
  // A pass's manage token books its sessions.
  "GET /events/{id}/tickets/{token}/sessions",
  "POST /events/{id}/tickets/{token}/bookings",
  "DELETE /events/{id}/tickets/{token}/bookings/{bookingId}",
  // Stripe's signature is the credential.
  "POST /webhooks/stripe/{accountId}",
  "POST /webhooks/stripe-app",
  "POST /devices",
  "GET /feeds/activities",
  "GET /feeds/activity-types",
  "GET /feeds/articles",
  "GET /feeds/categories",
  "GET /feeds/collections",
  "GET /feeds/collections/{key}",
  "GET /feeds/faqs",
  "GET /feeds/forms",
  "GET /feeds/map-features",
  "GET /feeds/maps",
  "GET /feeds/media",
  "GET /feeds/pages",
  "GET /feeds/participants",
  "GET /feeds/partners",
  "GET /feeds/places",
  "GET /feeds/promos",
  "GET /feeds/seasons",
  "GET /feeds/sessions",
  "GET /feeds/tags",
  "GET /feeds/ticket-types",
  "GET /forms/{id}/challenge",
  "POST /forms/{id}/submissions",
  "POST /hits",
  // The token in the query is the credential.
  "PUT /media/upload-links/file",
  // The signature in the query is the credential.
  "GET /instance/exports/{exportId}/archive",
  "GET /live",
  "GET /map-styles/{name}",
  "GET /map-tiles/{org}/{file}",
  "GET /media-files/{org}/{id}/{signature}",
  "GET /media-files/{org}/{id}/{signature}/{variant}",
  "GET /site/draft",
  "GET /site/host",
  "GET /snapshots/current",
  "GET /snapshots/{name}",
].sort();

interface Operation {
  method: string;
  path: string;
  access: Access | undefined;
}

const operations: Operation[] = Object.entries(openApiDocument().paths ?? {}).flatMap(
  ([path, item]) =>
    Object.entries(item as Record<string, Record<string, unknown>>)
      .filter(([method]) => ["get", "post", "put", "patch", "delete"].includes(method))
      .map(([method, op]) => ({
        method: method.toUpperCase(),
        path,
        access: op[ACCESS] as Access | undefined,
      })),
);
const name = (o: Operation) => `${o.method} ${o.path}`;
const withBody = (method: string) => ["POST", "PUT", "PATCH"].includes(method);

let s: McpTestServer;
let owner: string;
let orgId: string;
/** A member whose role grants nothing, and who is not an instance admin. */
let nobody: string;
/** Bearer tokens of the owner for /v1, narrowed to one scope each. */
let reader: string;
let insights: string;

/** The operation, with every path parameter a fresh uuid and, when it takes one, a body no schema accepts. */
function send(o: Operation, headers: Record<string, string> = {}) {
  const path = o.path.replaceAll(/\{[^}]+\}/g, () => randomUUID());
  return s.app.request(`${s.base}/v1${path}`, {
    method: o.method,
    headers: { ...headers, ...(withBody(o.method) ? { "content-type": "application/json" } : {}) },
    ...(withBody(o.method) ? { body: "{not json" } : {}),
  });
}

beforeAll(async () => {
  s = await startMcpServer();
  owner = await s.signIn("owner@access.test");
  orgId = await s.createOrg(owner, "access");
  nobody = await s.memberWithRole("nobody@access.test", orgId, "guest");
  await s.setMcp(true);
  const token = async (scope: string) =>
    (await authorize(s, owner, { name: scope, scope, resource: "v1" })).provider.saved!
      .access_token;
  reader = await token("content:read");
  insights = await token("insights:read");
});

afterAll(async () => {
  await s?.close();
});

describe("the declarations", () => {
  it("cover every operation of the document", () => {
    expect(operations.length).toBeGreaterThan(300);
    expect(operations.filter((o) => !o.access).map(name)).toEqual([]);
  });

  it("make public exactly the listed operations", () => {
    const pub = operations.filter((o) => o.access?.caller === "public");
    expect(pub.map(name).sort()).toEqual(PUBLIC);
    const document = openApiDocument();
    for (const o of pub) {
      expect(document.paths![o.path]![o.method.toLowerCase() as "get"]!.security).toBe(undefined);
    }
  });
});

describe("the gate", () => {
  it("answers 401 to a caller without credentials, before reading the body", async () => {
    for (const o of operations.filter((o) => o.access?.caller !== "public")) {
      const res = await send(o);
      const body = (await res.json()) as { error: { code: string } };
      expect(res.status, `${name(o)}: ${JSON.stringify(body)}`).toBe(401);
      expect(body.error.code, name(o)).toMatch(/unauthenticated|_unauthorized$/);
    }
  });

  it("answers 403 to a token without the declared permission, before reading the body", async () => {
    const members = operations.filter((o) => o.access?.caller === "member");
    expect(members.length).toBeGreaterThan(250);
    for (const o of members) {
      const anyOf = (o.access as Extract<Access, { caller: "member" }>).anyOf;
      const [token, scope] = anyOf.includes("content:read")
        ? [insights, "insights:read"]
        : [reader, "content:read"];
      expect(anyOf).not.toContain(scope);
      const res = await send(o, { authorization: `Bearer ${token}` });
      expect(await res.json(), name(o)).toEqual({
        error: { code: "forbidden", permission: anyOf[0] },
      });
      expect(res.status, name(o)).toBe(403);
    }
  });

  it("answers 403 to a member whose role grants nothing, and records the refusal", async () => {
    for (const o of operations) {
      const caller = o.access?.caller;
      if (caller !== "member" && caller !== "instanceAdmin" && caller !== "operator") continue;
      const res = await send(o, { cookie: nobody, origin: s.base });
      const body = (await res.json()) as { error: { code: string; permission?: string } };
      expect(res.status, `${name(o)}: ${JSON.stringify(body)}`).toBe(403);
      expect(body.error.permission, name(o)).toBe(
        caller === "member"
          ? (o.access as Extract<Access, { caller: "member" }>).anyOf[0]
          : "instance_admin",
      );
    }
    const denied = await s.owner<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_log a JOIN users u ON u.id = a.actor_user_id
       WHERE a.action = 'access.denied' AND u.email = 'nobody@access.test'`,
    );
    expect(denied.rows[0]!.n).toBe(operations.filter((o) => o.access?.caller === "member").length);
  });

  it("refuses a route that declares nothing, and serves one that does", async () => {
    const app = new OpenAPIHono<V1Env>();
    const pass = async (_c: unknown, next: () => Promise<void>) => next();
    app.use(
      gate(
        app,
        { db: createDb(s.pool) },
        {
          member: pass,
          instanceAdmin: pass,
          operator: pass,
          device: pass,
          buildAgent: pass,
          scanner: pass,
        },
      ),
    );
    const ok = {
      200: { description: "ok", content: { "application/json": { schema: z.object({}) } } },
    };
    app.openapi(
      createRoute({ method: "get", path: "/open", ...access.public, responses: ok }),
      (c) => c.json({}, 200),
    );
    app.openapi(createRoute({ method: "get", path: "/undeclared", responses: ok }), (c) =>
      c.json({}, 200),
    );
    expect((await app.request("/open")).status).toBe(200);
    const res = await app.request("/undeclared");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "forbidden" } });
    expect((await app.request("/elsewhere")).status).toBe(404);
  });
});
