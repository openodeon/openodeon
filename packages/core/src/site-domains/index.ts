/**
 * Website routing: the hostnames an event's site answers at, their DNS checks and the
 * host lookup. These read the database and Node's DNS and crypto.
 */
export {
  canonicalSiteHost,
  checkSiteDomain,
  createSiteDomainService,
  EVENT_DOMAINS_MAX,
  FAILED_DAYS_MAX,
  hostEvent,
  nextCheck,
  organizationDomains,
  siteHost,
  tlsAllowed,
  type InOrg,
  type OrganizationDomain,
  type SiteDomain,
  type SiteDomainHooks,
  type SiteDomainOptions,
  type SiteDomainService,
  type SiteHost,
} from "./domains.ts";
export {
  countedDomains,
  dnsInstructions,
  domainPair,
  normalizeHostname,
  type DnsInstructions,
  type DnsRecord,
} from "./hostname.ts";
export { checkDns, verificationToken, verificationTokens, type DnsResolver } from "./verify.ts";
