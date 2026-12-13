/**
 * What block renderers share: the heading, markdown, images, link buttons, times, data queries,
 * visitor filters (`filters.tsx`), paging and the frame placeholder. A block imports from here and from the modules it re-exports,
 * never from another block.
 */
import type { DataQuery, LinkTargetItem } from "@openodeon/schema";
import type { Child } from "hono/jsx";
import { LinkLogo, linkLogoSrc } from "../link-logo.tsx";
import { resolveLink } from "../links.ts";
import { markdownToHtml, type MarkdownOptions } from "../markdown.ts";
import { imageStyle, mediaImage, type ImageOptions } from "../media.ts";
import { Picture } from "../picture.tsx";
import { messages } from "../messages.ts";
import type { FeedItems, QueryFeed, RenderContext } from "../types.ts";
import { selfHref } from "../filters.tsx";

export {
  FilterEmpty,
  Filters,
  listFilters,
  selfHref,
  tagOptions,
  type FilterOption,
  type FilterParam,
  type FilterSpec,
  type ListFilters,
} from "../filters.tsx";
export { detailHref, resolveLink } from "../links.ts";
export { markdownExcerpt, markdownToHtml } from "../markdown.ts";
export { mediaImage, mediaVideo, type ImageOptions } from "../media.ts";

/** Class names joined, skipping what is empty or false. */
export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

/**
 * A block's heading: an `<h2>`, and nothing when the text is empty. Always use an `<h2>` for a
 * block's heading (a hero uses `<h1>`): the shell promotes the page's first to `<h1>` when no
 * hero carries one, and demotes every `<h1>` after the first. Style headings by class.
 */
export function BlockHeading({ text, class: className }: { text?: string; class?: string }) {
  return text ? <h2 class={cx("block-heading", className)}>{text}</h2> : null;
}

/** Markdown as HTML inside `<div class="md">`. Nothing for an empty text. */
export function Markdown({
  ctx,
  text,
  class: className,
  ...options
}: { ctx: RenderContext; text?: string; class?: string } & MarkdownOptions) {
  const html = markdownToHtml(ctx, text, options);
  return html ? (
    <div class={cx("md", className)} dangerouslySetInnerHTML={{ __html: html }} />
  ) : null;
}

/**
 * A media item as a responsive `<img>` in its `<picture>`: same-origin variants in `srcset`, its size, and the item's
 * own alt text. Nothing when the item is missing or is not an image. Pass `priority` for the one
 * image a page opens with; every other image loads lazily.
 */
export function MediaImage({
  ctx,
  id,
  class: className,
  priority,
  decorative,
  ...options
}: {
  ctx: RenderContext;
  id?: string | null;
  class?: string;
  priority?: boolean;
  /** The image repeats what the text beside it says: an empty `alt`. */
  decorative?: boolean;
} & ImageOptions) {
  const image = mediaImage(ctx, id, options);
  if (!image) return null;
  return (
    <Picture image={image}>
      <img
        class={className}
        src={image.src}
        srcset={image.srcset}
        sizes={image.sizes}
        width={image.width}
        height={image.height}
        alt={decorative ? "" : image.alt}
        data-crop={image.ratio ? "" : undefined}
        style={imageStyle(image)}
        loading={priority ? undefined : "lazy"}
        fetchpriority={priority ? "high" : undefined}
        decoding="async"
      />
    </Picture>
  );
}

/**
 * A link as an `<a>`, or nothing when it does not resolve. The label is the link's own,
 * else the target's title. `children` replaces the label. `logo` puts the logo of the site a web
 * address leads to before the label, the two in one `<span>`.
 */
export function LinkAnchor({
  ctx,
  link,
  class: className,
  logo,
  children,
}: {
  ctx: RenderContext;
  link?: LinkTargetItem | null;
  class?: string;
  logo?: boolean;
  children?: Child;
}) {
  const resolved = resolveLink(ctx, link);
  if (!resolved) return null;
  const label = children ?? resolved.label;
  return (
    <a class={className} href={resolved.href} rel={resolved.external ? "noopener" : undefined}>
      {logo && resolved.external && linkLogoSrc(ctx, resolved.href) ? (
        <span>
          <LinkLogo ctx={ctx} url={resolved.href} />
          {label}
        </span>
      ) : (
        label
      )}
    </a>
  );
}

/** A link as a button: `primary` filled, `secondary` outlined. Nothing when it does not resolve. */
export function LinkButton({
  ctx,
  link,
  variant = "primary",
  class: className,
}: {
  ctx: RenderContext;
  link?: LinkTargetItem | null;
  variant?: "primary" | "secondary";
  class?: string;
}) {
  return (
    <LinkAnchor
      ctx={ctx}
      link={link}
      class={cx("cta", variant === "secondary" && "cta-secondary", className)}
    />
  );
}

/**
 * The items a data block shows: its query resolved by the caller's core. A data block whose query
 * resolves to nothing renders nothing, its heading included: return `null` when this is
 * empty. `fallback` is the block's default query, used when the props hold none.
 */
export function queryItems<F extends QueryFeed>(
  ctx: RenderContext,
  source: F,
  query: DataQuery | undefined,
  fallback?: Omit<DataQuery, "source">,
): FeedItems[F][] {
  const q = query ?? { source, ...fallback };
  if (q.source !== source) return [];
  return ctx.data.query(q) as FeedItems[F][];
}

