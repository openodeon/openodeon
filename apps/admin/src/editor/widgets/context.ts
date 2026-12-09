/**
 * What the page editor tells the widgets inside a block's form: the content locale and the default
 * one, what the role may change, the pages or the screens of the draft for links, and the site's
 * detail pages.
 *
 * The widgets are registered for every generated form (`forms/widgets/index.ts`), so outside the
 * page editor there is no provider and they fall back to the event's locales and to `disabled`.
 *
 * This module stays free of the draft and the engine: the content screens load it too.
 */
import type { DataQuery, Surface } from "@openodeon/schema";
import { createContext, useContext } from "react";
import { useOptionalEventCtx } from "../../content/context.tsx";
import type { FieldDesc } from "../../forms/describe.ts";
import { EditLocale } from "../../forms/widget.ts";

/**
 * `edit`: everything. `translate`: translatable values outside the default locale, nothing else
 * (no add, remove or reorder). `read`: nothing.
 */
export type EditAccess = "edit" | "translate" | "read";

export interface PageChoice {
  id: string;
  title: unknown;
  slug: unknown;
  status?: unknown;
  publishedAt?: unknown;
}

/** A screen of the app document, for a link. */
export interface ScreenChoice {
  id: string;
  title: unknown;
}

export interface EditorFieldContext {
  locales: readonly string[];
  defaultLocale: string;
  /** The locale translatable values are edited in. */
  locale: string;
  access: EditAccess;
  /**
   * What the form edits: a page of the website (the default) or the app. A link offers the kinds
   * its surface takes: pages on the website, screens in the app.
   */
  surface?: Surface;
  /** The pages a link can lead to, drafts included. */
  pages?: readonly PageChoice[];
  /** The screens of the app's draft a link can lead to. */
  screens?: readonly ScreenChoice[];
  /** The site's detail pages: an entity link of a type without one does not render. */
  detailPages?: Record<string, unknown>;
  /** How many items a query gives now in `locale`, from the preview's engine once it is ready. */
  count?: (query: DataQuery) => Promise<number>;
}

const Ctx = createContext<EditorFieldContext | null>(null);

export const EditorFieldProvider = Ctx.Provider;

/**
 * The editor's context, or what a generic form has: the event's locales, its default first, and
 * the locale the form is edited in (`EditLocale`), so a link's label or a card's heading inside a
 * field that is not translatable itself follows the form's language switcher.
 */
export function useEditorField(): EditorFieldContext & { inEditor: boolean } {
  const ctx = useContext(Ctx);
  const event = useOptionalEventCtx();
  const editLocale = useContext(EditLocale);
  if (ctx) return { ...ctx, inEditor: true };
  const locales = event?.locales ?? [];
  const defaultLocale = event?.defaultLocale ?? locales[0] ?? "en";
  const locale = editLocale && locales.includes(editLocale) ? editLocale : defaultLocale;
  return { locales, defaultLocale, locale, access: "edit", inEditor: false };
}

/** Whether a field holds a translatable value, itself or inside (a card's heading, a link's label). */
export function holdsTranslatable(field: FieldDesc): boolean {
  if (field.translatable) return true;
  if (field.kind === "link") return true;
  return [...(field.fields ?? []), ...(field.item?.fields ?? [])].some(holdsTranslatable);
}

/**
 * Whether one value may be changed: a translatable leaf by a translator outside the default
 * locale, anything by an editor. `disabled` is what the form above says.
 */
export function leafEditable(
  ctx: Pick<EditorFieldContext, "access" | "locale" | "defaultLocale">,
  translatable: boolean,
  disabled: boolean,
): boolean {
  if (ctx.access === "read") return false;
  if (ctx.access === "translate") return translatable && ctx.locale !== ctx.defaultLocale;
  return !disabled;
}

/** Whether the structure of a value may change: add, remove, reorder, a link's target. */
export function structureEditable(ctx: Pick<EditorFieldContext, "access">, disabled: boolean) {
  return ctx.access === "edit" && !disabled;
}

/**
 * Whether a widget sits inside another one's item (a card's link): it then marks its parts with a
 * rail instead of a box of its own, so nesting costs the panel one indent and not two paddings.
 */
const Nested = createContext(false);
export const NestedFieldProvider = Nested.Provider;
export const useNestedField = () => useContext(Nested);
