/**
 * Hostnames of an event's site: what an organizer types made into a DNS name, the apex
 * and `www` pairing, and the DNS records to create. Pure.
 */
import { isIP } from "node:net";

const HOSTNAME_MAX = 253;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** Why a name is refused, as `reason` of `400 invalid_hostname`. */
export type HostnameError = "empty" | "invalid" | "ip" | "single_label" | "reserved" | "too_long";

export type HostnameResult = { ok: true; hostname: string } | { ok: false; reason: HostnameError };

/** Names an organizer cannot claim: the API's host and everything under the base domain. */
export interface ReservedHosts {
  apiHost: string;
  baseDomain: string | null;
}

/** A hostname as DNS spells it: lowercase, no trailing dot. */
export const dnsName = (name: string) => name.trim().toLowerCase().replace(/\.$/, "");

/** One DNS label, as the platform row holds it. */
export const isHostLabel = (label: string) => LABEL.test(label);

/**
 * Lowercases, trims, drops a scheme, path, query and port, converts unicode labels to punycode
 * (through URL parsing) and checks the result is a DNS name an organizer may connect: not an IP
 * address, a single label, the API host or a name at or under the base domain.
 */
export function normalizeHostname(input: string, reserved: ReservedHosts): HostnameResult {
  const fail = (reason: HostnameError): HostnameResult => ({ ok: false, reason });
  const raw = input.trim().toLowerCase();
  if (!raw) return fail("empty");
  let host: string;
  try {
    host = new URL(raw.includes("://") ? raw : `https://${raw}`).hostname;
  } catch {
    return fail("invalid");
  }
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host) return fail("empty");
  if (host.startsWith("[") || isIP(host)) return fail("ip");
  if (host.length > HOSTNAME_MAX) return fail("too_long");
  const labels = host.split(".");
  if (labels.length < 2) return fail("single_label");
  if (!labels.every(isHostLabel)) return fail("invalid");
  const base = reserved.baseDomain;
  if (host === reserved.apiHost || (base && (host === base || host.endsWith(`.${base}`)))) {
    return fail("reserved");
  }
  return { ok: true, hostname: host };
}

/** Second-level registries under two-letter country codes, so `example.co.uk` counts as an apex. */
const SECOND_LEVEL = new Set([
  "co",
  "com",
  "org",
  "net",
  "ac",
  "gov",
  "edu",
  "or",
  "ne",
  "ltd",
  "plc",
  "me",
  "nom",
]);

/** True for a registrable domain (no subdomain label). A heuristic: no public suffix list. */
export function isApexHostname(hostname: string): boolean {
  const labels = hostname.split(".");
  if (labels.length === 2) return true;
  if (labels.length !== 3) return false;
  return labels[2]!.length === 2 && SECOND_LEVEL.has(labels[1]!);
}

/** The other half of an apex and `www` pair, or null for any other subdomain. */
export function redirectPartner(hostname: string): string | null {
  if (hostname.startsWith("www.")) {
    const apex = hostname.slice(4);
    return isApexHostname(apex) ? apex : null;
  }
  return isApexHostname(hostname) ? `www.${hostname}` : null;
}

/** The names to connect for what the organizer typed: an apex or its `www` come together. */
export function domainPair(hostname: string): string[] {
  const partner = redirectPartner(hostname);
  return partner ? [hostname, partner] : [hostname];
}

/**
 * How many names count against the `custom_domains` limit: an apex and its `www` on the same
 * event count once.
 */
export function countedDomains(rows: readonly { eventId: string; hostname: string }[]): number {
  const held = new Set(rows.map((r) => `${r.eventId} ${r.hostname}`));
  return rows.filter(
    (r) =>
      !(r.hostname.startsWith("www.") && held.has(`${r.eventId} ${redirectPartner(r.hostname)}`)),
  ).length;
}

export interface DnsRecord {
  type: "CNAME" | "A" | "AAAA" | "TXT";
  /** Relative to the zone: `www`, `_openodeon.www`, or `@` for the apex. */
  name: string;
  value: string;
}

export interface DnsInstructions {
  kind: "subdomain" | "apex";
  records: DnsRecord[];
}

/** The name of the TXT record that proves ownership of `hostname`. */
export const verificationName = (hostname: string) => `_openodeon.${hostname}`;

/** The value that record holds. */
export const verificationValue = (token: string) => `openodeon-site-verification=${token}`;

export interface InstructionInput {
  /** `{label}.{base domain}`, or null when the operator set no base domain. */
  platformHost: string | null;
  /** The install's addresses, when the operator configured them or the platform hostname has some. */
  ipv4: readonly string[];
  ipv6: readonly string[];
  token: string;
}

/**
 * What the organizer adds at their DNS provider so `hostname` reaches the site and verifies:
 * a CNAME to the platform hostname for a subdomain; addresses and the ownership TXT record for an
 * apex, or for any name when the install has no base domain.
 */
export function dnsInstructions(hostname: string, o: InstructionInput): DnsInstructions {
  const apex = isApexHostname(hostname);
  const labels = hostname.split(".");
  // The zone is the registrable domain: the labels before it are the record's name.
  let depth = 0;
  if (!apex) {
    depth = 1;
    while (depth < labels.length - 2 && !isApexHostname(labels.slice(depth).join("."))) depth++;
  }
  const name = depth ? labels.slice(0, depth).join(".") : "@";
  if (!apex && o.platformHost) {
    return { kind: "subdomain", records: [{ type: "CNAME", name, value: o.platformHost }] };
  }
  return {
    kind: apex ? "apex" : "subdomain",
    records: [
      ...o.ipv4.map((value) => ({ type: "A" as const, name, value })),
      ...o.ipv6.map((value) => ({ type: "AAAA" as const, name, value })),
      {
        type: "TXT",
        name: depth ? `_openodeon.${name}` : "_openodeon",
        value: verificationValue(o.token),
      },
    ],
  };
}
