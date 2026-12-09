/**
 * Logos of the sites links lead to: the address of the logo.dev image of a link's site,
 * shown beside the link on the website and in the apps. The apps run the same rules in the Rust
 * core (`crates/core/src/link_logo.rs`), and `vectors/link-logos.json` holds both.
 *
 * A logo is named by a domain. A host of a known service is named by the service's domain
 * (`youtu.be` by `youtube.com`, `open.spotify.com` by `spotify.com`), any other by itself without
 * `www.` or `m.`. Only an install with a logo.dev publishable key (`ODEON_LOGO_DEV_TOKEN`) has
 * logos: its snapshots carry the key as `logoDevToken`, and without it nothing asks logo.dev for
 * anything.
 *
 * The visitor's browser or the attendee's phone loads the image from `img.logo.dev` itself, so
 * logo.dev sees their address. The install does not proxy the images to hide it: logo.dev's fair
 * use policy forbids a server that fetches its images and passes them to users. The key is the
 * install's, not an organization's, because the operator holds the logo.dev account and its
 * terms.
 */
import { z } from "zod";

/**
 * A logo.dev publishable key (`pk_…`), which logo.dev issues to be read by anyone: it is written
 * into every image address. A secret key (`sk_…`) is refused.
 */
export const logoDevTokenSchema = z.string().regex(/^pk_[A-Za-z0-9_-]{8,128}$/);

/**
 * Hosts that stand for a service, their subdomains included, and the domain its logo is under.
 * The table is also in the Rust core (`crates/core/src/link_logo.rs`): a service added here is
 * added there, and to the vectors, which catch a drift only for the hosts they name.
 */
const SERVICES: readonly (readonly [domain: string, hosts: readonly string[]])[] = [
  ["music.apple.com", ["music.apple.com", "itunes.apple.com", "apple.co"]],
  ["music.youtube.com", ["music.youtube.com"]],
  ["youtube.com", ["youtube.com", "youtu.be"]],
  ["instagram.com", ["instagram.com", "instagr.am"]],
  ["facebook.com", ["facebook.com", "fb.com", "fb.me", "m.me"]],
  ["tiktok.com", ["tiktok.com"]],
  ["x.com", ["x.com", "twitter.com"]],
  ["spotify.com", ["spotify.com", "spotify.link"]],
  ["soundcloud.com", ["soundcloud.com", "snd.sc"]],
  ["bandcamp.com", ["bandcamp.com"]],
  ["deezer.com", ["deezer.com", "deezer.page.link"]],
  ["tidal.com", ["tidal.com"]],
  ["ra.co", ["ra.co", "residentadvisor.net"]],
  ["mixcloud.com", ["mixcloud.com"]],
  ["beatport.com", ["beatport.com"]],
  ["linkedin.com", ["linkedin.com", "lnkd.in"]],
  ["whatsapp.com", ["whatsapp.com", "wa.me"]],
  ["telegram.org", ["t.me", "telegram.me", "telegram.org"]],
  ["threads.net", ["threads.net", "threads.com"]],
  ["bsky.app", ["bsky.app"]],
  ["discord.com", ["discord.com", "discord.gg"]],
  ["twitch.tv", ["twitch.tv"]],
  ["snapchat.com", ["snapchat.com"]],
  ["pinterest.com", ["pinterest.com", "pin.it"]],
  ["vimeo.com", ["vimeo.com"]],
  ["wikipedia.org", ["wikipedia.org"]],
];

/** A host name logo.dev can be asked about: labels of letters, digits and hyphens, with a dot. */
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * The domain a web address's logo is under, or null when it has none: not an `http(s)` address,
 * or a host that is not a public name (`localhost`, an IP address).
 */
export function linkLogoDomain(url: string): string | null {
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    host = u.hostname.toLowerCase().replace(/^(?:www|m)\./, "");
  } catch {
    return null;
  }
  if (!DOMAIN.test(host)) return null;
  for (const [domain, hosts] of SERVICES) {
    if (hosts.some((h) => host === h || host.endsWith(`.${h}`))) return domain;
  }
  return host;
}

/** The pixels of the image asked for: enough for a 24 px logo at three device pixels per pixel. */
export const LINK_LOGO_SIZE = 64;

/**
 * The address of the logo of a web address's site, or null without a key or a domain. `dark`
 * asks for the logo drawn for a dark background. A site logo.dev has no logo of answers 404, so a
 * client shows nothing, or its own icon, instead of a made-up monogram.
 */
export function linkLogoUrl(
  token: string | undefined,
  url: string,
  options: { dark?: boolean } = {},
): string | null {
  const domain = token ? linkLogoDomain(url) : null;
  if (!domain) return null;
  const query = new URLSearchParams({
    token: token!,
    size: String(LINK_LOGO_SIZE),
    format: "png",
    theme: options.dark ? "dark" : "light",
    fallback: "404",
  });
  return `https://img.logo.dev/${domain}?${query}`;
}
