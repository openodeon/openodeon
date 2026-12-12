/**
 * The one Postgres connection per server process that listens for feed changes. Clients
 * never get a connection of their own: the hub fans each notification out in memory.
 *
 * The connection is the server's own login role, outside the pool. When it drops (Postgres
 * restarted, the backend was terminated, the network failed), it reconnects with a backoff from
 * 0.5 s to 10 s and listens again; notifications sent in between are lost, so `onRestored` tells
 * the hub to send every subscriber a resync.
 *
 * `sync()` is a barrier for the shared feed responses: the connection also listens on a
 * channel of its own and sends itself a NOTIFY there. Postgres delivers notifications in commit
 * order, so when that one comes back, every feed notification committed before it was sent has
 * been handed to `onChange`. Calls made while a barrier is out wait for the next one, so a busy
 * process sends one small NOTIFY per round trip, not one per request. A barrier that does not come
 * back in time means the connection is gone without having said so (a silent network drop): it is
 * dropped and opened again, as when it fails. TCP keepalive probes start after 10 s of silence, so
 * a dead connection is also noticed when nobody asks for a barrier.
 *
 * A managed database cuts a connection past a maximum age, which would be a loss and a resync for
 * every subscriber. So the connection is replaced before that (`rotate()`, after 12 to 18 hours)
 * without a gap: a second connection listens too and sends a NOTIFY of its own on the barrier
 * channel. Both connections get every notification in the same commit order, so the old one hands
 * on what comes before that NOTIFY and the new one what comes after, each exactly once. The new
 * one holds its notifications back until the old one has reached the NOTIFY, so the order is kept
 * and a barrier still means what it says. A rotation that fails leaves the old connection in
 * place and is tried again a minute later.
 *
 * With `onJobs`, the connection also listens for graphile-worker's notice of new jobs, for a
 * process whose worker is behind a transaction pooler and so cannot hear it (jobs/worker.ts).
 *
 * `horizon()` reads the cluster's snapshot bounds on the same connection, for the hub to hold an
 * event until its change can be served (hub.ts).
 */
import { randomBytes } from "node:crypto";
import { FEED_CHANNEL, parseFeedChange, type FeedChange } from "@openodeon/core";
import pg from "pg";
import { connectionLifetimeSeconds } from "../connection-lifetime.ts";
import type { Logger } from "../log.ts";
import type { Horizon } from "./hub.ts";

export interface FeedListenerOptions {
  connectionString: string;
  log: Logger;
  /** A notification, with the writing transaction's full id when the payload names one. */
  onChange(change: FeedChange, xid: bigint | null): void;
  /** Listening again after the connection was lost. Not called for the first connection. */
  onRestored(): void;
  /** `count` jobs were added to graphile-worker's queue. Listened for only when given. */
  onJobs?(count: number): void;
}

export interface FeedListener {
  /** Resolves once the first LISTEN is in place. */
  readonly ready: Promise<void>;
  /** The backend pid of the current connection, null while disconnected. */
  pid(): number | null;
  /**
   * Resolves true once every feed notification committed before the call has been handed to
   * `onChange`; false while disconnected, or when the barrier did not come back in time.
   */
  sync(): Promise<boolean>;
  /**
   * Replaces the connection with a fresh one without missing or repeating a notification. False
   * when there is no connection, a rotation is already running, or it failed.
   */
  rotate(): Promise<boolean>;
  /** `pg_current_snapshot()`'s xmin and xmax, null while disconnected or when the read failed. */
  horizon(): Promise<Horizon | null>;
  close(): Promise<void>;
}

const BACKOFF_MIN = 500;
const BACKOFF_MAX = 10_000;
/**
 * A barrier that has not come back by then counts as failed: the caller does without it, and the
 * connection is taken for lost.
 */
const SYNC_TIMEOUT = 2_000;
/** How long a rotation waits for both connections to reach its NOTIFY before giving up. */
const ROTATE_TIMEOUT = 10_000;
/** After a rotation that failed, the next try. */
const ROTATE_RETRY = 60_000;
/** Silence after which TCP keepalive starts probing the connection. */
const KEEPALIVE_DELAY = 10_000;

/** The channel graphile-worker's `add_job` notifies; the payload is `{"count": n}` or empty. */
const JOBS_CHANNEL = "jobs:insert";

function jobCount(payload: string | undefined): number {
  try {
    const count = (JSON.parse(payload ?? "") as { count?: unknown }).count;
    return typeof count === "number" && count > 0 ? count : 1;
  } catch {
    return 1;
  }
}

const HORIZON_SQL = `SELECT pg_snapshot_xmin(s)::text AS xmin, pg_snapshot_xmax(s)::text AS xmax
  FROM pg_current_snapshot() s`;

