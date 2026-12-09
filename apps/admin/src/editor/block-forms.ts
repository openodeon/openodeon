/**
 * How a block's form is laid out in the inspector: the order of its fields,
 * the sections they fall in, and which of them a style or another value leaves out.
 *
 * The fields themselves come from the block's props schema (`blockFields`). A block without an
 * entry here shows them in schema order, in one section; a field an entry does not name goes at
 * the end of the first section, so a field added to a schema always shows.
 *
 * A field a style does not draw (a hero's video outside the video style, a schedule's grouping on
 * a timetable) is left out of the form, and so is a field only a venue uses (a schedule's season
 * filter) on another kind of event. Its value stays in the block: going back to the style shows it
 * again.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { isPreviewQuery, type BlockDefinition, type DataQuery } from "@openodeon/schema";
import type { FieldDesc } from "../forms/describe.ts";
import { blockFields } from "./catalog.ts";

export const BF = {
  display: msg("admin.site.editor.section.display", "Display"),
  visitors: msg("admin.site.editor.section.visitors", "Visitor filters"),
};

interface SectionLayout {
  /** Absent for the first section, which the block's name heads. */
  title?: MessageDescriptor;
  fields: readonly string[];
}

interface BlockFormLayout {
  sections: readonly SectionLayout[];
  /** The styles that draw a field; a field not named here shows in every style. */
  only?: Record<string, readonly string[]>;
  /** A field that shows only with some value of the others. */
  when?: Record<string, (props: Record<string, unknown>) => boolean>;
  /** Fields only a venue uses: seasons are a venue's. */
  venueOnly?: readonly string[];
  /**
   * What changes with a field, so the block stays one its schema takes: a countdown to a date of
   * the organizer's choice has that date, a countdown to the edition has none.
   */
  together?: (
    name: string,
    value: unknown,
    props: Record<string, unknown>,
    defaults: FormDefaults,
  ) => Record<string, unknown>;
}

/** What a field that appears starts with. */
export interface FormDefaults {
  /** An instant to count down to: the edition's first day, or the next hour without one. */
  instant: string;
}

/** By block name (the type without its major). */
const LAYOUTS: Record<string, BlockFormLayout> = {
  // What the style is made of comes right under it: the picture, then the words over it.
  hero: {
    sections: [
      { fields: ["imageId", "videoId", "shade", "eyebrow", "heading", "logoId", "text", "link"] },
    ],
    only: {
      imageId: ["image", "poster", "video"],
      videoId: ["video"],
      shade: ["image", "video"],
    },
  },
  // What the block cannot do without comes first: the address, the form.
  video: { sections: [{ fields: ["url", "heading"] }] },
  embed: { sections: [{ fields: ["url", "title", "height"] }] },
  form: { sections: [{ fields: ["formId", "heading", "intro"] }] },
  lineup: {
    sections: [
      { fields: ["heading", "query"] },
      { title: BF.display, fields: ["groupByTagKind", "showDays"] },
      { title: BF.visitors, fields: ["filterByTagKind", "filterLabel", "filterByDay", "search"] },
    ],
    // The name of a tag filter is asked once there is one.
    when: { filterLabel: (props: Record<string, unknown>) => Boolean(props.filterByTagKind) },
  },
  // A preview (a home's first few, `limit`) offers no filters: they belong to the whole list,
  // where "See all" leads.
  activities: {
    sections: [
      { fields: ["heading", "query", "link"] },
      {
        title: BF.visitors,
        fields: ["filterByTagKinds", "filterByType", "filterByPlace", "filterByDay", "search"],
      },
    ],
    when: Object.fromEntries(
      ["filterByTagKinds", "filterByType", "filterByPlace", "filterByDay", "search"].map((n) => [
        n,
        (props: Record<string, unknown>) => !isPreviewQuery(props.query as DataQuery | undefined),
      ]),
    ),
  },
  schedule: {
    sections: [
      { fields: ["heading", "query"] },
      { title: BF.display, fields: ["groupBy", "pageSize"] },
      { title: BF.visitors, fields: ["filterByTagKind", "filterLabel", "filterBySeason"] },
    ],
    // A timetable is laid out by day and by place already, an agenda and a calendar by date; only
    // the website's agenda is paged.
    only: { groupBy: ["list"], pageSize: ["agenda"] },
    venueOnly: ["filterBySeason"],
    when: { filterLabel: (props: Record<string, unknown>) => Boolean(props.filterByTagKind) },
  },
  places: {
    sections: [{ fields: ["heading", "query"] }, { title: BF.display, fields: ["groupByKind"] }],
  },
  news: {
    sections: [{ fields: ["heading", "query"] }, { title: BF.display, fields: ["paginate"] }],
  },
  faq: {
    sections: [{ fields: ["heading", "query"] }, { title: BF.display, fields: ["groupByTagKind"] }],
  },
  sponsors: {
    sections: [{ fields: ["heading", "query"] }, { title: BF.display, fields: ["tierKind"] }],
    only: { tierKind: ["tiers"] },
  },
  tickets: {
    sections: [{ fields: ["heading", "text", "shop", "items", "currency", "link"] }],
    only: {
      shop: ["shop"],
      items: ["cards"],
      currency: ["cards"],
      link: ["cards", "button"],
    },
    // The sale style lists the edition's passes and day tickets from the catalog: nothing to set.
  },
  countdown: {
    sections: [{ fields: ["heading", "text", "to", "at"] }],
    when: { at: (props) => props.to === "custom" },
    together: (name, value, props, defaults) =>
      name !== "to"
        ? {}
        : value === "custom"
          ? { at: props.at ?? defaults.instant }
          : { at: undefined },
  },
};

