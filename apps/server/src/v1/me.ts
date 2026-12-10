/**
 * `GET /v1/me`: who the caller is in the active organization: the user, the organization,
 * the member's role, the token's scopes when the caller is an API client, the permissions they add
 * up to, what each role allows, what the install offers (`instance`, with the address an organizer
 * is sent to when an event lacks a product) and whether the caller is one
 * of its instance admins. Clients hide what the
 * caller cannot do from this instead of keeping their own copy of the role matrix; the services
 * still check every call.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  effectivePermissions,
  PERMISSIONS,
  readInstanceProducts,
  ROLE_PERMISSIONS,
  ROLES,
} from "@openodeon/core";
import { schema } from "@openodeon/db";
import { buildSourceSchema } from "@openodeon/schema";
import { eq } from "drizzle-orm";
import type { Container } from "../container.ts";
import { sourceOffer } from "../source.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";

const permission = z.enum(PERMISSIONS);

const meSchema = z
  .object({
    user: z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
      adminLocale: z
        .string()
        .nullable()
        .describe("The admin language the user chose (a BCP 47 tag); null when none"),
    }),
    organization: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
    role: z
      .string()
      .describe(
        "The member's role as stored, roles comma-separated (`editor`, `admin,translator`)",
      ),
    scopes: z
      .array(z.string())
      .nullable()
      .describe("The token's permission scopes, for an API client; null for a signed-in session"),
    permissions: z
      .array(permission)
      .describe("What the caller may do: the role's permissions, narrowed to `scopes`"),
    roles: z
      .array(z.object({ role: z.enum(ROLES), permissions: z.array(permission) }))
      .describe("Every role and its permissions, for showing and assigning roles"),
    instance: z
      .object({
        mapTiles: z
          .boolean()
          .describe(
            "Whether maps can have streets: the install has a tile source (`ODEON_MAP_TILES_SOURCE`). Without one a map with `basemap: streets` draws without them.",
          ),
        mail: z
          .boolean()
          .describe(
            "Whether the install sends mail (`ODEON_SMTP_URL` and `ODEON_MAIL_FROM` are set). Without it ticket sales do not open and staff cannot mail buyers.",
          ),
        products: z
          .object({
            contactUrl: z
              .string()
              .nullable()
              .describe(
                "Where to send an organizer whose event lacks its website or its app (an event's `products`), as the operator set it (`odeon products contact-url`); null for none.",
              ),
          })
          .describe("The install's products: each event's are in the event's `products`"),
        replay: z
          .object({
            key: z.string().describe("The PostHog project token"),
            host: z.string().describe("The origin of PostHog's API"),
          })
          .nullable()
          .describe(
            "Where the admin sends recordings of its sessions, as the operator set it (`ODEON_REPLAY_POSTHOG_KEY`, `ODEON_REPLAY_POSTHOG_HOST`); null when the install records none. The admin records the page as the member sees it, without what they type into fields, and records neither instance admins nor members with the role `support`.",
          ),
        source: buildSourceSchema.describe(
          "The openodeon release the install runs and where its source code is published: the release's tag or the commit in openodeon's repository, or the install's own `ODEON_SOURCE_URL` when it runs modified code (AGPL section 13). The admin links to it from the account menu.",
        ),
      })
      .describe("What the install offers, as its operator configured it"),
    instanceAdmin: z
      .boolean()
      .describe(
        "Whether the caller is an instance admin, who may use the `/v1/instance` routes. Always false for an API client: a token never acts for the operator of the install.",
      ),
  })
  .openapi("Me");

export function meRoute(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "db" | "services" | "config">,
) {
  // Read once: it is the same for as long as the server runs.
  const source = sourceOffer();
  app.openapi(
    createRoute({
      method: "get",
      path: "/me",
      operationId: "me.get",
      tags: ["me"],
      summary: "The caller: user, active organization, role and permissions",
      description:
        "Any member. `permissions` is what the role allows, narrowed to the token's scopes for an API client.",
      // Who the caller is and what they may do: every member needs to know, whatever they hold.
      ...access.anyMember,
      responses: {
        200: {
          description: "The caller",
          content: { "application/json": { schema: meSchema } },
        },
        ...errors(401, 403),
      },
    }),
    async (c) => {
      const [user] = await deps.db
        .select({
          id: schema.users.id,
          name: schema.users.name,
          email: schema.users.email,
          adminLocale: schema.users.adminLocale,
        })
        .from(schema.users)
        .where(eq(schema.users.id, c.get("userId")))
        .limit(1);
      const [org] = await deps.db
        .select({
          id: schema.organizations.id,
          name: schema.organizations.name,
          slug: schema.organizations.slug,
        })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, c.get("orgId")))
        .limit(1);
      // A user or organization removed since the middleware read the member.
      if (!user || !org) return fail(c, 401, "unauthenticated") as never;
      const role = c.get("role");
      const { replay } = deps.config;
      const scopes = c.get("scopes") ?? null;
      // As `requireInstanceAdmin` decides: a session only.
      const [instanceAdmin] = scopes
        ? []
        : await deps.db
            .select({ userId: schema.instanceAdmins.userId })
            .from(schema.instanceAdmins)
            .where(eq(schema.instanceAdmins.userId, c.get("userId")))
            .limit(1);
      return c.json(
        {
          user: { ...user, adminLocale: user.adminLocale ?? null },
          organization: org,
          role,
          scopes,
          permissions: [...effectivePermissions(role, scopes ?? undefined)].sort(
            (a, b) => PERMISSIONS.indexOf(a) - PERMISSIONS.indexOf(b),
          ),
          roles: ROLES.map((r) => ({ role: r, permissions: [...ROLE_PERMISSIONS[r]] })),
          instance: {
            mapTiles: deps.services.hooks.mapTiles?.configured ?? false,
            mail: deps.services.hooks.mailConfigured ?? false,
            products: { contactUrl: (await readInstanceProducts(deps.db)).contactUrl },
            replay: replay ? { key: replay.key, host: replay.host } : null,
            source,
          },
          instanceAdmin: Boolean(instanceAdmin),
        },
        200,
      );
    },
  );
}
