/**
 * The live channel of one server process: a hub of SSE subscribers fed by one Postgres
 * listener. `GET /v1/live` (v1/live.ts) subscribes to it. The same listener keeps the shared feed
 * responses honest: every notification invalidates them before the hub schedules its
 * event, and a gap in listening drops them all before the hub sends `resync`.
 */
import { FeedResponses, type FeedResponseOptions } from "../feed-cache.ts";
import type { Logger } from "../log.ts";
import { LiveHub, type LiveHubOptions } from "./hub.ts";
import { startFeedListener, type FeedListener } from "./listener.ts";

export { LiveHub } from "./hub.ts";

export interface Live {
  hub: LiveHub;
  listener: FeedListener;
  /** Shared feed responses, null when turned off. */
  feeds: FeedResponses | null;
  /** Ends every stream, then the listener connection. */
  close(): Promise<void>;
}

export function startLive(
  o: Omit<LiveHubOptions, "log"> & {
    connectionString: string;
    log: Logger;
    /** Shared feed responses; none when absent. */
    feeds?: Omit<FeedResponseOptions, "sync" | "log">;
    /** New jobs, heard for a worker that cannot hear them itself (listener.ts). */
    onJobs?: (count: number) => void;
  },
): Live {
  // The hub reads the horizon on the listener's connection (hub.ts); `listener` is set below,
  // before any notification can reach the hub.
  const hub = new LiveHub({ horizon: () => listener.horizon(), ...o });
  let feeds: FeedResponses | null = null;
  const listener = startFeedListener({
    connectionString: o.connectionString,
    log: o.log,
    // Invalidate first: the event this change leads to is never answered from an older response.
    onChange: (c, xid) => {
      feeds?.changed(c);
      // A quiet change (a draft) shows nobody anything new: apps read past it at their next sync.
      if (!c.quiet) hub.notify(c, xid);
    },
    onRestored: () => {
      feeds?.reset();
      hub.listenerRestored();
    },
    ...(o.onJobs ? { onJobs: o.onJobs } : {}),
  });
  if (o.feeds) feeds = new FeedResponses({ ...o.feeds, log: o.log, sync: () => listener.sync() });
  return {
    hub,
    listener,
    feeds,
    async close() {
      hub.close();
      feeds?.close();
      await listener.close();
    },
  };
}