export interface FormSection {
  title?: MessageDescriptor;
  fields: FieldDesc[];
}

/**
 * The sections of a block's form in one of its styles, the empty ones left out. `venue`: whether
 * the event is a venue; when not known, a venue's fields show.
 */
export function blockForm(
  def: BlockDefinition,
  variant: string,
  props: Record<string, unknown>,
  venue?: boolean,
): FormSection[] {
  const fields = blockFields(def);
  const layout = LAYOUTS[def.name];
  if (!layout) return fields.length ? [{ fields }] : [];
  const byName = new Map(fields.map((f) => [f.name, f]));
  const named = new Set(layout.sections.flatMap((s) => s.fields));
  const shown = (f: FieldDesc) =>
    (layout.only?.[f.name]?.includes(variant) ?? true) &&
    (layout.when?.[f.name]?.(props) ?? true) &&
    !(venue === false && layout.venueOnly?.includes(f.name));
  return layout.sections
    .map((s, i) => ({
      ...(s.title ? { title: s.title } : {}),
      fields: [
        ...s.fields.map((n) => byName.get(n)).filter((f): f is FieldDesc => f !== undefined),
        ...(i === 0 ? fields.filter((f) => !named.has(f.name)) : []),
      ].filter(shown),
    }))
    .filter((s) => s.fields.length > 0);
}

/** What else changes when `name` takes `value`; a removed prop is `undefined`. */
export function changedTogether(
  def: BlockDefinition,
  name: string,
  value: unknown,
  props: Record<string, unknown>,
  defaults: FormDefaults,
): Record<string, unknown> {
  return LAYOUTS[def.name]?.together?.(name, value, props, defaults) ?? {};
}

/** The names a layout uses that its block does not have: fields, and styles. For the tests. */
export function layoutProblems(def: BlockDefinition): string[] {
  const layout = LAYOUTS[def.name];
  if (!layout) return [];
  const fields = new Set(blockFields(def).map((f) => f.name));
  const names = [
    ...layout.sections.flatMap((s) => s.fields),
    ...Object.keys(layout.only ?? {}),
    ...Object.keys(layout.when ?? {}),
    ...(layout.venueOnly ?? []),
  ];
  return [
    ...names.filter((n) => !fields.has(n)).map((n) => `${def.type}: no field ${n}`),
    ...Object.entries(layout.only ?? {}).flatMap(([n, styles]) =>
      styles
        .filter((v) => !def.variants.includes(v))
        .map((v) => `${def.type}: ${n}, no style ${v}`),
    ),
  ];
}

/** The block names with a layout. For the tests: each names a block of the registry. */
export const LAID_OUT = Object.keys(LAYOUTS);
