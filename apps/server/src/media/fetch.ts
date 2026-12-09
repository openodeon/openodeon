/**
 * Fetching a URL a user gave (upload from a URL), without letting them reach what only the server
 * can:
 *
 * - `http` and `https` only, no credentials in the URL, ports 80 and 443 only;
 * - the host is resolved once, every address it resolves to must be public (no loopback, private,
 *   link-local, carrier-grade NAT, multicast, reserved or documentation ranges, in IPv4, IPv6 and
 *   IPv4-mapped IPv6), and the connection goes to that checked address, so DNS cannot answer
 *   differently between the check and the connection;
 * - redirects are followed by hand, at most `maxRedirects`, each target checked the same way;
 * - the body is cut off at `maxBytes` (a larger `Content-Length` is refused before reading), and
 *   the whole exchange at `timeoutMs`.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { ServiceError } from "@openodeon/core";

export interface FetchPolicy {
  /** Every address a host name resolves to. */
  resolve(host: string): Promise<string[]>;
  /** Whether connecting to this address is allowed. */
  addressAllowed(ip: string): boolean;
  portAllowed(port: number): boolean;
  maxBytes: number;
  timeoutMs: number;
  maxRedirects: number;
}

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 96], // unspecified, loopback, IPv4-compatible (::a.b.c.d)
  ["64:ff9b::", 96], // NAT64: embeds an IPv4 address
  ["64:ff9b:1::", 48],
  ["100::", 64], // discard
  ["2001::", 23], // IETF protocol assignments (Teredo, ORCHID, ...)
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4: embeds an IPv4 address
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (deprecated)
  ["ff00::", 8], // multicast
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

/** Whether `ip` is a public unicast address. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, "ipv4");
  // BlockList applies the IPv4 rules to IPv4-mapped addresses (::ffff:a.b.c.d) too.
  if (family === 6) return !blocked.check(ip, "ipv6");
  return false;
}

export const DEFAULT_FETCH_POLICY: FetchPolicy = {
  async resolve(host) {
    return (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);
  },
  addressAllowed: isPublicAddress,
  portAllowed: (port) => port === 80 || port === 443,
  maxBytes: 50 * 1024 * 1024,
  timeoutMs: 15_000,
  maxRedirects: 3,
};

const refused = (reason: string) => new ServiceError("url_not_allowed", 422, { reason });
const failed = (reason: string, extra: Record<string, number> = {}) =>
  new ServiceError("fetch_failed", 422, { reason, ...extra });

/** The checked address to connect to for a URL, or an error. */
async function target(url: URL, p: FetchPolicy): Promise<{ address: string; family: number }> {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw refused("scheme");
  if (url.username || url.password) throw refused("credentials");
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!p.portAllowed(port)) throw refused("port");
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  let addresses: string[];
  if (isIP(host)) addresses = [host];
  else {
    try {
      addresses = await p.resolve(host);
    } catch {
      throw failed("dns");
    }
  }
  if (!addresses.length) throw failed("dns");
  // Every address must be allowed: a name that also resolves to a private one is refused.
  if (!addresses.every((a) => p.addressAllowed(a))) throw refused("address");
  return { address: addresses[0]!, family: isIP(addresses[0]!) };
}

interface Hop {
  status: number;
  location: string | null;
  body: Uint8Array | null;
  contentType: string | null;
}

function request(
  url: URL,
  to: { address: string; family: number },
  p: FetchPolicy,
  signal: AbortSignal,
): Promise<Hop> {
  // Connect to the checked address whatever the name resolves to now; TLS still checks the name.
  const lookup: LookupFunction = (_host, options, cb) => {
    if ((options as { all?: boolean }).all) {
      (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [to]);
    } else cb(null, to.address, to.family);
  };
  const lib = url.protocol === "https:" ? https : http;
  return new Promise<Hop>((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method: "GET",
        lookup,
        signal,
        headers: {
          accept: "image/*, application/pdf;q=0.9",
          "user-agent": "openodeon-media-fetch",
          "accept-encoding": "identity",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({
            status,
            location: res.headers.location ?? null,
            body: null,
            contentType: null,
          });
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(failed("status", { status }));
          return;
        }
        const declared = Number(res.headers["content-length"] ?? NaN);
        if (Number.isFinite(declared) && declared > p.maxBytes) {
          res.destroy();
          reject(new ServiceError("too_large", 422));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > p.maxBytes) {
            res.destroy();
            reject(new ServiceError("too_large", 422));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () =>
          resolve({
            status,
            location: null,
            body: new Uint8Array(Buffer.concat(chunks)),
            contentType: res.headers["content-type"] ?? null,
          }),
        );
        res.on("error", (err) => reject(err));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Fetches `raw` under `policy`. Throws a ServiceError (`url_not_allowed`, `fetch_failed`, `too_large`). */
export async function safeFetch(
  raw: string,
  policy: Partial<FetchPolicy> = {},
): Promise<{ bytes: Uint8Array; url: string }> {
  const p = { ...DEFAULT_FETCH_POLICY, ...policy };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw refused("url");
  }
  const signal = AbortSignal.timeout(p.timeoutMs);
  try {
    for (let hops = 0; ; hops++) {
      const to = await target(url, p);
      const res = await request(url, to, p, signal);
      if (res.body) return { bytes: res.body, url: url.href };
      if (!res.location) throw failed("redirect");
      if (hops >= p.maxRedirects) throw failed("redirects");
      try {
        url = new URL(res.location, url);
      } catch {
        throw failed("redirect");
      }
    }
  } catch (err) {
    if (err instanceof ServiceError) throw err;
    if (signal.aborted) throw failed("timeout");
    throw failed("network");
  }
}
