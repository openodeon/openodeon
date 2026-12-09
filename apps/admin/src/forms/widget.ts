import { msg } from "@openodeon/i18n";
import { createContext, type ComponentType } from "react";
import { useT } from "../i18n/i18n.tsx";
import type { FieldDesc, Label } from "./describe.ts";

/** What every widget receives. For a translatable field, `value` is the value of `locale` only. */
export interface WidgetProps {
  field: FieldDesc;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled: boolean;
  /** The locale being edited, for translatable fields. */
  locale: string | null;
  /**
   * For a translatable field edited in another locale than the default one: the default locale's
   * value, which shows where this locale has none of its own (a promo's image and link). Widgets
   * of such fields show it as what applies; the others leave it.
   */
  fallback?: { locale: string; value: unknown } | undefined;
}

export type Widget = ComponentType<WidgetProps>;

/** The entity the form edits (`Session`), for widgets whose choices depend on it; null outside one. */
export const FormEntity = createContext<string | null>(null);

/**
 * The locale the form is edited in, for widgets of a field that is not translatable itself but
 * holds translatable values inside (a form's fields and their labels); null outside a form.
 */
export const EditLocale = createContext<string | null>(null);

/** A label's text: a catalog message, or the organizer's own text (custom collections). */
export function useLabel() {
  const t = useT();
  return (l: Label | undefined): string => (l ? ("text" in l ? l.text : t(l)) : "");
}

/**
 * How much room a field's control needs, from what it holds. A choice among a few names (a select,
 * a picker of one item), a number, a date, a time and a slug take half the form's width; a media
 * item takes half a row; anything else (text, lists) takes the form's width. Consecutive choices
 * and short values share a row in the generated form, and so do consecutive media.
 */
export type FieldSize = "choice" | "short" | "media" | "code" | "full";

export function fieldSize(f: FieldDesc): FieldSize {
  if (f.widget) return "full";
  switch (f.kind) {
    case "enum":
    case "timezone":
    case "locale":
      return "choice";
    case "relation":
      return f.multiple ? "full" : "choice";
    case "number":
    case "date":
    case "time":
      return "short";
    case "media":
      return "media";
    case "slug":
      return "code";
    default:
      return "full";
  }
}

/**
 * Half the form's width, less half the gap between two columns: where a column of a shared row
 * ends, so a field alone on its row ends on the same line.
 */
export const HALF = "sm:max-w-[calc(50%-0.5rem)]";

/**
 * The width of a field's row for its size. A field that shares its row (`inRow`) fills its column
 * of the row's grid; alone, a short one takes half the form, the width of such a column, so the
 * edges of the controls fall on the same few lines down the form.
 */
export function fieldSizeClass(size: FieldSize, inRow = false): string | undefined {
  if (inRow) return "min-w-0";
  if (size === "choice" || size === "short" || size === "code") return HALF;
  return undefined;
}

export const W = {
  none: msg("admin.form.none", "None"),
  clear: msg("admin.form.clear", "Clear"),
  add: msg("admin.form.add", "Add"),
  remove: msg("admin.form.remove", "Remove"),
  moveUp: msg("admin.form.move_up", "Move up"),
  moveDown: msg("admin.form.move_down", "Move down"),
  search: msg("admin.form.search", "Search…"),
  choose: msg("admin.form.choose", "Choose…"),
  write: msg("admin.form.markdown.write", "Write"),
  preview: msg("admin.form.markdown.preview", "Preview"),
  previewEmpty: msg("admin.form.markdown.preview_empty", "Nothing to preview."),
  markdownHelp: msg(
    "admin.form.markdown.help",
    "Markdown: **bold**, *italic*, [link](https://…), lists with -.",
  ),
  timeZoneNote: msg("admin.form.datetime.zone", "Time in {zone}"),
  addLink: msg("admin.form.links.add", "Add a link"),
  addDetail: msg("admin.form.details.add", "Add a detail"),
  addCredit: msg("admin.form.credits.add", "Add a credit"),
  creditRole: msg("admin.form.credits.role", "Role"),
  creditNames: msg("admin.form.credits.names", "Names, separated by commas"),
  addItem: msg("admin.form.list.add", "Add an item"),
  noItems: msg("admin.form.list.empty", "Nothing yet."),
  linkKind: msg("admin.form.links.kind", "Kind"),
  linkUrl: msg("admin.form.links.url", "Address"),
  linkLabel: msg("admin.form.links.label", "Label (optional)"),
  detailLabel: msg("admin.form.details.label", "Label"),
  detailValue: msg("admin.form.details.value", "Value"),
  itemN: msg("admin.form.list.item", "Item {n}"),
  addLanguage: msg("admin.form.language.add", "Add a language"),
  languageN: msg("admin.form.language.item", "Language {n}"),
  chooseLanguage: msg("admin.form.language.choose", "Choose a language…"),
  searchLanguage: msg("admin.form.language.search", "Search by name or code…"),
  chooseMedia: msg("admin.form.media.choose", "Choose from the library"),
  changeMedia: msg("admin.form.media.change", "Change"),
  mediaTitle: msg("admin.form.media.title", "Media library"),
  mediaEmpty: msg("admin.form.media.empty_library", "The library is empty. Upload a file above."),
  mediaMissing: msg("admin.form.media.missing", "This media item does not exist any more."),
  ownMedia: msg("admin.form.media.own", "Choose one for this language"),
  useFallback: msg("admin.form.media.use_fallback", "Use the {language} one"),
  mediaFallback: msg(
    "admin.form.media.fallback",
    "No image of its own in this language: the {language} one shows.",
  ),
  noTags: msg("admin.form.tags.empty", "No tags yet. Create them under Tags."),
  otherTagGroups: msg(
    "admin.form.tags.other_groups",
    "{count, plural, one {# other group} other {# other groups}}",
  ),
  addRelation: msg("admin.form.relation.add", "Add…"),
  json: msg("admin.form.json.help", "JSON"),
  colorValue: msg("admin.form.color.value", "Hex value"),
  missingItem: msg("admin.form.relation.missing", "Missing item ({id})"),
  otherEditions: msg("admin.form.relation.other_editions", "Not in this edition yet"),
};
