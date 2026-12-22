/**
 * The live channel's foundation: what Postgres sends when a feed changes, and the scope
 * an SSE subscriber of an edition listens to.
 *
 * The database notifies channel `odeon_feed` once per transaction for every (scope, collection)
 * whose feed rows a statement wrote. The payload holds ids, a feed name and the writer's transaction id (`xid`), never content.
 * It is marked `quiet` when the feed served none of those rows, before the statement or after it
 * (drafts). A subscriber follows one edition; it hears the changes of that edition's feeds, of its event's
 * event-wide feeds (tags, articles, pages, custom collections) and of its organization's media.
 */
import type { Db } from "@openodeon/db";
import { customFeedKey, isFeedCollection, uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import { publicLookup } from "../organizations/suspension.ts";

/** The Postgres channel the feed triggers notify. */
export const FEED_CHANNEL = "odeon_feed";

export type FeedScopeKind = "edition" | "event" | "org";

/**
 * The collection a publish, a rollback or an unpublish of a site notifies for its event.
 * It names no feed: the live channel sends a `layout` event, and clients ask for the pointer.
 */
export const LAYOUT_COLLECTION = "layout";

/**
 * The collection a write of an event's app draft notifies. It names no feed either: the
 * live channel sends a `draft` event to the streams opened with an app preview link, and to no
 * other. On the public channel it would wake every attendee's app each time an editor moves a
 * block, and tell the public when staff are working. The event carries no snapshot: the fetch is
 * where the token is checked.
 */
export const APP_DRAFT_COLLECTION = "app-draft";

/** One notification: the feed `collection` of `scope` `id` changed, or the event's layout. */
export interface FeedChange {
  scope: FeedScopeKind;
  id: string;
  collection: string;
  /**
   * The feed serves the same items as before: only rows it does not serve (drafts, scheduled or
   * deleted items) were written. Their positions moved, so a response computed before is stale, and
   * no stream is told.
   */
  quiet?: boolean;
}

const SCOPES: readonly string[] = ["edition", "event", "org"];

/** Reads a notification payload, or null when it is not one this code understands. */
export function parseFeedChange(payload: string | undefined): FeedChange | null {
  if (!payload) return null;
  let v: unknown;
  try {
    v = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const { scope, id, collection, quiet } = v as Record<string, unknown>;
  if (typeof scope !== "string" || !SCOPES.includes(scope)) return null;
  if (typeof id !== "string" || !id) return null;
  if (typeof collection !== "string") return null;
  if (collection === LAYOUT_COLLECTION || collection === APP_DRAFT_COLLECTION) {
    return scope === "event" ? { scope, id, collection } : null;
  }
  if (!isFeedCollection(collection) && customFeedKey(collection) === null) return null;
  return {
    scope: scope as FeedScopeKind,
    id,
    collection,
    ...(quiet === true ? { quiet } : {}),
  };
}

/** What a subscriber of one edition hears: its edition, event and organization. */
export interface LiveScope {
  orgId: string;
  eventId: string;
  editionId: string;
}

/**
 * The scope of a live subscription to `editionId`, found the way feeds find it
 * (`odeon_public_edition`). Throws `edition_not_found` (404) for an unknown or deleted edition.
 */
export async function liveScope(db: Db, editionId: string): Promise<LiveScope> {
  if (!uuid.safeParse(editionId).success) throw new ServiceError("edition_not_found", 404);
  const [owner] = await publicLookup<{ org_id: string; event_id: string }>(
    db,
    sql`odeon_public_edition(${editionId})`,
  );
  if (!owner) throw new ServiceError("edition_not_found", 404);
  return { orgId: owner.org_id, eventId: owner.event_id, editionId };
}
