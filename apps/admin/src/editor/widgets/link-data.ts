/**
 * What the link widget and the link picker read: their texts, the labels of the kinds of link from
 * the schema, the pages of the event, and the items of a kind found by name.
 */
import { msg } from "@openodeon/i18n";
import { linkTargetSchema, type LinkTargetEntity, type LinkTargetKind } from "@openodeon/schema";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { useOrg } from "../../auth/session.tsx";
import { linkArticlesQuery, linkPagesQuery } from "../queries.ts";
import {
  itemLabel,
  pickText,
  useLookup,
  useLookupSearch,
  useOptionalEventCtx,
  type LookupTarget,
} from "../../content/context.tsx";
import { describeZodField } from "../../forms/describe.ts";
import { useLabel } from "../../forms/widget.ts";
import { useEditorField, type PageChoice } from "./context.ts";

export const LK = {
  page: msg("admin.site.editor.link.page", "Page"),
  screen: msg("admin.site.editor.link.screen", "Screen"),
  item: msg("admin.site.editor.link.item", "Item"),
  chooseItem: msg("admin.site.editor.link.choose_item", "Search…"),
  url: msg("admin.site.editor.link.url", "Web address"),
  email: msg("admin.site.editor.link.email", "Email address"),
  phone: msg("admin.site.editor.link.phone", "Phone number"),
  form: msg("admin.site.editor.link.form", "Form"),
  formDraft: msg("admin.site.editor.link.form_draft", "Not published"),
  warnDraft: msg(
    "admin.site.editor.link.warn_draft",
    "This page is not part of the next publish yet: the link will not show until it is.",
  ),
  warnGone: msg(
    "admin.site.editor.link.warn_gone",
    "This page does not exist any more: the link will not show.",
  ),
  warnScreenGone: msg(
    "admin.site.editor.link.warn_screen_gone",
    "This screen does not exist any more: the link will not show.",
  ),
  warnDetail: msg(
    "admin.site.editor.link.warn_detail",
    "The site has no detail pages for this kind of item: the link will not show. Choose them in the site settings.",
  ),
  warnItemGone: msg(
    "admin.site.editor.link.warn_item_gone",
    "This item does not exist any more: the link will not show.",
  ),
  warnFormDraft: msg(
    "admin.site.editor.link.warn_form_draft",
    "This form is not published: the link will not show until it is.",
  ),
  warnFormGone: msg(
    "admin.site.editor.link.warn_form_gone",
    "This form does not exist any more: the link will not show.",
  ),
  sameAs: msg("admin.site.editor.link.same_as", "As in {language}"),
  fallback: msg(
    "admin.site.editor.link.fallback",
    "No link of its own in this language: it opens what the {language} one opens.",
  ),
  // The row in the form.
  choose: msg("admin.site.editor.link.choose", "Choose a link…"),
  change: msg("admin.site.editor.link.change", "Change"),
  remove: msg("admin.site.editor.link.remove", "Remove the link"),
  // The picker.
  pickerTitle: msg("admin.site.editor.link.picker.title", "Choose a link"),
  pickerKinds: msg("admin.site.editor.link.picker.kinds", "Kind of link"),
  current: msg("admin.site.editor.link.picker.current", "Current link"),
  noPages: msg("admin.site.editor.link.picker.no_pages", "The website has no pages yet."),
  noScreens: msg("admin.site.editor.link.picker.no_screens", "The app has no screens yet."),
  noForms: msg(
    "admin.site.editor.link.no_forms",
    "The event has no forms yet. Create one in the Forms section.",
  ),
  noItems: msg("admin.site.editor.link.picker.no_items", "Nothing to link to here yet."),
  noMatch: msg("admin.site.editor.link.picker.no_match", "Nothing matches “{query}”."),
  urlHelp: msg(
    "admin.site.editor.link.picker.url_help",
    "The address of any page on the web, such as a ticket shop.",
  ),
  emailHelp: msg(
    "admin.site.editor.link.picker.email_help",
    "The link starts a new message to this address.",
  ),
  phoneHelp: msg(
    "admin.site.editor.link.picker.phone_help",
    "On a phone, the link starts a call to this number.",
  ),
  badUrl: msg(
    "admin.site.editor.link.picker.bad_url",
    "This is not a web address. One looks like https://example.com.",
  ),
  badEmail: msg(
    "admin.site.editor.link.picker.bad_email",
    "This is not an email address. One looks like hello@example.com.",
  ),
  badPhone: msg(
    "admin.site.editor.link.picker.bad_phone",
    "This is not a phone number. Use digits, with + before the country code.",
  ),
  use: msg("admin.site.editor.link.picker.use", "Use this link"),
};

