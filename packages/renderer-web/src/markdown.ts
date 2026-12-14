/**
 * Markdown to HTML. Long text is CommonMark everywhere: block bodies, biographies,
 * article bodies, the footer text. micromark renders it without raw HTML, so what an organizer
 * types can never become markup of its own. Its links and images are then resolved:
 *
 * - `page:<id>`, `participant:<id>`, `place:<id>`, `article:<id>`, `session:<id>`, `activity:<id>`
 *   resolve like a link target. One that does not resolve leaves its text as plain text.
 * - `media:<id>` as an image is the media item, responsive and same-origin. As a link it is the
 *   file. A missing item leaves the link's text, and no image.
 * - `http(s)`, `mailto:`, `tel:`, `#fragment` and site paths are kept. Any other destination is
 *   dropped the same way, and an image may only come from `https`.
 *
 * Headings are shifted down so text never adds a second `<h1>` to a page.
 */
import { parseMarkdownLinkRef } from "@openodeon/schema";
import { micromark } from "micromark";
import { resolveLink } from "./links.ts";
import { mediaImage, mediaItem, mediaUrl, type ImageOptions } from "./media.ts";
import { pictureHtml } from "./picture.tsx";
import type { RenderContext } from "./types.ts";
import { href, isHostPath } from "./url.ts";

type MarkdownContext = Pick<
  RenderContext,
  "site" | "pages" | "data" | "locale" | "event" | "preview" | "urls"
>;

export interface MarkdownOptions {
  /** How many levels headings move down: 2 by default, so `#` is an `<h3>` under a block's `<h2>`. */
  headingShift?: number;
  /** How images are sized. Default: up to 960 pixels wide. */
  image?: ImageOptions;
  /**
   * Where a link's destination leads, in place of the site's own resolution: the app screen's
   * markdown, whose links lead to screens of the app. Null leaves the link's text.
   */
  link?: (destination: string) => { href: string; external: boolean } | null;
}

const MEDIA_REF = /^media:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const SAFE_SCHEME = /^(https?:|mailto:|tel:)/i;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** `html` with `data-block-id` on its first element; unchanged when the block rendered nothing. */
export function withBlockId(html: string, id: string): string {
  return html.replace(/^(\s*<[a-zA-Z][a-zA-Z0-9-]*)/, `$1 data-block-id="${escapeHtml(id)}"`);
}

/** micromark writes attribute values with these four entities and no other. */
function unescapeAttribute(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** micromark percent-encodes destinations; ids and schemes are ASCII, so only decode when needed. */
function destination(value: string): string {
  const raw = unescapeAttribute(value);
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
}

/** Where a markdown link leads for this request, or null when it leads nowhere public. */
function linkHref(ctx: MarkdownContext, value: string): { href: string; external: boolean } | null {
  const dest = destination(value);
  const ref = parseMarkdownLinkRef(dest);
  if (ref) {
    const link =
      ref.scheme === "page"
        ? resolveLink(ctx, { kind: "page", pageId: ref.id })
        : resolveLink(ctx, { kind: "entity", entity: ref.scheme, id: ref.id });
    return link ? { href: link.href, external: false } : null;
  }
  const media = MEDIA_REF.exec(dest);
  if (media) {
    const url = mediaUrl(ctx, mediaItem(ctx, media[1]!.toLowerCase()));
    return url === null ? null : { href: url, external: false };
  }
  const raw = unescapeAttribute(value);
  if (SAFE_SCHEME.test(raw)) return { href: raw, external: /^https?:/i.test(raw) };
  if (raw.startsWith("#")) return { href: raw, external: false };
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\")) {
    return { href: isHostPath(raw) ? raw : href(ctx, raw), external: false };
  }
  return null;
}

function image(ctx: MarkdownContext, src: string, alt: string, options?: ImageOptions): string {
  const dest = destination(src);
  const media = MEDIA_REF.exec(dest);
  if (media) {
    const model = mediaImage(ctx, media[1]!.toLowerCase(), options ?? { width: 960 });
    if (!model) return "";
    const attrs = [
      `src="${escapeHtml(model.src)}"`,
      model.srcset ? `srcset="${escapeHtml(model.srcset)}"` : "",
      model.sizes ? `sizes="${escapeHtml(model.sizes)}"` : "",
      model.width ? `width="${model.width}"` : "",
      model.height ? `height="${model.height}"` : "",
      // The text the author wrote wins over the media item's own (both are already escaped or not).
      `alt="${alt || escapeHtml(model.alt)}"`,
      'loading="lazy"',
      'decoding="async"',
    ].filter(Boolean);
    return pictureHtml(model, `<img ${attrs.join(" ")}/>`, escapeHtml);
  }
  const raw = unescapeAttribute(src);
  return /^https:/i.test(raw)
    ? `<img src="${src}" alt="${alt}" loading="lazy" decoding="async" referrerpolicy="no-referrer"/>`
    : "";
}

const TAGS =
  /<a href="([^"]*)"(?: title="[^"]*")?>|<\/a>|<img src="([^"]*)" alt="([^"]*)"(?: title="[^"]*")? \/>|<(\/?)h([1-6])>/g;

/**
 * Markdown as an HTML string, safe to place in the page. Wrap it in an element with class `md`,
 * or use `<Markdown>` from the block helpers.
 */
export function markdownToHtml(
  ctx: MarkdownContext,
  text: string | null | undefined,
  options: MarkdownOptions = {},
): string {
  if (!text?.trim()) return "";
  const shift = options.headingShift ?? 2;
  // A dropped link leaves its text: skip its closing tag too. Links do not nest in CommonMark.
  let dropped = false;
  return micromark(text, { allowDangerousProtocol: true }).replace(
    TAGS,
    (
      tag,
      linkTo: string | undefined,
      src: string | undefined,
      alt: string | undefined,
      close,
      level,
    ) => {
      if (level !== undefined) return `<${close}h${Math.min(6, Number(level) + shift)}>`;
      if (src !== undefined) return image(ctx, src, alt ?? "", options.image);
      if (tag === "</a>") {
        if (!dropped) return tag;
        dropped = false;
        return "";
      }
      const link = options.link
        ? options.link(destination(linkTo ?? ""))
        : linkHref(ctx, linkTo ?? "");
      if (!link) {
        dropped = true;
        return "";
      }
      return `<a href="${escapeHtml(link.href)}"${link.external ? ' rel="noopener"' : ""}>`;
    },
  );
}

/** The first `max` characters of markdown as plain text, for descriptions and structured data. */
export function markdownExcerpt(text: string | null | undefined, max = 300): string {
  if (!text) return "";
  const plain = micromark(text)
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return cut(plain, max);
}

/** The first `max` characters of plain text on one line, cut at a word. */
export function textExcerpt(text: string | null | undefined, max = 300): string {
  return text ? cut(text.replace(/\s+/g, " ").trim(), max) : "";
}

function cut(plain: string, max: number): string {
  if (plain.length <= max) return plain;
  const head = plain.slice(0, max);
  const space = head.lastIndexOf(" ");
  return `${(space > max * 0.6 ? head.slice(0, space) : head).trimEnd()}…`;
}
