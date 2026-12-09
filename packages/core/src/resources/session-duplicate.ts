/**
 * Duplicating a session: the same activities, participants, label, place, category, times,
 * admission, tags and links, as a new draft at the end of its edition's sessions. A block of films
 * screened twice is the same list in two sessions; this makes the second. The copy is not
 * cancelled or postponed, and goes through the sessions resource's own create (checks, audit,
 * translation tracking), with one `session.duplicate` entry naming the original.
 */
import type { Db } from "@openodeon/db";
import { uuid } from "@openodeon/schema";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { defineOperations, type Operation } from "../operation.ts";
import { runWrite } from "../write/path.ts";
import { resourceDef } from "./defs.ts";
import type { Services } from "./index.ts";
import { resourceSchema } from "./schemas.ts";
import type { Resource } from "./service.ts";

export const sessionDuplicateSchema = z
  .object({ id: uuid.describe("The session to duplicate.") })
  .meta({ id: "SessionDuplicate" });

/**
 * The sessions operations beside `sessions`'s generic ones. The server writes the route
 * (`sessions.ts`), which says what a duplicate keeps.
 */
export function sessionOperations(): Operation<{ db: Db; services: Services }>[] {
  return defineOperations("resource", [
    {
      resource: "sessions",
      name: "duplicate",
      permission: "content:write",
      input: sessionDuplicateSchema,
      output: resourceSchema(resourceDef("sessions")),
      http: { method: "post", path: "/sessions/{id}/duplicate", status: 201, custom: true },
      run: ({ db, services }, ctx, a) => duplicateSession(db, services, ctx, a),
    },
  ]);
}

/** What a duplicate leaves out: the server's fields, its place in the list and its state. */
const LEFT_OUT = new Set([
  "id",
  "schemaVersion",
  "updatedAt",
  "createdAt",
  "position",
  "status",
  "publishedAt",
  "cancelledAt",
  "postponedAt",
]);

/** Duplicates live session `input.id` as a draft of its edition. Needs `content:write`. */
export async function duplicateSession(
  db: Db,
  services: Services,
  ctx: CallerContext,
  input: unknown,
): Promise<Resource> {
  const parsed = sessionDuplicateSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("not_found", 404);
  const sessions = services.resource("sessions");
  const source = await sessions.get(ctx, parsed.data.id);
  return runWrite(db, ctx, "content:write", async (w) => {
    const copy = Object.fromEntries(Object.entries(source).filter(([k]) => !LEFT_OUT.has(k)));
    const created = await sessions.createWith(w, { ...copy, status: "draft" });
    w.audit({
      action: "session.duplicate",
      entityType: "session",
      entityId: created.id as string,
      summary: { from: source.id },
    });
    return created;
  });
}
