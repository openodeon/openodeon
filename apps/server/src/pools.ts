/**
 * The server's Postgres pools.
 *
 * A pool never takes the process down: an error on an idle connection and one on a connection in
 * use (a failover cuts both) are logged. The request that was using the connection gets the error.
 *
 * `ODEON_DATABASE_URL` may point at a transaction pooler (PgBouncer) when
 * `ODEON_DATABASE_DIRECT_URL` names the database itself (`pooled`). Every pool then goes through
 * the pooler, which holds a fixed number of Postgres connections however many server tasks there
 * are, and makes a query wait for one instead of refusing it. Only what needs a session of its
 * own, LISTEN, uses the direct address: one connection per process (live/listener.ts).
 *
 * A pooler accepts no session settings at connect, so a pooled pool sends none: the statement
 * timeouts are then the server role's own settings (`checkPooledTimeouts` says when they are
 * missing).
 */
import pg from "pg";
import { connectionLifetimeSeconds } from "./connection-lifetime.ts";
import type { Logger } from "./log.ts";

/** How long a caller waits for a connection; a request then gets 503 `database_unavailable`. */
const CONNECT_TIMEOUT_MS = 5_000;

/** The waits between tries of a pool that retries its connects: 31 s in all. */
const RETRY_WAITS_MS = [500, 1_000, 2_000, 4_000, 8_000, 8_000, 8_000];

export interface PoolOptions {
  name: string;
  connectionString: string;
  log: Logger;
  max: number;
  /** `ODEON_DATABASE_URL` is a transaction pooler: no session settings are sent at connect. */
  pooled: boolean;
  connectionTimeoutMillis?: number;
  /** Postgres cancels a statement that runs longer (ms). */
  statementTimeoutMs?: number;
  /** Postgres ends a session that sits in a transaction longer (ms). */
  idleInTransactionTimeoutMs?: number;
  /** The client gives a query up after this long, waiting in the pooler's queue included (ms). */
  queryTimeoutMs?: number;
  /**
   * A checkout that cannot get a connection (refused, timed out, the database restarting) is tried
   * again for half a minute before it fails. For the jobs: nobody waits for them, and a job whose
   * result cannot be written stays locked for hours.
   */
  retryConnect?: boolean;
}

type ConnectCallback = (
  err: Error | undefined,
  client: pg.PoolClient | undefined,
  done: (release?: unknown) => void,
) => void;

class RetryingPool extends pg.Pool {
  #name: string;
  #log: Logger;
  constructor(config: pg.PoolConfig, name: string, log: Logger) {
    super(config);
    this.#name = name;
    this.#log = log;
  }

  #attempt(n: number, cb: ConnectCallback): void {
    super.connect((err, client, done) => {
      const wait = RETRY_WAITS_MS[n];
      if (!err || wait === undefined || this.ending) {
        cb(err, client, done);
        return;
      }
      if (n === 0) this.#log.error("db.connect_retrying", { pool: this.#name, error: String(err) });
      setTimeout(() => this.#attempt(n + 1, cb), wait);
    });
  }

  override connect(): Promise<pg.PoolClient>;
  override connect(cb: ConnectCallback): void;
  override connect(cb?: ConnectCallback): Promise<pg.PoolClient> | void {
    if (cb) {
      this.#attempt(0, cb);
      return;
    }
    return new Promise((resolve, reject) => {
      this.#attempt(0, (err, client) => (err ? reject(err) : resolve(client!)));
    });
  }
}

export function openPool(o: PoolOptions): pg.Pool {
  const config: pg.PoolConfig = {
    connectionString: o.connectionString,
    max: o.max,
    connectionTimeoutMillis: o.connectionTimeoutMillis ?? CONNECT_TIMEOUT_MS,
    // A managed database cuts a connection past a maximum age: one replaced earlier is closed
    // while idle, so nothing fails.
    maxLifetimeSeconds: connectionLifetimeSeconds(),
    ...(o.queryTimeoutMs ? { query_timeout: o.queryTimeoutMs } : {}),
    ...(o.pooled
      ? {}
      : {
          ...(o.statementTimeoutMs ? { statement_timeout: o.statementTimeoutMs } : {}),
          ...(o.idleInTransactionTimeoutMs
            ? { idle_in_transaction_session_timeout: o.idleInTransactionTimeoutMs }
            : {}),
        }),
  };
  const p = o.retryConnect ? new RetryingPool(config, o.name, o.log) : new pg.Pool(config);
  const logError = (err: unknown) =>
    o.log.error("db.pool_error", { pool: o.name, error: String(err) });
  p.on("error", logError);
  // A connection in use is not the pool's to listen on: without a listener of its own, its
  // error would be an uncaught exception.
  p.on("connect", (client) => client.on("error", logError));
  return p;
}

/**
 * Behind a pooler the server role's own settings are the only statement timeouts. Logs an error
 * when the role has none, with the statement that sets them. Never throws.
 */
export async function checkPooledTimeouts(
  pool: pg.Pool,
  log: Logger,
  statementTimeoutMs: number,
): Promise<void> {
  try {
    const r = await pool.query<{ role: string; statement: string; idle: string }>(
      `SELECT current_user AS role, current_setting('statement_timeout') AS statement,
         current_setting('idle_in_transaction_session_timeout') AS idle`,
    );
    const row = r.rows[0]!;
    if (row.statement !== "0" && row.idle !== "0") return;
    log.error("db.pooled_without_timeouts", {
      statementTimeout: row.statement,
      idleInTransactionSessionTimeout: row.idle,
      fix: `ALTER ROLE "${row.role}" SET statement_timeout = '${statementTimeoutMs}ms'; ALTER ROLE "${row.role}" SET idle_in_transaction_session_timeout = '60s';`,
    });
  } catch (err) {
    log.error("db.pooled_timeouts_unchecked", { error: String(err) });
  }
}
