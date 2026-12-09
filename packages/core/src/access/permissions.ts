/**
 * Roles and permissions. The one place they are defined: the API, the admin, MCP and the
 * Better Auth organization roles (apps/server/src/auth.ts) all read this matrix.
 *
 * A member's role comes from Better Auth's organization plugin (`members.role`). A
 * member may hold several roles, comma-separated as Better Auth stores them; their permissions add
 * up. Permission names double as OAuth scopes for MCP and API clients: a token's scopes can only
 * narrow what its user's role allows, never widen it.
 *
 * Row-level security stays the tenant boundary. These checks run in the service layer, on
 * top of it.
 *
 * A private resource names the permissions that open it. The `forms:` permissions open
 * the private half of website forms: a form's settings and what visitors sent. Editors
 * hold them, since they answer the contact form, and tokens may. MCP callers are refused on
 * private resources whatever they hold.
 *
 * `push:write` drafts push notifications and `push:send` sends, schedules and cancels them
 *. Editors hold both. Tokens may hold the first and never the second.
 * `builds:write` drafts native app builds and `builds:start` starts and cancels them.
 * Owners and admins hold both. Tokens may hold the first and never the second.
 * `insights:read` reads the usage counters. Owners, admins and editors hold it, and tokens
 * may.
 * `trash:purge` removes a deleted item for good, with the write permission of what it removes.
 * Owners, admins and editors hold it. It is never a token scope and support access does not
 * hold it: a person of the organization empties its trash, from the admin.
 *
 * Ticketing has permissions of its own, which owners, admins and the `sales` role hold, and
 * neither editors nor support access: buyers' data, codes, prices and free tickets stay apart
 * from content. `tickets:write` writes the catalog (ticket types, pools of stock, price lists,
 * sessions' sales, an edition's ticket settings) and the organization's payment accounts.
 * `codes:write` writes discount and unlock codes. `orders:read` reads orders, `orders:write`
 * changes them (a buyer's email, a cancellation, a mail sent again), `orders:issue` creates free
 * orders and marks an order paid, `orders:refund` refunds. `checkin:scan` checks tickets in. No
 * token holds `codes:write`, `orders:write`, `orders:issue` or `orders:refund`: a person does
 * these from the admin, since a token that could edit a buyer's email could take the order over.
 */
import { ServiceError } from "../errors.ts";

