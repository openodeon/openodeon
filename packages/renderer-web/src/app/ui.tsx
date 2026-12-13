/**
 * What the app's block renderers share, each the HTML of a view of the iPhone app
 * (`apps/ios/Sources/UI/Components.swift`, `RemoteImage.swift`): the block and group headings,
 * the card, pictures with the placeholder art, the favorite heart, filter chips, the visitor
 * filters, the badge, the button label and the empty state. A block imports from here, never from
 * another block. The rules are in `css.ts`.
 */
import { filterLayout, type DataQuery } from "@openodeon/schema";
import type { Child } from "hono/jsx";
import { mediaImage, type ImageOptions } from "../media.ts";
import { Picture } from "../picture.tsx";
import type { FeedItems, QueryFeed } from "../types.ts";
import type { AppContext } from "./contract.ts";
import { Icon, type IconName } from "./icons.tsx";
import { selfHref } from "./links.ts";
import { appMessages } from "./messages.ts";

export { Icon, Svg, type IconName } from "./icons.tsx";
export { resolveAppLink, selfHref, type AppLink } from "./links.ts";
export { AppMarkdown, markdownPlain } from "./markdown.tsx";
export { sp, text } from "./tokens.ts";

/** Class names joined, skipping what is empty or false. */
export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

/** A block's heading (`BlockHeading`): nothing when the text is empty. */
export function Heading({ text }: { text?: string | undefined }) {
  return text ? <h2 class="oa-heading">{text}</h2> : null;
}

/** A group's heading inside a block (`GroupHeading`): a day, a place, a tier. */
export function GroupHeading({ text, class: className }: { text: string; class?: string }) {
  return <h3 class={cx("oa-group-heading", className)}>{text}</h3>;
}

/**
 * The items a data block shows: its query resolved by the caller's core. A data block whose query
 * resolves to nothing renders nothing, its heading included: return `null` when this is empty.
 */
export function queryItems<F extends QueryFeed>(
  ctx: AppContext,
  source: F,
  query: DataQuery | undefined,
  fallback?: Omit<DataQuery, "source">,
): FeedItems[F][] {
  const q = query ?? { source, ...fallback };
  if (q.source !== source) return [];
  return ctx.data.query(q) as FeedItems[F][];
}

/** FNV-1a over the UTF-8 bytes, as the app seeds its placeholder art (`PlaceholderArt.hash`). */
export function artHash(seed: string): number {
  let h = 2_166_136_261;
  for (const b of new TextEncoder().encode(seed)) h = Math.imul(h ^ b, 16_777_619) >>> 0;
  return h >>> 0;
}

/**
 * The app's placeholder art (`PlaceholderArt`): a soft two-tone gradient of the theme with a
 * pale disc, varied by `seed`. Fills its positioned parent.
 */
