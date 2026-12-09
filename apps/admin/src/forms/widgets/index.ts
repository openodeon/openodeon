import type { FieldKind } from "@openodeon/schema";
import type { FieldDesc } from "../describe.ts";
import type { Widget } from "../widget.ts";
import {
  BooleanWidget,
  ChoicesWidget,
  ColorWidget,
  DateTimeWidget,
  DateWidget,
  EnumWidget,
  IdWidget,
  JsonWidget,
  LocaleWidget,
  MarkdownWidget,
  NumberWidget,
  ParagraphWidget,
  SlugWidget,
  TextWidget,
  TimeWidget,
  TimezoneWidget,
} from "./basic.tsx";
import {
  CreditsWidget,
  DetailsWidget,
  LinksWidget,
  ListWidget,
  ObjectWidget,
  setWidgetRegistry,
} from "./lists.tsx";
import { MediaWidget, RelationWidget, TagsWidget } from "./relations.tsx";
// The block editor's widgets: the link, list of objects, query and blocks widgets in
// editor/widgets.
import { BlocksWidget } from "../../editor/widgets/blocks.tsx";
import { LinkWidget } from "../../editor/widgets/link.tsx";
import { ObjectListWidget } from "../../editor/widgets/object-list.tsx";
import { QueryWidget } from "../../editor/widgets/query.tsx";
import { PromoChoiceWidget } from "../../audience/promos/block-choice.tsx";

/**
 * One widget per field kind (packages/schema `FIELD_KINDS`), plus the widgets a field names by its
 * `widget`; the type makes a kind without a widget a compile error. A second pass adds kinds or
 * replaces a widget here (the media picker gains upload); forms pick them up without other changes.
 */
export const WIDGETS: Readonly<
  Record<FieldKind | "paragraph" | "objectList" | "choices" | "credits", Widget>
> = {
  text: TextWidget,
  markdown: MarkdownWidget,
  slug: SlugWidget,
  date: DateWidget,
  datetime: DateTimeWidget,
  time: TimeWidget,
  timezone: TimezoneWidget,
  locale: LocaleWidget,
  number: NumberWidget,
  boolean: BooleanWidget,
  color: ColorWidget,
  enum: EnumWidget,
  relation: RelationWidget,
  tags: TagsWidget,
  media: MediaWidget,
  links: LinksWidget,
  details: DetailsWidget,
  list: ListWidget,
  object: ObjectWidget,
  json: JsonWidget,
  id: IdWidget,
  query: QueryWidget,
  link: LinkWidget,
  blocks: BlocksWidget,
  // A form's fields are edited in the form builder (audience/forms); a form shows their JSON.
  formFields: JsonWidget,
  // A map feature's shape is drawn in the map editor; a form shows its JSON.
  geometry: JsonWidget,
  // Not field kinds: chosen by a field's `widget`, or by its shape.
  paragraph: ParagraphWidget,
  /** A choice of several values (an array of an enum's strings). */
  choices: ChoicesWidget,
  /** Credits: roles, each with names (`x-odeon-credits`). */
  credits: CreditsWidget,
  /** A `list` whose items are objects (`itemKind: "object"`): rows with stable ids. */
  objectList: ObjectListWidget,
};

const byName: Readonly<Record<string, Widget | undefined>> = WIDGETS;

export function widgetFor(f: FieldDesc): Widget {
  const named = f.widget ? byName[f.widget] : undefined;
  if (named) return named;
  if (f.kind === "list" && f.item?.kind === "object") return WIDGETS.objectList;
  // A Banner block's banners: those it can draw (audience/promos/block-choice.tsx).
  if (f.kind === "relation" && f.ref === "promo" && f.multiple) return PromoChoiceWidget;
  return WIDGETS[f.kind];
}

setWidgetRegistry(widgetFor);
