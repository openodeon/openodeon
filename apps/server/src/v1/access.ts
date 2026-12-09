/**
 * Who may call each `/v1` operation. Every route declares it with one of `access`'s
 * values, spread into its `createRoute`: the value sets the operation's OpenAPI `security` and its
 * `x-odeon-access`. `gate`, the first middleware of `/v1` after the request id and the client
 * header, finds the route a request matched, authenticates the caller its declaration names and
 * checks the permission, before the route's validators read anything and before its handler runs.
 * A route without a declaration is refused (403 `forbidden`), never served.
 *
 * Callers:
 *
 * - `public`: no credentials. A route whose own token is in the request (a preview link, a signed
 *   export link) is public here and checks the token itself.
 * - `device`: an app install's secret (`Authorization: Bearer`), for the install in the path.
 * - `buildAgent`: a build agent's token (`odeon_ba_...`).
 * - `scanner`: a paired check-in device's token (`odeon_cd_...`), for its own edition.
 * - `member`: a signed-in member of the active organization, or an OAuth access token, holding at
 *   least one of the listed permissions. A service may require more inside (publishing on a write,
 *   a translator's narrower rights).
 * - `anyMember`: any member, whatever their permissions. Each use says why.
 * - `instanceAdmin`: a signed-in instance admin; a bearer token never is one.
 * - `operator`: an operator token or a signed-in instance admin.
 */
import type { OpenAPIHono } from "@hono/zod-openapi";
import { can, recordRefusal, ServiceError, type Permission } from "@openodeon/core";
import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import type { Container } from "../container.ts";
import type { V1Env } from "./env.ts";
import { fail } from "./errors.ts";
import { callerOf } from "./org.ts";

/** The extension that carries a route's declaration, in the route and in the OpenAPI document. */
export const ACCESS = "x-odeon-access";

export type Access =
  | { caller: "public" }
  | { caller: "device" }
  | { caller: "buildAgent" }
  | { caller: "scanner" }
  | { caller: "member"; anyOf: [Permission, ...Permission[]] }
  | { caller: "anyMember" }
  | { caller: "instanceAdmin" }
  | { caller: "operator" };

type Caller = Access["caller"];

type Security = Record<string, string[]>[];

const SECURITY: Record<Caller, Security | null> = {
  public: null,
  device: [{ device: [] }],
  buildAgent: [{ buildAgent: [] }],
  scanner: [{ scanner: [] }],
  member: [{ session: [] }, { bearer: [] }],
  anyMember: [{ session: [] }, { bearer: [] }],
  // A bearer token is refused there (403), as the document has always listed it.
  instanceAdmin: [{ session: [] }, { bearer: [] }],
  operator: [{ operator: [] }, { session: [] }],
};

function declare(a: Access) {
  const security = SECURITY[a.caller];
  return { ...(security ? { security } : {}), [ACCESS]: a } as {
    security?: Security;
    [ACCESS]: Access;
  };
}

/** The declarations: spread one into every `createRoute` under `/v1`. */
export const access = {
  public: declare({ caller: "public" }),
  device: declare({ caller: "device" }),
  buildAgent: declare({ caller: "buildAgent" }),
  scanner: declare({ caller: "scanner" }),
  /** A member holding `permission` or one of `alsoAllowed`. */
  member: (permission: Permission, ...alsoAllowed: Permission[]) =>
    declare({ caller: "member", anyOf: [permission, ...alsoAllowed] }),
  anyMember: declare({ caller: "anyMember" }),
  instanceAdmin: declare({ caller: "instanceAdmin" }),
  operator: declare({ caller: "operator" }),
};

/** What authenticates each kind of caller: a middleware that sets the caller or answers. */
export type Authenticators = Record<
  Exclude<Caller, "public" | "anyMember">,
  MiddlewareHandler<V1Env>
>;

/** A route's declaration, or undefined when it has none. */
function accessOf(route: object): Access | undefined {
  return (route as { [ACCESS]?: Access })[ACCESS];
}

/** `/media/{id}` → `/media/:id`, as the router holds an OpenAPI path. */
const routerPath = (path: string) => path.replaceAll(/\/{(.+?)}/g, "/:$1");

/** Endpoints of `/v1` that are not operations of the document. */
const UNDOCUMENTED: Record<string, Access> = {
  "GET /openapi.json": { caller: "public" },
};

/**
 * Runs `mw` as a check: null when it passed (called `next`), else the response it answered.
 */
async function check(mw: MiddlewareHandler<V1Env>, c: Context<V1Env>): Promise<Response | null> {
  let passed = false;
  const res = await mw(c, async () => {
    passed = true;
  });
  return passed ? null : (res ?? c.res);
}

/**
 * The gate: register it with `app.use` before every route. It reads the declarations once, on the
 * first request, when every route is registered.
 */
export function gate(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "db">,
  authenticators: Authenticators,
): MiddlewareHandler<V1Env> {
  let declared: Map<string, Access | undefined> | null = null;
  const declarations = () => {
    if (declared) return declared;
    declared = new Map(Object.entries(UNDOCUMENTED));
    for (const d of app.openAPIRegistry.definitions) {
      if (d.type !== "route") continue;
      const key = `${d.route.method.toUpperCase()} ${routerPath(d.route.path)}`;
      // The first registered route of a path serves it, as the router does.
      if (!declared.has(key)) declared.set(key, accessOf(d.route));
    }
    return declared;
  };

  return async (c, next) => {
    const routes = matchedRoutes(c);
    const base = routes[c.req.routeIndex]!.basePath;
    // The first route of this router with a method is the one that answers; the others matched
    // are middleware registered with `use`.
    const at = routes.findIndex((r) => r.method !== "ALL" && r.basePath === base);
    if (at === -1) return next();
    const route = routes[at]!;
    const path = base === "/" ? route.path : route.path.slice(base.length) || "/";
    const a = declarations().get(`${route.method} ${path}`);
    if (!a) return fail(c, 403, "forbidden");
    if (a.caller === "public") return next();
    // Authenticated as the matched route, so a check can read the route's path parameters.
    const own = c.req.routeIndex;
    c.req.routeIndex = at;
    let refused: Response | null;
    try {
      refused = await check(authenticators[a.caller === "anyMember" ? "member" : a.caller], c);
    } catch (err) {
      // A rate limit's `retryAfter` is a header too.
      if (err instanceof ServiceError && typeof err.details.retryAfter === "number") {
        c.header("retry-after", String(err.details.retryAfter));
      }
      throw err;
    } finally {
      c.req.routeIndex = own;
    }
    if (refused) return refused;
    if (a.caller === "member") {
      const caller = callerOf(c);
      if (!a.anyOf.some((p) => can(caller, p))) {
        await recordRefusal(deps.db, caller, a.anyOf[0]);
        return fail(c, 403, "forbidden", { permission: a.anyOf[0] });
      }
    }
    return next();
  };
}
