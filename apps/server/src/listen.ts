import { readFile } from "node:fs/promises";
import type { Server } from "bun";

/**
 * What a request's handler is given beside the request: the address of the connection it came
 * on (`client-address.ts`). Read from the listener as the request arrives, for the request it
 * accepted: the listener forgets it once the client has gone, and knows nothing of a `Request`
 * a middleware put in its place (Hono's body limit does, for a body without a length).
 */
export interface Peer {
  address(): string | undefined;
}

type Fetch = (req: Request, peer: Peer) => Response | Promise<Response>;

/**
 * The backlog Bun gives every listening socket. It is fixed (`listen(fd, 512)` in uSockets) and
 * `Bun.serve` has no option for it.
 */
export const SOCKET_BACKLOG = 512;

/** Listening sockets at most: 128 of them hold 65,536 connections, the default backlog. */
export const MAX_LISTENERS = 128;

/**
 * How many sockets listen on the port (Linux, `SO_REUSEPORT`) so that together they hold `backlog`
 * connections. Thousands of apps connect in the same second after a live event; the connections
 * the kernel cannot queue are dropped and retried one to three seconds later. The kernel spreads
 * new connections over the sockets and caps each queue at `net.core.somaxconn`.
 *
 * Bun accepts every queued connection each turn of its loop, so the queues only fill while the
 * loop computes. A hundred and twenty-eight sockets cost 3 MB and no throughput (measured against
 * one and sixteen, one CPU).
 */
export function listenersFor(backlog: number, maxBacklog: number | null): number {
  if (process.platform !== "linux") return 1;
  const wanted = Math.min(backlog, maxBacklog ?? backlog);
  return Math.max(1, Math.min(MAX_LISTENERS, Math.ceil(wanted / SOCKET_BACKLOG)));
}

export interface Listening {
  port: number;
  /** Listening sockets: see `listenersFor`. */
  listeners: number;
  /** Connections the kernel queues while the loop is busy, over every socket. */
  backlog: number;
  /**
   * Stops accepting and closes idle connections; resolves once every request in flight has been
   * answered and its connection closed.
   */
  stop(): Promise<void>;
  /** Closes every connection now, whatever it is doing. */
  cut(): void;
}

/**
 * Seconds the server keeps an idle connection open. A reverse proxy in front keeps its
 * connections to the server and sends the next request on one: Caddy for two minutes. A server
 * that closes sooner resets a request the proxy had just sent, and the proxy answers 502 for a
 * request it may not send twice (an upload, any POST). The server holds its idle connections
 * longer than the proxy does. Bun's default is ten seconds and its most 255.
 *
 * The same time cuts a request that is sent nothing for that long, one whose handler has not
 * answered yet included: the connection closes without a status. The event streams send a
 * heartbeat every 25 seconds (`live/hub.ts`), and a statement is cancelled after 30.
 */
export const KEEP_ALIVE_S = 150;

export function listen(
  fetch: Fetch,
  o: {
    port: number;
    hostname?: string;
    /** Connections to hold while the loop is busy (`ODEON_LISTEN_BACKLOG`). */
    backlog: number;
    /** `net.core.somaxconn`, from `somaxconn()`. */
    maxBacklog?: number | null;
    /** The largest request body read; the routes set their own, smaller, limits. */
    maxBodyBytes?: number;
  },
): Listening {
  const listeners = listenersFor(o.backlog, o.maxBacklog ?? null);
  const servers: Server<undefined>[] = [];
  let port = o.port;
  try {
    for (let i = 0; i < listeners; i++) {
      const server = Bun.serve({
        port,
        ...(o.hostname ? { hostname: o.hostname } : {}),
        reusePort: listeners > 1,
        idleTimeout: KEEP_ALIVE_S,
        ...(o.maxBodyBytes ? { maxRequestBodySize: o.maxBodyBytes } : {}),
        // Errors are the app's to answer, in production and out of it.
        development: false,
        fetch: (req, server) => {
          const address = server.requestIP(req)?.address;
          return fetch(req, { address: () => address });
        },
      });
      servers.push(server);
      // Port 0 is a port of the system's choosing: the other sockets listen on the same one.
      port = server.port!;
    }
  } catch (err) {
    for (const s of servers) void s.stop(true);
    throw err;
  }
  const perSocket = Math.min(SOCKET_BACKLOG, o.maxBacklog ?? SOCKET_BACKLOG);
  return {
    port,
    listeners,
    backlog: listeners * perSocket,
    stop: () => Promise.all(servers.map((s) => s.stop())).then(() => {}),
    cut: () => {
      for (const s of servers) void s.stop(true);
    },
  };
}

/** The kernel's cap on any listen backlog (`net.core.somaxconn`), or null when not on Linux. */
export async function somaxconn(): Promise<number | null> {
  try {
    const n = Number((await readFile("/proc/sys/net/core/somaxconn", "utf8")).trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}
