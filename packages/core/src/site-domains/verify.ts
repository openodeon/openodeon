/**
 * Verifying a custom domain from DNS. Two things must hold:
 *
 * - ownership: the name's CNAME chain reaches the event's platform hostname, or a TXT record at
 *   `_openodeon.{hostname}` holds the event's token;
 * - routing: every A and AAAA record of the name is one of the install's addresses (the ones the
 *   operator configured, else those of the platform hostname, else the check is skipped).
 *
 * A name whose CNAME chain reaches the platform hostname holds both: it answers wherever that
 * hostname does, and its addresses are not compared. They are the operator's own record, which
 * may name a CDN whose addresses differ from one lookup to the next.
 *
 * The server never calls the hostname over HTTP, so it makes no outbound request to an address
 * the organizer chose. DNS is read through a `DnsResolver`, so tests give their own.
 */
import { createHmac, hkdfSync } from "node:crypto";
import { isIP } from "node:net";
import type { Keyring } from "../keyring.ts";
import { dnsName, verificationName, verificationValue } from "./hostname.ts";

/** DNS lookups of one record type. Each answers an empty list when the name has none or DNS fails. */
export interface DnsResolver {
  cname(name: string): Promise<string[]>;
  a(name: string): Promise<string[]>;
  aaaa(name: string): Promise<string[]>;
  txt(name: string): Promise<string[]>;
}

export type DnsFailure = "dns_missing" | "dns_mismatch" | "txt_missing";

/**
 * The token an organizer publishes to prove a name is theirs: an HMAC of the organization, event
 * and hostname, with a key derived from a secrets key. A published record stays in DNS for as
 * long as the name is used, so the key is the install's long-lived one (`ODEON_SECRETS_KEY`).
 */
export function verificationToken(
  secret: string,
  orgId: string,
  eventId: string,
  hostname: string,
): string {
  const key = Buffer.from(
    hkdfSync("sha256", secret, Buffer.alloc(0), "openodeon site domains v1", 32),
  );
  return createHmac("sha256", key)
    .update(JSON.stringify([orgId, eventId, hostname]))
    .digest("base64url");
}

/**
 * The tokens of a name under each key of the secrets keyring, the current one first: the current
 * one is the one shown, and a record made under an older key in the ring still proves the name.
 */
export function verificationTokens(
  ring: Keyring,
  orgId: string,
  eventId: string,
  hostname: string,
): string[] {
  return [ring.current, ...ring.previous].map((k) =>
    verificationToken(k, orgId, eventId, hostname),
  );
}

/** An address as compared: IPv6 in its shortest spelling, IPv4 as is. */
function address(a: string): string {
  if (isIP(a) !== 6) return a.trim();
  try {
    return new URL(`http://[${a}]`).hostname.slice(1, -1);
  } catch {
    return a.trim().toLowerCase();
  }
}

const CNAME_HOPS = 10;

export interface DnsCheckInput {
  hostname: string;
  /** `{label}.{base domain}` of the event, or null without a base domain. */
  platformHost: string | null;
  /** The addresses the operator configured (`ODEON_SITE_IPV4`, `ODEON_SITE_IPV6`). */
  addresses: readonly string[];
  /** The tokens a TXT record may hold (`verificationTokens`). */
  tokens: readonly string[];
}

/** Null when the name verifies, else why it does not. */
export async function checkDns(
  resolver: DnsResolver,
  input: DnsCheckInput,
): Promise<DnsFailure | null> {
  const platform = input.platformHost ? dnsName(input.platformHost) : null;
  let aliased = false;
  let name = dnsName(input.hostname);
  for (let hop = 0; hop < CNAME_HOPS; hop++) {
    const [next] = await resolver.cname(name);
    if (!next) break;
    aliased = true;
    name = dnsName(next);
    // The name follows the platform hostname: it is routed wherever the operator points that.
    if (name === platform) return null;
  }
  const records = await resolver.txt(verificationName(input.hostname));
  const values = new Set(input.tokens.map(verificationValue));
  const owned = records.some((r) => values.has(r.trim()));
  const [a, aaaa] = await Promise.all([resolver.a(input.hostname), resolver.aaaa(input.hostname)]);
  const found = [...a, ...aaaa].map(address);
  let expected = input.addresses.map(address);
  if (!expected.length && platform) {
    const [pa, paaaa] = await Promise.all([resolver.a(platform), resolver.aaaa(platform)]);
    expected = [...pa, ...paaaa].map(address);
  }
  if (!found.length && !aliased) return owned && !expected.length ? null : "dns_missing";
  if (expected.length && (!found.length || found.some((f) => !expected.includes(f)))) {
    return "dns_mismatch";
  }
  return owned ? null : "txt_missing";
}
