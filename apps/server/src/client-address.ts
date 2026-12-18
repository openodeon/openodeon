/**
 * The client's address behind proxies. The server sits behind Caddy, or the operator's
 * own proxy, which appends the peer it accepted to `X-Forwarded-For`. The address is read from
 * that list and the connection's own peer, from the right, skipping the proxies the operator
 * trusts (`ODEON_TRUSTED_PROXIES`): the first address that is not one of them is the client. A
 * peer that is not a trusted proxy is the client itself, whatever header it sent.
 *
 * The default trusts loopback and the private ranges, which covers the Compose network. A list
 * that trusts too much lets a client forge its address.
 */
import { BlockList, isIP } from "node:net";
import type { Context, MiddlewareHandler } from "hono";
import type { Peer } from "./listen.ts";

/** Loopback and the private ranges (RFC 1918, RFC 4193). */
export const DEFAULT_TRUSTED_PROXIES = [
  "127.0.0.0/8",
  "::1/128",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "fc00::/7",
];

/** An address as compared: an IPv4-mapped IPv6 address is its IPv4 one. Null when it is not one. */
function normalize(raw: string): string | null {
  let a = raw.trim();
  if (a.startsWith("[")) a = a.slice(1, a.indexOf("]") === -1 ? undefined : a.indexOf("]"));
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  if (mapped) a = mapped[1]!;
  return isIP(a) ? a.toLowerCase() : null;
}

/**
 * The proxies to trust, from addresses and CIDR ranges (`10.0.0.0/8`, `::1`). Throws on an entry
 * that is neither.
 */
export function trustedProxyList(entries: readonly string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [addr, prefix, ...rest] = entry.trim().split("/");
    const family = isIP(addr ?? "");
    const bits = prefix === undefined ? null : Number(prefix);
    const max = family === 4 ? 32 : 128;
    if (
      !family ||
      rest.length ||
      (bits !== null && !(/^\d+$/.test(prefix!) && bits >= 0 && bits <= max))
    ) {
      throw new Error(`not an address or a CIDR range: ${entry}`);
    }
    const type = family === 4 ? "ipv4" : "ipv6";
    if (bits === null) list.addAddress(addr!, type);
    else list.addSubnet(addr!, bits, type);
  }
  return list;
}

const defaults = trustedProxyList(DEFAULT_TRUSTED_PROXIES);

interface Env {
  Variables: { trustedProxies?: BlockList };
  /** The listener that accepted the request (`listen.ts`); none for a request made in a test. */
  Bindings: Partial<Peer> | undefined;
}

/** Makes `clientAddress` use these trusted proxies for every request of the app. */
export function trustedProxies(entries: readonly string[]): MiddlewareHandler {
  const list = trustedProxyList(entries);
  return async (c, next) => {
    c.set("trustedProxies", list);
    await next();
  };
}

/**
 * The address of the client that made the request, or null when nothing names one (a request
 * without a connection, as in tests, and no `X-Forwarded-For`).
 */
// oxlint-disable-next-line typescript/no-explicit-any -- every app's context is accepted
export function clientAddress(c: Context<any>): string | null {
  const ctx = c as Context<Env>;
  const trusted = ctx.get("trustedProxies") ?? defaults;
  const peer = ctx.env?.requestIP?.(c.req.raw)?.address;
  const chain = [...(c.req.header("x-forwarded-for")?.split(",") ?? []), ...(peer ? [peer] : [])]
    .map(normalize)
    .filter((a) => a !== null);
  for (const a of chain.toReversed()) {
    if (!trusted.check(a, isIP(a) === 4 ? "ipv4" : "ipv6")) return a;
  }
  // Every hop is a trusted proxy: the request came from inside, from the leftmost one.
  return chain[0] ?? null;
}