export function PlaceholderArt({ seed }: { seed: string }) {
  const h = artHash(seed);
  const cos = Math.cos(((h % 360) * Math.PI) / 180);
  const mix = ((h >>> 9) % 100) / 100;
  const id = `oa-art-${h.toString(36)}`;
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  return (
    <span
      class="oa-art"
      style={`--art-x:${(h % 120) - 60}px;--art-y:${((h >>> 4) % 100) - 30}px`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 1 1" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id} x1={n(0.5 + 0.5 * cos)} y1="0" x2={n(0.5 - 0.5 * cos)} y2="1">
            <stop stop-color="var(--primary)" stop-opacity={n(0.85 - mix * 0.25)} />
            <stop offset="1" stop-color="var(--accent)" stop-opacity={n(0.6 + mix * 0.3)} />
          </linearGradient>
        </defs>
        <rect width="1" height="1" fill={`url(#${id})`} />
      </svg>
    </span>
  );
}

/**
 * A media item that fills its box (`MediaImage`): the placeholder art, stable per `seed`, and the
 * picture over it once there is one. The box is the caller's: give `class` a size or an
 * `aspect-ratio`. `children` are drawn over the placeholder only (an avatar's initials).
 * `fit: "contain"` shows the whole picture and no art, as a logo.
 */
export function MediaFill({
  ctx,
  id,
  seed,
  class: className,
  fit = "cover",
  children,
  ...options
}: {
  ctx: AppContext;
  id?: string | null | undefined;
  seed?: string;
  class?: string;
  fit?: "cover" | "contain";
  children?: Child;
} & ImageOptions) {
  const image = ctx.media === "live" ? mediaImage(ctx, id, options) : null;
  return (
    <span class={cx("oa-media", fit === "contain" && "oa-media-contain", className)}>
      {image ? null : fit === "cover" ? <PlaceholderArt seed={seed ?? id ?? ""} /> : null}
      {image ? null : children}
      {image ? (
        <Picture image={image}>
          <img
            src={image.src}
            srcset={image.srcset}
            sizes={image.sizes}
            alt={image.alt}
            // Behind a picture that fills its box only: one shown whole would keep it in its margins.
            style={image.color && fit === "cover" ? `background-color:${image.color}` : undefined}
            loading="lazy"
            decoding="async"
          />
        </Picture>
      ) : null}
    </span>
  );
}

/** Initials for avatars without a photo (`initials`). */
export function initials(name: string): string {
  const letters = name
    .split(" ")
    .filter((w) => /^\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => [...w][0]!.toLocaleUpperCase());
  return letters.length ? letters.join("") : ([...name][0] ?? "").toLocaleUpperCase();
}

/**
 * The favorite heart of an item (`FavoriteButton`): filled in the primary colour once it is a
 * favorite. Nothing when favorites are switched off. `key` is `session:<id>`, `participant:<id>`.
 * The frame draws it; it does not toggle.
 */
export function FavoriteHeart({
  ctx,
  item,
  onImage,
}: {
  ctx: AppContext;
  item: string;
  /** Over a picture: white, on a dark disc. */
  onImage?: boolean;
}) {
  const on = ctx.favorites.has(item);
  return (
    <span
      class={cx("oa-heart", on && "oa-heart-on", onImage && "oa-heart-on-image")}
      role="img"
      aria-label={ctx.t(on ? appMessages.favoriteRemove : appMessages.favoriteAdd)}
    >
      <Icon name="heart" filled={on} />
    </span>
  );
}

/** One choice of a filter: a tag's id or a festival day, and what the chip says. */
export interface FilterOption {
  value: string;
  label: string;
}

/**
 * Filter chips (`FilterChips`): one per option and, with `showsAll`, a first one that clears the
 * pick. Fewer than two options render none, unless `one` (a season beside sessions in none). Each chip is a link to this screen with `param` set,
 * which the frame's runtime applies in place (`data-odeon-filter`); pass `server` for a pick the
 * block renders by (a timetable's day), which is then followed as a link and rendered again.
 */
export function Chips({
  ctx,
  param,
  label,
  options,
  picked,
  showsAll = true,
  allLabel,
  server,
  one,
}: {
  ctx: AppContext;
  param: string;
  /** Names the group of chips for assistive technology. */
  label: string;
  options: readonly FilterOption[];
  picked: string | undefined;
  showsAll?: boolean;
  allLabel?: string;
  server?: boolean;
  one?: boolean;
}) {
  if (options.length < (one ? 1 : 2)) return null;
  const to = (value: string | undefined) => selfHref(ctx, { [param]: value });
  return (
    <nav
      class="oa-chips"
      aria-label={label}
      data-odeon-filter={param}
      data-odeon-param={server ? param : undefined}
    >
      {showsAll ? (
        <a
          href={to(undefined)}
          data-odeon-filter-value=""
          aria-current={picked ? undefined : "true"}
        >
          {allLabel ?? ctx.t(appMessages.filterAll)}
        </a>
      ) : null}
      {options.map((o) => (
        <a
          href={to(o.value)}
          data-odeon-filter-value={o.value}
          aria-current={o.value === picked ? "true" : undefined}
        >
          {o.label}
        </a>
      ))}
    </nav>
  );
}

/** A visitor filter of a list (CONTRACT.md "Visitor filters"): its name and its options. */
export interface VisitorFilter {
  name: string;
  options: readonly FilterOption[];
}

/**
 * A list's visitor filters as the app draws them on opening, nothing picked: those
 * with two options or more, laid out by `filterLayout`. `chips`: the only filter's options as a
 * row of toggle chips. `bar`: one row of controls, each the filter's name and a chevron, which
 * opens its options in a sheet in the app. The row scrolls sideways. The frame draws them; they do
 * nothing.
 */
export function VisitorFilters({ filters }: { filters: readonly VisitorFilter[] }) {
  const offered = filters.filter((f) => f.options.length > 1);
  const layout = filterLayout(offered.map((f) => f.options.length));
  if (layout === null) return null;
  if (layout === "chips") {
    const only = offered[0]!;
    return (
      <div class="oa-filters" role="group" aria-label={only.name}>
        {only.options.map((o) => (
          <button type="button" class="oa-filter-chip" aria-pressed="false">
            {o.label}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div class="oa-filters">
      {offered.map((f) => (
        <button
          type="button"
          class="oa-filter-control"
          aria-haspopup="dialog"
          aria-expanded="false"
        >
          <span>{f.name}</span>
          <Icon name="chevronDown" />
        </button>
      ))}
    </div>
  );
}

/** What a list says when its filters keep none of it. */
export function FilterEmpty({ ctx }: { ctx: AppContext }) {
  return (
    <p class="oa-filter-empty" role="status">
      {ctx.t(appMessages.filterEmpty)}
    </p>
  );
}

/** The value of a filter this screen's query picked, when the block offers it. */
export function pickedFilter(
  ctx: AppContext,
  param: string,
  options: readonly FilterOption[],
): string | undefined {
  const asked = ctx.query.get(param);
  return asked !== null && options.some((o) => o.value === asked) ? asked : undefined;
}

/** The tags of a kind that at least one of `items` holds, in the tags' order, as filter options. */
export function tagOptions(
  ctx: AppContext,
  items: readonly { tagIds?: string[] | undefined }[],
  kind: string | undefined,
): FilterOption[] {
  if (!kind) return [];
  const held = new Set(items.flatMap((i) => i.tagIds ?? []));
  return (
    ctx.data.query({ source: "tags", filter: { kind }, sort: "position" }) as FeedItems["tags"][]
  )
    .filter((tag) => held.has(tag.id))
    .map((tag) => ({ value: tag.id, label: tag.name }));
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
  ctx: AppContext,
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

/** A small capsule label (`Badge`): "On now", "Pinned". Tinted, or filled in the primary colour. */
export function Badge({
  text,
  filled,
  neutral,
}: {
  text: string;
  filled?: boolean;
  /** Tinted in the text colour, not the primary: a state that sells nothing (cancelled, postponed). */
  neutral?: boolean;
}) {
  return (
    <span class={cx("oa-badge", filled && "oa-badge-filled", neutral && "oa-badge-neutral")}>
      {text}
    </span>
  );
}

/**
 * The filled or tinted label of a block's button (`ActionLabel`), as wide as its place. `href`
 * makes it a link the frame follows (a screen of the app); without one it is drawn only.
 */
export function ActionLabel({
  title,
  secondary,
  opensPage,
  href,
  class: className,
}: {
  title: string;
  secondary?: boolean;
  /** It opens a web page: an arrow out after the title. */
  opensPage?: boolean;
  href?: string | undefined;
  class?: string;
}) {
  const body = (
    <>
      <span>{title}</span>
      {opensPage ? <Icon name="arrowUpForward" class="oa-action-out" /> : null}
    </>
  );
  const classes = cx("oa-action", secondary && "oa-action-secondary", className);
  return href ? (
    <a class={classes} href={href}>
      {body}
    </a>
  ) : (
    <span class={classes} role="button">
      {body}
    </span>
  );
}

/** The theme's surface, radius and a hairline (`odeonCard`). */
export function Card({
  class: className,
  flat,
  children,
  ...attrs
}: {
  class?: string;
  /** Without the shadow (`elevated: false`). */
  flat?: boolean;
  children?: Child;
  [attr: `data-${string}`]: string | undefined;
}) {
  return (
    <div class={cx("oa-card", flat && "oa-card-flat", className)} {...attrs}>
      {children}
    </div>
  );
}

/** A row's chevron: the row opens a screen. */
export function RowChevron({ icon = "chevronForward" }: { icon?: IconName }) {
  return <Icon name={icon} class="oa-row-chevron" />;
}

/**
 * Nothing to show, on a screen or in a block (`EmptyStateView`): an icon, a headline and what to
 * do about it.
 */
export function EmptyState({
  icon,
  title,
  message,
}: {
  icon: IconName;
  title: string;
  message?: string;
}) {
  return (
    <div class="oa-empty">
      <Icon name={icon} class="oa-empty-icon" />
      <p class="oa-empty-title">{title}</p>
      {message ? <p class="oa-empty-message">{message}</p> : null}
    </div>
  );
}

/**
 * A time in venue time as `<time datetime>`. `end` marks a session's end, which
 * the frame's runtime reads to mark what is on now (`data-odeon-now` on the `[data-session-id]`
 * around it).
 */
export function Time({
  ctx,
  instant,
  end,
  class: className,
  children,
}: {
  ctx: AppContext;
  instant: string;
  end?: string | undefined;
  class?: string;
  /** The text shown; the time of day by default. */
  children?: Child;
}) {
  return (
    <time class={className} datetime={instant} data-odeon-time-end={end}>
      {children ?? ctx.format.time(instant)}
    </time>
  );
}

/** A calendar day as a short weekday and the day of the month (`shortDayLabel`): "Fri 9". */
export function shortDays(ctx: AppContext): (day: string) => string {
  let format: Intl.DateTimeFormat | undefined;
  try {
    format = new Intl.DateTimeFormat(ctx.locale, {
      weekday: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  } catch {
    // A locale `Intl` does not know: the date as it is.
  }
  return (day) => {
    if (!format) return day;
    const parts = format.formatToParts(new Date(`${day}T12:00:00Z`));
    const at = (type: string) => parts.findIndex((p) => p.type === type);
    const [w, d] = [at("weekday"), at("day")];
    if (w < 0 || d < 0) return format.format(new Date(`${day}T12:00:00Z`));
    // The weekday leads, as the app writes it; what follows the number stays ("9." in German).
    const between =
      w < d
        ? parts
            .slice(w + 1, d)
            .map((p) => p.value)
            .join("")
        : " ";
    const after = parts[d + 1]?.type === "literal" && d > w ? parts[d + 1]!.value : "";
    return `${parts[w]!.value}${between === ", " ? " " : between}${parts[d]!.value}${after}`;
  };
}
