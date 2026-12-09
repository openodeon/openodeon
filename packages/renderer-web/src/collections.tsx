/**
 * What the `collection@1` block and a custom item's page share: the collections'
 * schemas from the `collections` feed, the items of one collection, the address of an item's page
 * and how an item's values read, formatted for the page's locale.
 *
 * - A number has the locale's digits, a boolean is yes or no, a date is long, an instant is shown
 *   in the edition's time zone, a web address is named by its host. Credits read "Role: A, B",
 *   one role after another.
 * - A reference names what it points at when the page holds that feed: a participant's or place's
 *   name, an activity's or a session's title, another collection's item by its presented title.
 *   It links to that item's own page when it has one, and a session where its schedule row leads. A reference the page cannot name, and a reference to a media
 *   item, show nothing here: the item's page draws a media item as a picture.
 */
import {
  customFeedKey,
  msg,
  presentCollectionItem,
  type CollectionField,
  type CollectionScalarValue,
  type CustomCollectionItem,
  type CustomItem,
} from "@openodeon/schema";
import type { Child } from "hono/jsx";
import { collectionItemPath, detailHref } from "./links.ts";
import { listText, sessionHref } from "./sessions.tsx";
import type { RenderContext, SiteData } from "./types.ts";
import { href } from "./url.ts";

export const collectionMessages = {
  yes: msg("site.block.collection.yes", "Yes"),
  no: msg("site.block.collection.no", "No"),
  // One role of a credits field and who holds it: "Director: Lena Aubry".
  credit: msg("site.block.collection.credit", "{role}: {names}"),
};

/** Each custom collection's JSON Schema by key, from the `collections` feed. */
export function collectionSchemas(data: SiteData): Map<string, unknown> {
  const definitions = (data.list?.("collections") ?? []) as CustomCollectionItem[];
  return new Map(definitions.map((c) => [c.key, c.jsonSchema as unknown]));
}

/** The public items of a custom collection, in the feed's order. */
export function collectionItems(data: SiteData, key: string): CustomItem[] {
  return data.query({ source: "custom", collection: key }) as CustomItem[];
}

/** The address of a custom item's page for this request, or null when its collection has none. */
export function collectionItemHref(
  ctx: RenderContext,
  key: string,
  item: { id: string },
  title: string,
): string | null {
  const path = collectionItemPath(ctx, key, item, title);
  return path === null ? null : href(ctx, path);
}

/** The host of a web address, without `www.`: what a link out is named by. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** `Intl` formatters of the page. */
export function formatters(ctx: RenderContext) {
  const make = <T,>(f: (locale: string) => T): T => {
    try {
      return f(ctx.locale);
    } catch {
      return f("en");
    }
  };
  return {
    // Grouped from five digits: a year reads 2026, a capacity 12,000.
    number: make(
      (l) => new Intl.NumberFormat(l, { maximumFractionDigits: 6, useGrouping: "min2" }),
    ),
    date: make((l) => new Intl.DateTimeFormat(l, { dateStyle: "long", timeZone: "UTC" })),
    dateTime: make(
      (l) =>
        new Intl.DateTimeFormat(l, {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: ctx.timeZone,
        }),
    ),
    list: make((l) => new Intl.ListFormat(l, { type: "unit", style: "short" })),
  };
}

export type Format = ReturnType<typeof formatters>;

/** What a reference points at: its name, and its page's address when it has one. */
export interface RefTarget {
  name: string;
  href: string | null;
}

/**
 * Finds what references point at, from the feeds the page holds (see the module's comment).
 * `schemas` presents the items of other collections.
 */
