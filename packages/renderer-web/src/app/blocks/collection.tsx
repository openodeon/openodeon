/**
 * `collection@1` in the app: the items of one custom collection, each a card of what
 * `presentCollectionItem` gives with the collection's schema from the `collections` feed, as the
 * iPhone app draws it (`CollectionBlockView`).
 *
 * - `grid`: cards two to a row, a 4:3 picture on top of the texts.
 * - `list`: full-width cards one under the other, an 84-point picture beside the texts.
 *
 * A card shows the picture (the item's `image`, else the app's placeholder art), the title, the
 * subtitle, up to three lines of the text as one run, the labels of its true booleans as badges,
 * the first labelled values of its other fields (two in a grid, three in a list) and the host of
 * its link with an arrow out. A value is formatted as the app formats it: numbers in the locale,
 * a date long, an instant abbreviated in the edition's time zone, a web address as host and path, a
 * list joined as the locale lists things, and a reference as the name of what it points at when
 * that feed is held (left out otherwise, and for a media item). A false boolean says nothing.
 *
 * A query that resolves to nothing, or a collection the `collections` feed does not hold, renders
 * nothing, the heading included.
 */
import {
  collectionBlock,
  customFeedKey,
  presentCollectionItem,
  type CollectionFieldValue,
  type CollectionItemPresentation,
  type CollectionScalarValue,
  type CustomCollectionItem,
  type CustomItem,
} from "@openodeon/schema";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { TEXT_STYLES, type TextStyle, type TextWeight } from "../tokens.ts";
import { Badge, Card, Heading, Icon, MediaFill, sp, text } from "../ui.tsx";

/** Fields a card lists, by layout: the rest belong to the item's own screen. */
const FIELDS = { tile: 2, row: 3 } as const;

