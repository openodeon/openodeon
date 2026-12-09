/**
 * The site's configuration, from the environment.
 *
 *   ODEON_API_URL                    base URL of the API server (required)
 *   ODEON_SITE_PORT                  port to listen on, 3001 by default
 *   ODEON_SITE_EVENT                 slug of the event served on a host that resolves to nothing
 *   ODEON_SITE_DATA_MAX_BYTES        bound on feed data in memory, 256 MiB by default
 *   ODEON_SITE_PAGE_CACHE_MAX_BYTES  bound on rendered pages in memory, 64 MiB by default, 0 for none
 *   ODEON_TRUSTED_PROXIES            proxies whose X-Forwarded-* are believed, comma-separated
 *                                    addresses and CIDR ranges; loopback and private ranges by default
 *   ODEON_SITE_ADMIN_ORIGINS         origins that may frame a preview, comma-separated
 */
import { trustedProxyList } from "./client-address.ts";
import { adminOrigins } from "./headers.ts";

export interface SiteConfig {
  apiUrl: string;
  port: number;
  event?: string;
  dataMaxBytes?: number;
  pageCacheMaxBytes?: number;
  trustedProxies?: string[];
  adminOrigins: string[];
}

const list = (value: string | undefined): string[] | undefined =>
  value === undefined
    ? undefined
    : value
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);

/** The configuration, or the variables that are wrong. */
export function readConfig(
  env: Record<string, string | undefined>,
): { config: SiteConfig } | { invalid: string[] } {
  const invalid: string[] = [];
  const bytes = (name: string): number | undefined => {
    const raw = env[name]?.trim();
    if (!raw) return undefined;
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n < 0) invalid.push(name);
    return n;
  };

  const apiUrl = env.ODEON_API_URL?.trim() ?? "";
  if (!/^https?:\/\//.test(apiUrl)) invalid.push("ODEON_API_URL");
  const port = Number(env.ODEON_SITE_PORT?.trim() || 3001);
  if (!Number.isInteger(port) || port < 0 || port > 65535) invalid.push("ODEON_SITE_PORT");
  const dataMaxBytes = bytes("ODEON_SITE_DATA_MAX_BYTES");
  const pageCacheMaxBytes = bytes("ODEON_SITE_PAGE_CACHE_MAX_BYTES");

  // An empty value is the default, as Compose passes unset variables.
  const trustedProxies = env.ODEON_TRUSTED_PROXIES?.trim()
    ? list(env.ODEON_TRUSTED_PROXIES)
    : undefined;
  try {
    if (trustedProxies) trustedProxyList(trustedProxies);
  } catch {
    invalid.push("ODEON_TRUSTED_PROXIES");
  }
  let origins: string[] = [];
  try {
    origins = adminOrigins(list(env.ODEON_SITE_ADMIN_ORIGINS) ?? []);
  } catch {
    invalid.push("ODEON_SITE_ADMIN_ORIGINS");
  }

  if (invalid.length) return { invalid };
  const event = env.ODEON_SITE_EVENT?.trim();
  return {
    config: {
      apiUrl,
      port,
      ...(event ? { event } : {}),
      ...(dataMaxBytes !== undefined ? { dataMaxBytes } : {}),
      ...(pageCacheMaxBytes !== undefined ? { pageCacheMaxBytes } : {}),
      ...(trustedProxies ? { trustedProxies } : {}),
      adminOrigins: origins,
    },
  };
}