/** The writer's transaction id a notification payload names, or null. */
function xidOf(payload: string | undefined): bigint | null {
  try {
    const xid = (JSON.parse(payload ?? "") as { xid?: unknown }).xid;
    return typeof xid === "string" && /^\d{1,20}$/.test(xid) ? BigInt(xid) : null;
  } catch {
    return null;
  }
}

export function startFeedListener(o: FeedListenerOptions): FeedListener {
  let client: pg.Client | null = null;
  let pid: number | null = null;
  let stopped = false;
  let connected = false;
  let delay = BACKOFF_MIN;
  let timer: NodeJS.Timeout | null = null;
  let markReady!: () => void;
  const ready = new Promise<void>((r) => (markReady = r));
  // This process's own barrier channel: other processes never hear it.
  const syncChannel = `odeon_feed_sync_${randomBytes(8).toString("hex")}`;
  let syncSeq = 0;
  let syncOut: { token: string; waiters: ((ok: boolean) => void)[]; timer: NodeJS.Timeout } | null =
    null;
  let syncNext: ((ok: boolean) => void)[] = [];
  /** The rotation in progress: the connection being replaced, the NOTIFY that divides the two. */
  let handoff: {
    from: pg.Client;
    token: string;
    reached(): void;
    fail(err: unknown): void;
  } | null = null;
  /** Connections past their rotation's NOTIFY: what they still receive is the new one's to hand on. */
  const retired = new WeakSet<pg.Client>();
  let rotateTimer: NodeJS.Timeout | null = null;

  const rotateIn = (ms: number) => {
    if (rotateTimer) clearTimeout(rotateTimer);
    rotateTimer = setTimeout(() => {
      rotateTimer = null;
      void rotate().then((ok) => {
        if (!ok && client && !stopped) rotateIn(ROTATE_RETRY);
      });
    }, ms);
    rotateTimer.unref();
  };

  const syncDone = (ok: boolean) => {
    const out = syncOut;
    syncOut = null;
    if (out) {
      clearTimeout(out.timer);
      for (const w of out.waiters) w(ok);
    }
    if (!ok) {
      const next = syncNext;
      syncNext = [];
      for (const w of next) w(false);
      return;
    }
    syncStart();
  };

  const syncStart = () => {
    if (syncOut || syncNext.length === 0) return;
    const c = client;
    if (!c) {
      syncDone(false);
      return;
    }
    const token = String(++syncSeq);
    const timer = setTimeout(() => {
      if (syncOut?.token !== token) return;
      if (client === c) {
        lost(c, new Error("barrier timed out"));
        destroy(c);
      } else syncDone(false);
    }, SYNC_TIMEOUT);
    timer.unref();
    syncOut = { token, waiters: syncNext, timer };
    syncNext = [];
    c.query(`NOTIFY ${syncChannel}, '${token}'`).catch(() => {
      if (syncOut?.token === token) syncDone(false);
    });
  };

  const retry = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void connect();
    }, delay);
    timer.unref();
    delay = Math.min(delay * 2, BACKOFF_MAX);
  };

  /** Closes the socket at once: `end()` waits for a server that may no longer answer. */
  const destroy = (c: pg.Client) => {
    (
      c as unknown as { connection?: { stream?: { destroy(): void } } }
    ).connection?.stream?.destroy();
  };

  const lost = (c: pg.Client, err?: unknown) => {
    if (client !== c) return;
    client = null;
    pid = null;
    if (rotateTimer) clearTimeout(rotateTimer);
    rotateTimer = null;
    handoff?.fail(new Error("the connection was lost"));
    syncDone(false);
    c.end().catch(() => {});
    if (stopped) return;
    o.log.error("live.listener_lost", { error: err === undefined ? "ended" : String(err) });
    retry();
  };

  /** A notification of the connection in charge. */
  const handle = (c: pg.Client, msg: pg.Notification) => {
    if (retired.has(c)) return;
    if (msg.channel === syncChannel) {
      if (handoff?.from === c && handoff.token === msg.payload) {
        retired.add(c);
        handoff.reached();
      } else if (client === c && syncOut?.token === msg.payload) syncDone(true);
      return;
    }
    if (msg.channel === JOBS_CHANNEL) {
      o.onJobs?.(jobCount(msg.payload));
      return;
    }
    if (msg.channel !== FEED_CHANNEL) return;
    const change = parseFeedChange(msg.payload);
    if (change) o.onChange(change, xidOf(msg.payload));
  };

  /** Opens a connection that listens on both channels. Throws when it cannot. */
  async function listen(
    on: (c: pg.Client, msg: pg.Notification) => void,
    gone: (c: pg.Client, err?: unknown) => void,
  ): Promise<{ c: pg.Client; pid: number }> {
    const c = new pg.Client({
      connectionString: o.connectionString,
      keepAlive: true,
      keepAliveInitialDelayMillis: KEEPALIVE_DELAY,
    });
    c.on("notification", (msg) => on(c, msg));
    c.on("error", (err) => gone(c, err));
    c.on("end", () => gone(c));
    try {
      await c.connect();
      await c.query(`LISTEN ${FEED_CHANNEL}`);
      await c.query(`LISTEN ${syncChannel}`);
      if (o.onJobs) await c.query(`LISTEN "${JOBS_CHANNEL}"`);
      const r = await c.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      return { c, pid: r.rows[0]!.pid };
    } catch (err) {
      c.end().catch(() => {});
      throw err;
    }
  }

  async function connect() {
    if (stopped) return;
    let opened: { c: pg.Client; pid: number };
    try {
      opened = await listen(handle, lost);
    } catch (err) {
      o.log.error("live.listener_connect_failed", { error: String(err) });
      retry();
      return;
    }
    if (stopped) {
      await opened.c.end().catch(() => {});
      return;
    }
    client = opened.c;
    pid = opened.pid;
    rotateIn(connectionLifetimeSeconds() * 1000);
    delay = BACKOFF_MIN;
    if (connected) {
      o.log.info("live.listener_restored", {});
      o.onRestored();
    }
    connected = true;
    markReady();
  }

  async function rotate(): Promise<boolean> {
    const from = client;
    if (!from || stopped || handoff) return false;
    const token = `rotate:${++syncSeq}`;
    let next: pg.Client | null = null;
    /** What the new connection got after its NOTIFY; null until the NOTIFY came back to it. */
    let held: pg.Notification[] | null = null;
    let promoted = false;
    let over = false;
    let timeout: NodeJS.Timeout | null = null;
    let nextReached!: () => void;
    const both = Promise.all([
      new Promise<void>((r) => (nextReached = r)),
      new Promise<void>((reached) => {
        handoff = { from, token, reached, fail: (err) => fail(err) };
      }),
    ]);
    let fail!: (err: unknown) => void;
    const failed = new Promise<never>((_, reject) => (fail = reject));
    failed.catch(() => {});
    try {
      const opened = await Promise.race([
        failed,
        listen(
          (c, msg) => {
            if (promoted) handle(c, msg);
            else if (held) held.push(msg);
            else if (msg.channel === syncChannel && msg.payload === token) {
              held = [];
              nextReached();
            }
          },
          (c, err) => (promoted ? lost(c, err) : fail(err ?? new Error("ended"))),
        ).then((x) => {
          // Opened after the rotation was given up: nobody else would close it.
          if (over) x.c.end().catch(() => {});
          next = x.c;
          return x;
        }),
      ]);
      timeout = setTimeout(() => fail(new Error("timed out")), ROTATE_TIMEOUT);
      timeout.unref();
      await Promise.race([failed, opened.c.query(`NOTIFY ${syncChannel}, '${token}'`)]);
      await Promise.race([failed, both]);
      if (client !== from || stopped) throw new Error("the connection changed");
      // From here to the end of the block nothing awaits: the swap is one step.
      client = opened.c;
      pid = opened.pid;
      promoted = true;
      for (const msg of held ?? []) handle(opened.c, msg);
      // After what it was still asked (a barrier's NOTIFY, a horizon read): `end()` alone drops those.
      void from
        .query("SELECT 1")
        .catch(() => {})
        .finally(() => from.end().catch(() => {}));
      rotateIn(connectionLifetimeSeconds() * 1000);
      o.log.info("live.listener_rotated", {});
      return true;
    } catch (err) {
      (next as pg.Client | null)?.end().catch(() => {});
      if (!stopped) o.log.error("live.listener_rotate_failed", { error: String(err) });
      // The old connection stopped handing on at the NOTIFY: without its successor it is deaf.
      if (client === from && retired.has(from)) {
        lost(from, err);
        destroy(from);
      }
      return false;
    } finally {
      over = true;
      if (timeout) clearTimeout(timeout);
      handoff = null;
    }
  }

  void connect();
  return {
    ready,
    pid: () => pid,
    rotate,
    sync() {
      if (!client || stopped) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        syncNext.push(resolve);
        syncStart();
      });
    },
    async horizon() {
      const c = client;
      if (!c || stopped) return null;
      try {
        const r = await c.query<{ xmin: string; xmax: string }>(HORIZON_SQL);
        const row = r.rows[0]!;
        return { xmin: BigInt(row.xmin), xmax: BigInt(row.xmax) };
      } catch {
        return null;
      }
    },
    async close() {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (rotateTimer) clearTimeout(rotateTimer);
      handoff?.fail(new Error("closed"));
      const c = client;
      client = null;
      pid = null;
      syncDone(false);
      await c?.end().catch(() => {});
    },
  };
}
