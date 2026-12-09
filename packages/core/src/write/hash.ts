/**
 * The one hash of a stored value, used by translation tracking and the audit log on every write
 * path: lowercase hex sha256 of the value's canonical JSON (RFC 8785, `canonicalJson`). It equals
 * `contentName` in `@openodeon/schema`, which computes the same thing without node:crypto, so the
 * admin or an agent can compute it in a browser. A string is hashed as its JSON string, so a `links`
 * list and a title hash the same way.
 */
import { createHash } from "node:crypto";
import { canonicalJson } from "@openodeon/schema";

export function valueHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}
