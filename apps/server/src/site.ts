/**
 * What the website routing services need from this process: their options from the
 * configuration, and DNS through `node:dns`.
 */
import { Resolver } from "node:dns/promises";
import type { DnsResolver, SiteDomainOptions } from "@openodeon/core";
import type { Config } from "./config.ts";

/** How long one DNS lookup may take. */
const DNS_TIMEOUT_MS = 5000;

/** DNS through the system's resolvers. A name without the record, or a failed lookup, is `[]`. */
export function nodeResolver(timeout = DNS_TIMEOUT_MS): DnsResolver {
  const dns = new Resolver({ timeout, tries: 1 });
  const none = () => [] as string[];
  return {
    cname: (name) => dns.resolveCname(name).catch(none),
    a: (name) => dns.resolve4(name).catch(none),
    aaaa: (name) => dns.resolve6(name).catch(none),
    // A TXT record comes in chunks of at most 255 bytes.
    txt: (name) =>
      dns.resolveTxt(name).then((records) => records.map((chunks) => chunks.join("")), none),
  };
}

export function siteDomainOptions(
  config: Pick<Config, "baseUrl" | "secrets" | "site">,
): SiteDomainOptions {
  return {
    baseDomain: config.site.baseDomain,
    apiHost: new URL(config.baseUrl).hostname,
    ipv4: config.site.ipv4,
    ipv6: config.site.ipv6,
    keys: config.secrets,
    resolver: nodeResolver(),
  };
}