/** Items under one heading: a tag's, or the rest. `key` is the tag's id, empty for the rest. */
export interface TagGroup<T> {
  key: string;
  label: string;
  items: T[];
}

/**
 * `items` under each tag of `kind` that one of them holds, in the tags' order, an item under the
 * first of its tags. Items without such a tag come last under `other`. Without a kind, or when no
 * item holds a tag of it, there is one group without a label.
 */
export function tagGroups<T extends { tagIds?: string[] | undefined }>(
  ctx: RenderContext,
  items: T[],
  kind: string | undefined,
  other: string,
): TagGroup<T>[] {
  const tags = kind
    ? (ctx.data.query({
        source: "tags",
        filter: { kind },
        sort: "position",
      }) as FeedItems["tags"][])
    : [];
  const groups: TagGroup<T>[] = tags.map((tag) => ({ key: tag.id, label: tag.name, items: [] }));
  const rest: T[] = [];
  for (const item of items) {
    const group = groups.find((g) => item.tagIds?.includes(g.key));
    (group ? group.items : rest).push(item);
  }
  const filled = groups.filter((g) => g.items.length > 0);
  if (filled.length === 0) return [{ key: "", label: "", items }];
  if (rest.length > 0) filled.push({ key: "", label: other, items: rest });
  return filled;
}

/**
 * The panel a block's links to detail pages open in: an empty `<dialog>` the client
 * runtime fills with the page's own content. A link marked `data-odeon-quick` opens it; without
 * the runtime the link is followed. One per block, after its items.
 */
export function QuickView({ ctx }: { ctx: RenderContext }) {
  return (
    <dialog class="quick" aria-label={ctx.t(messages.quickLabel)} data-odeon-quick-dialog="">
      <div class="quick-bar">
        <a class="quick-open" href="" data-odeon-quick-open="">
          {ctx.t(messages.quickOpen)}
        </a>
        <form method="dialog">
          <button type="submit" class="quick-close" aria-label={ctx.t(messages.quickClose)}>
            <span aria-hidden="true">×</span>
          </button>
        </form>
      </div>
      <div class="quick-body" data-odeon-quick-body="" />
    </dialog>
  );
}

/** How a `<time>` is written. */
export type TimeFormatName = "time" | "range" | "day" | "date";

/**
 * A time in venue time, as `<time datetime>`. `range` takes `end`, which the runtime reads to
 * mark what is on now.
 */
export function Time({
  ctx,
  instant,
  end,
  format = "time",
  class: className,
}: {
  ctx: RenderContext;
  instant: string;
  end?: string;
  format?: TimeFormatName;
  class?: string;
}) {
  const text =
    format === "range" && end
      ? ctx.format.range(instant, end)
      : format === "day"
        ? ctx.format.dayLabel(instant)
        : format === "date"
          ? ctx.format.date(instant)
          : ctx.format.time(instant);
  return (
    <time
      class={className}
      datetime={instant}
      data-odeon-time-end={format === "range" ? end : undefined}
    >
      {text}
    </time>
  );
}

export interface Paged<T> {
  items: T[];
  page: number;
  pages: number;
}

/** The slice of `items` for the request's `?page=`, 1-based and clamped to a page that exists. */
export function paginate<T>(ctx: RenderContext, items: T[], pageSize: number): Paged<T> {
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const raw = Number.parseInt(ctx.query.get("page") ?? "1", 10);
  const page = Math.min(pages, Math.max(1, Number.isFinite(raw) ? raw : 1));
  return { items: items.slice((page - 1) * pageSize, page * pageSize), page, pages };
}

/** Previous and next links of a paged list. Nothing on a single page. Other parameters stay. */
export function Pager({
  ctx,
  page,
  pages,
  label,
}: {
  ctx: RenderContext;
  page: number;
  pages: number;
  label: string;
}) {
  if (pages <= 1) return null;
  const link = (n: number) => selfHref(ctx, { page: n === 1 ? undefined : String(n) });
  return (
    <nav class="pager" aria-label={label}>
      {page > 1 ? (
        <a href={link(page - 1)} rel="prev">
          {ctx.t(messages.pagerPrevious)}
        </a>
      ) : (
        <span aria-hidden="true" />
      )}
      <span class="pager-status">{ctx.t(messages.pagerStatus, { page, pages })}</span>
      {page < pages ? (
        <a href={link(page + 1)} rel="next">
          {ctx.t(messages.pagerNext)}
        </a>
      ) : (
        <span aria-hidden="true" />
      )}
    </nav>
  );
}

/**
 * Where a block would frame another site (`embed`, `video`), when the render asks for
 * placeholders: the editor's preview loads no other site. A frame nested in the
 * preview's sandbox would inherit it and mostly fail, and an edit should not call a video host on
 * every keystroke. Use it as
 * `ctx.frames === "placeholder" ? <FramePlaceholder … /> : <iframe … />`.
 */
export function FramePlaceholder({ ctx, url }: { ctx: RenderContext; url: string }) {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // Kept as typed.
  }
  return (
    <div class="frame-placeholder" data-odeon-frame-placeholder>
      {ctx.t(messages.framePlaceholder, { host })}
    </div>
  );
}