const shape = (linkTargetSchema as unknown as z.ZodObject).shape as Record<string, z.ZodType>;
export const LABEL_FIELD = describeZodField("label", shape.label!)!;
export const KIND_OPTIONS = describeZodField("kind", shape.kind!)!.options ?? [];
const ENTITY_OPTIONS = describeZodField("entity", shape.entity!)!.options ?? [];

/**
 * The site's detail pages by entity: `participant` lives under `detailPages.participants`. A
 * session has none: its link leads where its schedule row does, an activity's or a participant's
 * page.
 */
export const DETAIL_KEY: Record<LinkTargetEntity, string | null> = {
  participant: "participants",
  activity: "activities",
  place: "places",
  article: "articles",
  session: null,
};

const LOOKUP: Record<LinkTargetEntity, LookupTarget | null> = {
  participant: "participant",
  activity: "activity",
  place: "place",
  session: "session",
  article: null,
};

/** The label of each kind of item a link can lead to, from the schema. */
export function useEntityKindLabel() {
  const label = useLabel();
  return (e: LinkTargetEntity) => {
    const o = ENTITY_OPTIONS.find((x) => x.value === e);
    return o ? label(o.label) : e;
  };
}

/** The label of a kind of link (`page`, `screen`, `url`, `email`, `phone`), from the schema. */
export function useLinkKindLabel() {
  const label = useLabel();
  return (k: LinkTargetKind) => {
    const o = KIND_OPTIONS.find((x) => x.value === k);
    return o ? label(o.label) : k;
  };
}

/**
 * The pages of the event: the editor's draft, or the list from the API in a generic form (asked
 * for only when `wanted`).
 */
export function usePages(fromEditor: readonly PageChoice[] | undefined, wanted = true) {
  const event = useOptionalEventCtx();
  const { org } = useOrg();
  const q = useQuery({
    ...linkPagesQuery(org.id, event?.event.id),
    enabled: wanted && !fromEditor && !!event,
  });
  return {
    pages: fromEditor ?? ((q.data?.items ?? []) as unknown as readonly PageChoice[]),
    isLoading: !fromEditor && q.isLoading,
  };
}

/** Items of a kind found by name: the lookups the relation widget uses, articles by search. */
export function useEntityOptions(entity: LinkTargetEntity | undefined, query: string) {
  const ctx = useEditorField();
  const event = useOptionalEventCtx();
  const target = entity ? LOOKUP[entity] : null;
  const lookup = useLookup(target ?? undefined);
  const search = useLookupSearch(target ?? undefined, query);
  const q = query.trim();
  const { org } = useOrg();
  const articles = useQuery({
    ...linkArticlesQuery(org.id, event?.event.id, q),
    enabled: entity === "article" && !!event,
    placeholderData: keepPreviousData,
  });
  const locales = [ctx.locale, ...ctx.locales];
  if (entity === "article") {
    const items = (articles.data?.items ?? []) as unknown as Record<string, unknown>[];
    return {
      options: items.map((a) => ({
        value: String(a.id),
        label: pickText(a.title, locales) ?? String(a.id),
      })),
      loading: articles.isLoading,
      labelOf: (id: string) => {
        const a = items.find((x) => x.id === id);
        return a ? pickText(a.title, locales) : undefined;
      },
      known: (id: string) => (articles.isLoading || q ? true : items.some((x) => x.id === id)),
    };
  }
  const items = search.items ?? lookup.items;
  return {
    options: items.map((r) => ({
      value: r.id,
      label: itemLabel(target ?? "", r, locales, r.id),
    })),
    loading: lookup.isLoading || (q !== "" && search.items === null),
    labelOf: (id: string) =>
      lookup.byId.get(id) ? itemLabel(target ?? "", lookup.byId.get(id), locales) : undefined,
    known: (id: string) => lookup.isLoading || lookup.byId.has(id),
  };
}
