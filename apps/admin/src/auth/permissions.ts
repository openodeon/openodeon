/**
 * Permissions as `GET /v1/me` names them. The server sends the caller's permissions and
 * what each role allows, so the admin keeps no copy of the role matrix; it hides or disables what
 * the caller cannot do, and the server enforces.
 */
import type { Me } from "@openodeon/sdk";

export type Permission = Me["permissions"][number];

/**
 * The permission that writes a content resource of the admin: media and pages have their own.
 * Pages are the draft of the website.
 */
export function writePermission(resourceKey: string): Permission {
  if (resourceKey === "media") return "media:write";
  return resourceKey === "pages" ? "site:write" : "content:write";
}

/**
 * The permission that changes an item's status. A page's status means "part of the next publish
 * of the site" and makes nothing public, so it takes `site:write`, not `content:publish`.
 */
export function publishPermission(resourceKey: string): Permission {
  return resourceKey === "pages" ? "site:write" : "content:publish";
}