export function refResolver(ctx: RenderContext, schemas: Map<string, unknown>) {
  const custom = new Map<string, Map<string, string>>();
  return (target: string, id: string): RefTarget | undefined => {
    switch (target) {
      case "participant": {
        const p = ctx.data.get("participants", id);
        return p?.name ? { name: p.name, href: detailHref(ctx, "participants", p) } : undefined;
      }
      case "place": {
        const p = ctx.data.get("places", id);
        return p?.name ? { name: p.name, href: detailHref(ctx, "places", p) } : undefined;
      }
      case "session": {
        const s = ctx.data.get("sessions", id);
        return s?.title ? { name: s.title, href: sessionHref(ctx, s) } : undefined;
      }
      case "activity": {
        const a = ctx.data.get("activities", id);
        return a?.title ? { name: a.title, href: detailHref(ctx, "activities", a) } : undefined;
      }
      default: {
        const key = customFeedKey(target);
        if (key === null || !schemas.has(key)) return undefined;
        let titles = custom.get(key);
        if (!titles) {
          titles = new Map(
            collectionItems(ctx.data, key).map((i) => [
              i.id,
              presentCollectionItem(schemas.get(key), i).title,
            ]),
          );
          custom.set(key, titles);
        }
        const name = titles.get(id);
        return name ? { name, href: collectionItemHref(ctx, key, { id }, name) } : undefined;
      }
    }
  };
}

export type RefResolver = ReturnType<typeof refResolver>;

/** One value as text, or undefined when it shows nothing (a reference the page cannot name). */
function scalarText(
  ctx: RenderContext,
  f: Format,
  ref: RefResolver,
  v: CollectionScalarValue,
): string | undefined {
  switch (v.kind) {
    case "text":
    case "enum":
      return v.value;
    case "integer":
    case "number":
      return f.number.format(v.value);
    case "boolean":
      return ctx.t(v.value ? collectionMessages.yes : collectionMessages.no);
    case "date": {
      const d = new Date(`${v.value}T00:00:00Z`);
      return Number.isNaN(d.getTime()) ? v.value : f.date.format(d);
    }
    case "dateTime": {
      const d = new Date(v.value);
      return Number.isNaN(d.getTime()) ? v.value : f.dateTime.format(d);
    }
    case "url":
      return hostOf(v.value);
    case "ref":
      return ref(v.target, v.id)?.name;
  }
}

/** One value as shown: a link for a web address or a reference with a page. */
function scalarValue(
  ctx: RenderContext,
  f: Format,
  ref: RefResolver,
  v: CollectionScalarValue,
): Child | undefined {
  if (v.kind === "url") {
    return (
      <a href={v.value} rel="noopener">
        {hostOf(v.value)}
      </a>
    );
  }
  if (v.kind === "ref") {
    const to = ref(v.target, v.id);
    if (!to) return undefined;
    return to.href ? <a href={to.href}>{to.name}</a> : to.name;
  }
  if (v.kind === "dateTime" && !Number.isNaN(Date.parse(v.value))) {
    return <time datetime={v.value}>{scalarText(ctx, f, ref, v)}</time>;
  }
  return scalarText(ctx, f, ref, v);
}

/** A field's value as shown, or null when nothing of it can be shown. */
export function fieldValue(
  ctx: RenderContext,
  f: Format,
  ref: RefResolver,
  field: CollectionField,
): Child | null {
  const v = field.value;
  if (v.kind === "credits") {
    return v.credits
      .map((c) => ctx.t(collectionMessages.credit, { role: c.role, names: listText(ctx, c.names) }))
      .join(" · ");
  }
  if (v.kind !== "list") return scalarValue(ctx, f, ref, v) ?? null;
  const shown = v.items.flatMap((i) => {
    const text = scalarText(ctx, f, ref, i);
    return text === undefined ? [] : [{ text, node: scalarValue(ctx, f, ref, i) }];
  });
  if (!shown.length) return null;
  // The locale's list, its elements replaced by the links they may be.
  let n = 0;
  return (
    <>
      {f.list
        .formatToParts(shown.map((s) => s.text))
        .map((part) => (part.type === "element" ? shown[n++]!.node : part.value))}
    </>
  );
}

/** Plain text as paragraphs: blank lines part them, a single line break stays one. */
export function Paragraphs({ text, class: className }: { text: string; class: string }) {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    <div class={className}>
      {paragraphs.map((p) => (
        <p>
          {p.split("\n").map((line, i) => (
            <>
              {i > 0 ? <br /> : null}
              {line}
            </>
          ))}
        </p>
      ))}
    </div>
  );
}