/** The host of an http(s) address without `www.`, or null: the app opens only those. */
function linkHost(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** Plain text paragraphs as one run of text. */
const excerpt = (plain: string) =>
  plain
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ");

/** `Intl` formatters of the screen, made once per block. */
function formatters(ctx: AppContext) {
  const make = <T,>(f: (locale: string) => T): T => {
    try {
      return f(ctx.locale);
    } catch {
      return f("en");
    }
  };
  return {
    number: make((l) => new Intl.NumberFormat(l)),
    date: make((l) => new Intl.DateTimeFormat(l, { dateStyle: "long", timeZone: "UTC" })),
    dateTime: make(
      (l) =>
        new Intl.DateTimeFormat(l, {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: ctx.timeZone,
        }),
    ),
    list: make((l) => new Intl.ListFormat(l, { type: "conjunction", style: "narrow" })),
  };
}

/** Names what a reference points at from the feeds the screen holds; undefined otherwise. */
function refNamer(ctx: AppContext, schemas: Map<string, unknown>) {
  const custom = new Map<string, Map<string, string>>();
  return (target: string, id: string): string | undefined => {
    switch (target) {
      case "participant":
        return ctx.data.get("participants", id)?.name || undefined;
      case "place":
        return ctx.data.get("places", id)?.name || undefined;
      case "session":
        return ctx.data.get("sessions", id)?.title || undefined;
      case "activity":
        return ctx.data.get("activities", id)?.title || undefined;
      default: {
        const key = customFeedKey(target);
        if (key === null || !schemas.has(key)) return undefined;
        let titles = custom.get(key);
        if (!titles) {
          const items = ctx.data.query({ source: "custom", collection: key }) as CustomItem[];
          titles = new Map(
            items.map((i) => [i.id, presentCollectionItem(schemas.get(key), i).title]),
          );
          custom.set(key, titles);
        }
        return titles.get(id) || undefined;
      }
    }
  };
}

type Format = ReturnType<typeof formatters>;
type Namer = ReturnType<typeof refNamer>;

const scalars = (v: CollectionFieldValue): CollectionScalarValue[] =>
  v.kind === "list" ? v.items : v.kind === "credits" ? [] : [v];

function scalarText(f: Format, name: Namer, v: CollectionScalarValue): string | undefined {
  switch (v.kind) {
    case "text":
    case "enum":
      return v.value;
    case "integer":
    case "number":
      return f.number.format(v.value);
    case "boolean":
      return undefined;
    case "date": {
      const d = new Date(`${v.value}T12:00:00Z`);
      return Number.isNaN(d.getTime()) ? v.value : f.date.format(d);
    }
    case "dateTime": {
      const d = new Date(v.value);
      return Number.isNaN(d.getTime()) ? v.value : f.dateTime.format(d);
    }
    case "url":
      try {
        const u = new URL(v.value);
        if (!u.hostname) return v.value;
        return u.hostname.replace(/^www\./, "") + (u.pathname === "/" ? "" : u.pathname);
      } catch {
        return v.value;
      }
    case "ref":
      return name(v.target, v.id);
  }
}

interface Line {
  name: string;
  label: string;
  value: string;
}

/** The labels of the boolean fields that are true. */
const flags = (item: CollectionItemPresentation) =>
  item.fields.flatMap((f) => (f.value.kind === "boolean" && f.value.value ? [f.label] : []));

/** The first `limit` fields that hold no boolean and have something to show. */
function lines(item: CollectionItemPresentation, limit: number, f: Format, name: Namer): Line[] {
  const out: Line[] = [];
  for (const field of item.fields) {
    if (out.length === limit) break;
    if (field.value.kind === "credits") {
      // Each role and who holds it, one after another: "Director: Lena Aubry · Cast: A, B".
      const value = field.value.credits
        .map((c) => `${c.role}: ${f.list.format(c.names)}`)
        .join(" · ");
      out.push({ name: field.name, label: field.label, value });
      continue;
    }
    const values = scalars(field.value);
    if (values.some((v) => v.kind === "boolean")) continue;
    const parts = values.flatMap((v) => scalarText(f, name, v) ?? []);
    if (parts.length === 0) continue;
    out.push({
      name: field.name,
      label: field.label,
      value: parts.length === 1 ? parts[0]! : f.list.format(parts),
    });
  }
  return out;
}

function Texts({
  item,
  fields,
  host,
}: {
  item: CollectionItemPresentation;
  fields: Line[];
  host: string | null;
}) {
  const badges = flags(item);
  return (
    <span class="oa-collection-texts">
      {item.title ? <span class="oa-collection-title">{item.title}</span> : null}
      {item.subtitle ? <span class="oa-collection-subtitle">{item.subtitle}</span> : null}
      {item.text ? <span class="oa-collection-text">{excerpt(item.text)}</span> : null}
      {badges.length ? (
        <span class="oa-collection-badges">
          {badges.map((b) => (
            <Badge text={b} />
          ))}
        </span>
      ) : null}
      {fields.map((l, i) => (
        <span
          class={`oa-collection-field${i === 0 ? " oa-collection-field-first" : ""}`}
          data-field={l.name}
        >
          {/* The name, then the value, as one line that wraps. */}
          <span class="oa-collection-label">{l.label}</span>
          <span class="oa-collection-value">{l.value}</span>
        </span>
      ))}
      {host ? (
        <span class="oa-collection-link">
          <span>{host}</span>
          <Icon name="arrowUpForward" />
        </span>
      ) : null}
    </span>
  );
}

/**
 * A text style in a box as tall as the app's: SwiftUI gives a line of text the font's own height
 * (1.1934 of its size) and keeps the style's leading between lines only, so the box is trimmed by
 * the difference, half above and half below.
 */
function trim(style: TextStyle): number {
  const [size, line] = TEXT_STYLES[style];
  return Math.round(((size * 1.1934 - line) / 2) * 100) / 100;
}
function tight(style: TextStyle, weight?: TextWeight): string {
  return `${text(style, weight)};margin-block:${trim(style)}px`;
}

const css = `
.oa-collection>.oa-heading{line-height:${TEXT_STYLES.title2[1]}px;margin-block:${trim("title2")}px}
.oa-collection .oa-badge{line-height:${TEXT_STYLES.caption[1] + 2 * trim("caption")}px}
.oa-collection{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-collection-items{display:grid;gap:12px;align-items:start;padding-inline:var(--inset)}
.oa-collection-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.oa-collection-list{gap:10px}
.oa-collection-tile{display:flex;flex-direction:column;overflow:hidden}
.oa-collection-picture{aspect-ratio:4/3}
.oa-collection-tile .oa-collection-texts{padding:12px}
.oa-collection-row{display:flex;align-items:flex-start;gap:12px;padding:12px}
.oa-collection-thumb{inline-size:84px;block-size:84px;flex:none;border-radius:var(--radius-small)}
.oa-collection-texts{display:flex;flex-direction:column;gap:4px;flex:1;min-inline-size:0}
.oa-collection :is(.oa-collection-title,.oa-collection-subtitle,.oa-collection-text,.oa-collection-label,.oa-collection-value){unicode-bidi:plaintext;text-align:match-parent}
.oa-collection-title{${tight("headline")};color:var(--text)}
.oa-collection-subtitle{${tight("subheadline")};color:var(--muted)}
.oa-collection-text{${tight("subheadline")};color:color-mix(in srgb,var(--text) 85%,transparent);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.oa-collection-badges{display:flex;flex-wrap:wrap;gap:6px;padding-block-start:2px}
.oa-collection-field{${tight("footnote")};color:var(--text);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.oa-collection-field-first{padding-block-start:2px}
.oa-collection-label{font-weight:600;color:var(--muted);margin-inline-end:.5em}
.oa-collection-link{display:flex;align-items:center;gap:4px;padding-block-start:2px;${tight("subheadline", "semibold")};color:var(--primary-text)}
.oa-collection-link>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.oa-collection-link>svg{flex:none}
`;

export default defineAppBlock({
  definition: collectionBlock,
  css,
  reads: ["collections"],
  render: ({ ctx, props, variant }) => {
    const query = props.query;
    if (query?.source !== "custom" || !query.collection) return null;
    const definitions = (ctx.data.list?.("collections") ?? []) as CustomCollectionItem[];
    const schemas = new Map(definitions.map((c) => [c.key, c.jsonSchema as unknown]));
    if (!schemas.has(query.collection)) return null;
    const schema = schemas.get(query.collection);
    const format = formatters(ctx);
    const name = refNamer(ctx, schemas);
    const row = variant === "list";
    const cards = (ctx.data.query(query) as CustomItem[]).map((raw) => {
      const item = presentCollectionItem(schema, raw);
      return {
        id: raw.id,
        item,
        fields: lines(item, row ? FIELDS.row : FIELDS.tile, format, name),
        host: linkHost(item.link),
      };
    });
    if (cards.length === 0) return null;
    return (
      <section class="oa-collection">
        <Heading text={props.heading} />
        <ul class={`oa-collection-items ${row ? "oa-collection-list" : "oa-collection-grid"}`}>
          {cards.map(({ id, item, fields, host }) => (
            <li>
              {row ? (
                <Card class="oa-collection-row" data-item-id={id}>
                  <MediaFill
                    ctx={ctx}
                    id={item.imageId}
                    seed={id}
                    class="oa-collection-thumb"
                    ratio={1}
                    sizes="84px"
                  />
                  <Texts item={item} fields={fields} host={host} />
                </Card>
              ) : (
                <Card class="oa-collection-tile" data-item-id={id}>
                  <MediaFill
                    ctx={ctx}
                    id={item.imageId}
                    seed={id}
                    class="oa-collection-picture"
                    ratio={4 / 3}
                    sizes="50vw"
                  />
                  <Texts item={item} fields={fields} host={host} />
                </Card>
              )}
            </li>
          ))}
        </ul>
      </section>
    );
  },
});
