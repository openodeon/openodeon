/**
 * Markdown as the app draws it (`MarkdownText`, `UI/Markdown.swift`): headings, paragraphs,
 * lists, quotes, rules and pictures, with bold, italic, code and links inline. A link to a web
 * address, an email or a number keeps its address; a link to an item (`participant:<id>`,
 * `place:<id>`, `article:<id>`, `session:<id>`) is drawn and leads nowhere in the frame; a link
 * to a page of the website (`page:<id>`) is drawn when the event has a site; any other keeps its
 * text only.
 */
import { markdownToHtml } from "../markdown.ts";
import type { AppContext } from "./contract.ts";

const ITEM = /^(participant|place|article|session):/i;

function link(ctx: AppContext, destination: string): { href: string; external: boolean } | null {
  if (/^https?:/i.test(destination)) return { href: destination, external: true };
  if (/^(mailto|tel):/i.test(destination)) return { href: destination, external: false };
  if (ITEM.test(destination)) return { href: "#", external: false };
  if (/^page:/i.test(destination) && ctx.event.siteUrl) return { href: "#", external: false };
  return null;
}

/** Markdown inside `<div class="oa-md">`. Nothing for an empty text. */
export function AppMarkdown({
  ctx,
  text,
  class: className,
}: {
  ctx: AppContext;
  text?: string | undefined;
  class?: string;
}) {
  const html = markdownToHtml({ data: ctx.data, urls: ctx.urls } as never, text, {
    headingShift: 2,
    link: (destination) => link(ctx, destination),
  });
  return html ? (
    <div
      class={["oa-md", className].filter(Boolean).join(" ")}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  ) : null;
}

/**
 * The first `max` characters of markdown as plain text (`MarkdownText.excerpt`), cut at a word
 * with an ellipsis. Inline marks leave nothing behind: `*Thursday*.` reads "Thursday.".
 */
export function markdownPlain(text: string | null | undefined, max: number): string {
  if (!text) return "";
  const html = markdownToHtml(
    { data: { get: () => undefined }, urls: { media: "" } } as never,
    text,
    {
      link: () => null,
    },
  );
  const plain = html
    .replace(/<\/(p|li|h[1-6]|blockquote)>|<br\s*\/?>/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
}