export const PERMISSIONS = [
  "content:read",
  "content:write",
  "content:publish",
  "media:write",
  "translations:write",
  "import:run",
  "audit:read",
  // The website: its draft (the site document, pages and their blocks), and what
  // puts it live. Different grants from content: a token that fixes biographies should not be
  // able to empty the home page, nor one that publishes an artist to put a redesign live.
  "site:write",
  "site:publish",
  // The app: its draft (the app document with its screens), and what puts it live or
  // pulls its emergency levers. Apart from the website's for the same reason.
  "app:write",
  "app:publish",
  "members:manage",
  "settings:manage",
  // The sealed credentials of push and of the app stores: setting or removing
  // one replaces a secret no one can read back. Apart from settings so that support access
  // can fix settings without it. Never a token scope.
  "credentials:manage",
  // Website forms: a form's settings and its submissions.
  "forms:read",
  "forms:write",
  // Push notifications: drafting them, and sending them. Sending is never a token
  // scope: a person sends from the admin.
  "push:write",
  "push:send",
  // Native app builds: drafting a build request, and starting or cancelling one.
  // Starting is never a token scope: a person starts a build from the admin.
  "builds:write",
  "builds:start",
  // Insights: the usage counters of an event's apps and website.
  "insights:read",
  // Removing deleted items for good. Never a token scope: a person does it from the admin.
  "trash:purge",
  // Ticketing: the catalog, codes, orders and check-in.
  "tickets:write",
  "codes:write",
  "orders:read",
  "orders:write",
  "orders:issue",
  "orders:refund",
  "checkin:scan",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ["owner", "admin", "editor", "translator", "viewer", "sales"] as const;
export type Role = (typeof ROLES)[number];

const ALL: readonly Permission[] = PERMISSIONS;

/**
 * What each role may do. `owner` and `admin` differ only in Better Auth's own rights over owners:
 * only an owner changes or removes one. No role deletes the organization; the operator does.
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: ALL,
  admin: ALL,
  editor: [
    "content:read",
    "content:write",
    "content:publish",
    "media:write",
    "translations:write",
    "import:run",
    "site:write",
    "site:publish",
    "app:write",
    "app:publish",
    "forms:read",
    "forms:write",
    "push:write",
    "push:send",
    "insights:read",
    "trash:purge",
  ],
  // Writes translatable fields in locales other than the event's default locale, nothing else.
  translator: ["content:read", "translations:write"],
  viewer: ["content:read"],
  // Sells tickets: every ticketing permission, and reads the content (sessions, places,
  // categories) price lists and check-in are about. Writes no content.
  sales: [
    "content:read",
    "tickets:write",
    "codes:write",
    "orders:read",
    "orders:write",
    "orders:issue",
    "orders:refund",
    "checkin:scan",
  ],
};

/**
 * The role of a support access membership: a time-boxed membership the operator
 * grants a staff address without the client's approval. It is not assignable through Better Auth
 * (the hooks in apps/server/src/auth.ts refuse it) and not one of ROLES, which the admin offers.
 * It sees and fixes content, the website, the app and settings, and reads the audit log; it
 * cannot manage members (invite, change roles or owners), replace or remove sealed credentials,
 * read or answer form submissions (visitors' data), send push notifications or start builds, and
 * holds no ticketing permission: a code for 100 % off or a free order is a free ticket, and orders
 * are buyers' data.
 * What it deletes can be restored: it cannot remove a deleted item for good (`trash:purge`).
 */
export const SUPPORT_ROLE = "support";

export const SUPPORT_PERMISSIONS: readonly Permission[] = [
  "content:read",
  "content:write",
  "content:publish",
  "media:write",
  "translations:write",
  "import:run",
  "audit:read",
  "site:write",
  "site:publish",
  "app:write",
  "app:publish",
  "settings:manage",
  "push:write",
  "builds:write",
];

/**
 * Roles Better Auth may hold that are not ours, and the role whose permissions they get. `member` is
 * Better Auth's default for a member added or invited without a role.
 */
export const ROLE_ALIASES: Readonly<Record<string, Role>> = { member: "viewer" };

/** The permissions of a role string as Better Auth stores it (`"editor"`, `"admin,translator"`). */
export function rolePermissions(role: string): Set<Permission> {
  const out = new Set<Permission>();
  for (const raw of role.split(",")) {
    const name = raw.trim();
    if (name === SUPPORT_ROLE) {
      for (const p of SUPPORT_PERMISSIONS) out.add(p);
      continue;
    }
    const r = (ROLES as readonly string[]).includes(name) ? (name as Role) : ROLE_ALIASES[name];
    for (const p of r ? ROLE_PERMISSIONS[r] : []) out.add(p);
  }
  return out;
}

export function isPermission(s: string): s is Permission {
  return (PERMISSIONS as readonly string[]).includes(s);
}

/** What a caller may do: the role's permissions, narrowed to `scopes` when the caller has any. */
export function effectivePermissions(role: string, scopes?: readonly string[]): Set<Permission> {
  const allowed = rolePermissions(role);
  if (scopes === undefined) return allowed;
  const narrowed = new Set(scopes);
  return new Set([...allowed].filter((p) => narrowed.has(p)));
}

export function can(caller: { role: string; scopes?: readonly string[] }, p: Permission): boolean {
  return effectivePermissions(caller.role, caller.scopes).has(p);
}

/** Throws `forbidden` (403, with the missing permission) unless the caller has `p`. */
export function requirePermission(
  caller: { role: string; scopes?: readonly string[] },
  p: Permission,
): void {
  if (!can(caller, p)) throw new ServiceError("forbidden", 403, { permission: p });
}
