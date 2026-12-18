/**
 * The client's address behind proxies, by the same rule as the server
 * (`apps/server/src/client-address.ts`): the address is read from `X-Forwarded-For` and the
 * connection's own peer, from the right, skipping the proxies the operator trusts
 * (`ODEON_TRUSTED_PROXIES`). A peer that is not a trusted proxy is the client itself, whatever
 * header it sent.
 *
 * The site uses it for two things: whether `X-Forwarded-Proto` is believed, and the hop it adds
 * to `X-Forwarded-For` when it forwards a form post to the server.
 */
import { BlockList, isIP } from "node:net";
import type { Server } from "bun";
import type { Context } from "hono";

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

const trusts = (trusted: BlockList, address: string) =>
  trusted.check(address, isIP(address) === 4 ? "ipv4" : "ipv6");

/** The address of the connection a request came on. Undefined without one, as in tests. */
// oxlint-disable-next-line typescript/no-explicit-any -- every app's context is accepted
export function peerAddress(c: Context<any>): string | undefined {
  const env = c.env as Partial<Pick<Server<undefined>, "requestIP">> | undefined;
  return env?.requestIP?.(c.req.raw)?.address;
}

/**
 * The address of the client that made the request, or null when nothing names one (a request
 * without a connection, as in tests, and no `X-Forwarded-For`).
 */
export function clientAddress(
  forwardedFor: string | undefined,
  peer: string | undefined,
  trusted: BlockList,
): string | null {
  const chain = [...(forwardedFor?.split(",") ?? []), ...(peer ? [peer] : [])]
    .map(normalize)
    .filter((a) => a !== null);
  for (const a of chain.toReversed()) {
    if (!trusts(trusted, a)) return a;
  }
  // Every hop is a trusted proxy: the request came from inside, from the leftmost one.
  return chain[0] ?? null;
}

/**
 * Whether the request came through a trusted proxy, so what it says of the original request
 * (`X-Forwarded-Proto`) is believed. A request without a connection (tests) counts as one.
 */
export function fromTrustedProxy(peer: string | undefined, trusted: BlockList): boolean {
  if (peer === undefined) return true;
  const address = normalize(peer);
  return address !== null && trusts(trusted, address);
}

/**
 * `X-Forwarded-For` for a request the site forwards: the list it received with the peer it
 * accepted appended, as any proxy does. The server then finds the visitor with its own trusted
 * proxies. Undefined when nothing names an address.
 */
export function forwardedFor(
  header: string | undefined,
  peer: string | undefined,
): string | undefined {
  const hop = peer === undefined ? null : normalize(peer);
  const parts = [...(header ? [header.trim()] : []), ...(hop ? [hop] : [])].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}
