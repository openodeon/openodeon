/**
 * The site's settings: its name, the home page, the page
 * each kind of item and each custom collection of the event gets its detail pages under (a page
 * apiece: a picker does not offer a page another kind holds),
 * the logo and the icon, and what search engines and
 * link previews show by default. The first tab of Settings; redirects and tracking are the others.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { detailPageClashes, Site } from "@openodeon/schema";
import { Field, Select } from "@openodeon/ui";
import { ImageIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { z } from "zod";
import { useOrg } from "../../auth/session.tsx";
import { itemLabel, useEventCtx, useLookup } from "../../content/context.tsx";
import { describeZodField, type FieldDesc } from "../../forms/describe.ts";
import { FieldRow } from "../../forms/schema-form.tsx";
import { validateEntity } from "../../forms/validate.ts";
import { useT } from "../../i18n/i18n.tsx";
import { previewSource } from "../../media/variants.ts";
import {
  useDraftActions,
  useOpenDocument,
  usePagesDraft,
  useSiteDraft,
} from "../draft/context.tsx";
import type { PageDoc } from "../draft/edits.ts";
import { useContentLocale } from "../../editor/state.tsx";
import { SiteFieldProvider } from "../shell/field-context.tsx";
import {
  ContentLocaleBar,
  SiteDocHistory,
  isDraftPage,
  pageTitle,
  ScreenTitle,
  Section,
  SettingsTabs,
  SiteGate,
  SS,
  textIn,
  TranslatableText,
  useSitePermissions,
} from "./shared.tsx";
import { domainsQuery } from "../../event-settings/queries.ts";
import { OutdatedScope } from "../shell/outdated.tsx";

const TITLE = msg("admin.site.settings.settings.title", "Settings");

const ST = {
  site: msg("admin.site.settings.settings.site", "Website"),
  homeHelp: msg(
    "admin.site.settings.settings.home_help",
    "The page at the root of the site, in every language. Publishing needs one.",
  ),
  noHome: msg("admin.site.settings.settings.no_home", "No home page"),
  pageOption: msg("admin.site.settings.settings.page_option", "{title} (/{slug})"),
  draftOption: msg(
    "admin.site.settings.settings.left_out_option",
    "{title} (/{slug}), not in the next publish",
  ),
  design: msg("admin.site.settings.settings.design", "Design"),
  designValue: msg("admin.site.settings.settings.design_value", "The built-in design"),
  designHelp: msg(
    "admin.site.settings.settings.design_help",
    "One design ships with openodeon for now. Its colors and fonts are under Theme.",
  ),
  detail: msg("admin.site.settings.settings.detail", "Detail pages"),
  detailHelp: msg(
    "admin.site.settings.settings.detail_help",
    "Choose the page each kind of item gets its own pages under. A kind without one has no pages: blocks list its items without links.",
  ),
  noDetail: msg("admin.site.settings.settings.no_detail", "No detail pages"),
  detailUrl: msg("admin.site.settings.settings.detail_url", "Each one gets its own page, like"),
  detailNone: msg(
    "admin.site.settings.settings.detail_none",
    "None of them gets a page of its own.",
  ),
  collectionExample: msg("admin.site.settings.settings.example.collection", "an-item"),
  takenOption: msg(
    "admin.site.settings.settings.taken_option",
    "{title} (/{slug}), holds the pages of {kind}",
  ),
  shared: msg(
    "admin.site.settings.settings.detail_shared",
    "This page already holds the pages of {kind}. Choose another page: under one page, an item of each kind with the same name would have the same address.",
  ),
  detailDraft: msg(
    "admin.site.settings.settings.detail_left_out",
    "This page is not in the next publish: the detail pages appear once it is published.",
  ),
  images: msg("admin.site.settings.settings.images", "Logo and icon"),
  logoHelp: msg(
    "admin.site.settings.settings.logo_help",
    "Shown in the header instead of the site's name. A wide image with a transparent background works best.",
  ),
  iconHelp: msg(
    "admin.site.settings.settings.icon_help",
    "The browser tab's icon and the icon of a phone's home screen.",
  ),
  seo: msg("admin.site.settings.settings.seo", "Search and sharing"),
  seoHelp: msg(
    "admin.site.settings.settings.seo_help",
    "What search engines and link previews show for the home page, and for pages that set nothing of their own.",
  ),
  seoTitleHelp: msg(
    "admin.site.settings.settings.seo_title_help",
    "Leave empty to use the site's name.",
  ),
  seoPreview: msg("admin.site.settings.settings.seo_preview", "Preview"),
  searchResult: msg("admin.site.settings.settings.search_result", "In search results"),
  socialCard: msg("admin.site.settings.settings.social_card", "In a link preview"),
  noDescription: msg(
    "admin.site.settings.settings.no_description",
    "No description: search engines pick text from the page.",
  ),
  noImage: msg("admin.site.settings.settings.no_image", "No sharing image"),
  yourSite: msg("admin.site.settings.settings.your_site", "your-site"),
};

const DETAIL_KINDS: {
  key: "participants" | "activities" | "places" | "articles";
  example: MessageDescriptor;
}[] = [
  {
    key: "participants",
    example: msg("admin.site.settings.settings.example.participants", "a-band"),
  },
  {
    key: "activities",
    example: msg("admin.site.settings.settings.example.activities", "dance-contest"),
  },
  { key: "places", example: msg("admin.site.settings.settings.example.places", "main-stage") },
  { key: "articles", example: msg("admin.site.settings.settings.example.articles", "news-story") },
];

const shape = Site.schema.shape;
const field = (name: keyof typeof shape) => describeZodField(name, shape[name])!;

export function SiteSettingsScreen() {
  return (
    <SiteGate title={TITLE}>
      <SiteFieldProvider>
        <SettingsForm />
      </SiteFieldProvider>
    </SiteGate>
  );
}

function SettingsForm() {
  const t = useT();
  const ctx = useEventCtx();
  const site = useSiteDraft();
  const pages = usePagesDraft();
  const actions = useDraftActions();
  const [locale] = useContentLocale();
  const { canWrite } = useSitePermissions();
  useOpenDocument("site");
  const fields = useMemo(
    () => ({
      title: field("title"),
      homePageId: field("homePageId"),
      logoId: { ...field("logoId"), help: ST.logoHelp },
      iconId: { ...field("iconId"), help: ST.iconHelp },
      seoTitle: { ...field("seoTitle"), help: ST.seoTitleHelp },
      seoDescription: field("seoDescription"),
      seoImageId: field("seoImageId"),
      detail: describeZodField("detailPages", shape.detailPages)!.fields ?? [],
    }),
    [],
  );

  /** Sets one part of the document; a value its schema refuses never reaches the draft. */
  const set = (name: keyof typeof shape, value: unknown) => {
    if (value === undefined) {
      if (shape[name].safeParse(undefined).success) actions.updateSite({ [name]: null });
      return;
    }
    if (shape[name].safeParse(value).success) actions.updateSite({ [name]: value });
  };
  const check = (f: FieldDesc) => (value: unknown) =>
    validateEntity(z.object({ [f.name]: shape[f.name as keyof typeof shape] }), "Site", [f], {
      [f.name]: value,
    })[f.name];

  const home = typeof site.homePageId === "string" ? site.homePageId : "";
  const detailPages = (site.detailPages ?? {}) as Record<string, unknown>;
  const byCollection = (detailPages.collections ?? {}) as Record<string, string | undefined>;
  const collections = useLookup("collection");
  /** The name of what a picker sets, by its path in `detailPages`. */
  const kindName = (path: string[]) => {
    if (path[0] === "collections") {
      const c = collections.items.find((x) => String(x.key) === path[1]);
      return c ? itemLabel("collection", c, [locale, ...ctx.locales]) : (path[1] ?? "");
    }
    const f = fields.detail.find((d) => d.name === path[0]);
    return f ? t(f.label as MessageDescriptor) : (path[0] ?? "");
  };
  /** Who holds each page: a picker offers none another kind holds. */
  const holders = new Map<string, string[]>();
  for (const { key } of DETAIL_KINDS) {
    const id = detailPages[key];
    if (typeof id === "string" && !holders.has(id)) holders.set(id, [key]);
  }
  for (const key of Object.keys(byCollection).sort()) {
    const id = byCollection[key];
    if (id && !holders.has(id)) holders.set(id, ["collections", key]);
  }
  /** The pages held by another kind than `path`'s, with that kind's name. */
  const takenFor = (path: string[]) =>
    new Map(
      [...holders]
        .filter(([, holder]) => holder.join(".") !== path.join("."))
        .map(([id, holder]) => [id, kindName(holder)]),
    );
  /** A draft where two kinds share a page, as the site document refuses: said on the later one. */
  const clashes = new Map(
    detailPageClashes(detailPages as Parameters<typeof detailPageClashes>[0]).map(
      ({ path, holder }) => [path.join("."), t(ST.shared, { kind: kindName(holder) })],
    ),
  );
  const takenOption = (p: PageDoc, kind: string) =>
    t(ST.takenOption, {
      title: pageTitle(t, p, [locale, ...ctx.locales]),
      slug: slugOf(p),
      kind,
    });
  const slugOf = (p: PageDoc) => textIn(p.slug, locale, ctx.locales);
  const pageOption = (p: PageDoc) =>
    t(isDraftPage(p) ? ST.draftOption : ST.pageOption, {
      title: pageTitle(t, p, [locale, ...ctx.locales]),
      slug: slugOf(p),
    });
  /** Where an item's page is under the chosen page, or that items have none. */
  const explain = (pageId: string, example: string) => {
    const chosen = pages.find((p) => p.id === pageId);
    if (!chosen) return t(ST.detailNone);
    const prefix = locale === ctx.defaultLocale ? "" : `/${locale}`;
    return (
      <>
        {t(ST.detailUrl)}
        <code className="ms-1 rounded bg-muted px-1 py-0.5 text-xs">
          {`${prefix}/${slugOf(chosen)}/${example}`}
        </code>
        {isDraftPage(chosen) ? (
          <span className="mt-1 block text-warning">{t(ST.detailDraft)}</span>
        ) : null}
      </>
    );
  };

  return (
    <section aria-labelledby="site-screen-title" className="flex flex-col gap-4">
      <ScreenTitle title={TITLE} />
      <SiteDocHistory />
      <SettingsTabs current="settings" />
      {!canWrite ? <p className="text-sm text-muted-foreground">{t(SS.readOnly)}</p> : null}
      <OutdatedScope doc={typeof site.id === "string" ? { entityType: "site", id: site.id } : null}>
        <div className="flex max-w-3xl flex-col gap-5">
          <ContentLocaleBar texts={[site.title, site.seoTitle, site.seoDescription]} />
          <Section title={t(ST.site)}>
            <TranslatableText
              field={fields.title}
              value={site.title}
              check={check(fields.title)}
              onChange={(v) => set("title", v)}
            />
            <Field label={t(fields.homePageId.label as MessageDescriptor)} help={t(ST.homeHelp)}>
              <HomeSelect
                value={home}
                pages={pages}
                option={pageOption}
                disabled={!canWrite}
                onChange={(id) => set("homePageId", id || undefined)}
              />
            </Field>
            <Field label={t(ST.design)} help={t(ST.designHelp)}>
              <p className="text-sm">{t(ST.designValue)}</p>
            </Field>
          </Section>
          <Section title={t(ST.detail)} description={t(ST.detailHelp)}>
            {DETAIL_KINDS.map(({ key, example }) => {
              const f = fields.detail.find((d) => d.name === key)!;
              const value = typeof detailPages[key] === "string" ? detailPages[key] : "";
              return (
                <DetailPicker
                  key={key}
                  label={t(f.label as MessageDescriptor)}
                  value={value}
                  pages={pages}
                  option={pageOption}
                  taken={takenFor([key])}
                  takenOption={takenOption}
                  error={clashes.get(key)}
                  disabled={!canWrite}
                  onChange={(id) => {
                    const next = { ...detailPages };
                    if (id) next[key] = id;
                    else delete next[key];
                    set("detailPages", next);
                  }}
                  explain={explain(value, t(example))}
                />
              );
            })}
            {collections.items.map((c) => {
              const key = String(c.key);
              const value = byCollection[key] ?? "";
              return (
                <DetailPicker
                  key={`collection:${key}`}
                  label={itemLabel("collection", c, [locale, ...ctx.locales])}
                  value={value}
                  pages={pages}
                  option={pageOption}
                  taken={takenFor(["collections", key])}
                  takenOption={takenOption}
                  error={clashes.get(`collections.${key}`)}
                  disabled={!canWrite}
                  onChange={(id) => {
                    const own = { ...byCollection };
                    if (id) own[key] = id;
                    else delete own[key];
                    const { collections: _, ...rest } = detailPages;
                    set(
                      "detailPages",
                      Object.keys(own).length ? { ...rest, collections: own } : rest,
                    );
                  }}
                  explain={explain(value, `${t(ST.collectionExample)}-1a2b3c4d`)}
                />
              );
            })}
          </Section>
          <Section title={t(ST.images)}>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              {(["logoId", "iconId"] as const).map((name) => (
                <FieldRow
                  key={name}
                  field={fields[name]}
                  value={site[name]}
                  error={undefined}
                  locales={ctx.locales}
                  locale={locale}
                  disabled={!canWrite}
                  onChange={(v) => set(name, v)}
                />
              ))}
            </div>
          </Section>
          <Section title={t(ST.seo)} description={t(ST.seoHelp)}>
            <TranslatableText
              field={fields.seoTitle}
              value={site.seoTitle}
              check={check(fields.seoTitle)}
              onChange={(v) => set("seoTitle", v)}
            />
            <TranslatableText
              field={fields.seoDescription}
              value={site.seoDescription}
              check={check(fields.seoDescription)}
              onChange={(v) => set("seoDescription", v)}
            />
            <FieldRow
              field={fields.seoImageId}
              value={site.seoImageId}
              error={undefined}
              locales={ctx.locales}
              locale={locale}
              disabled={!canWrite}
              onChange={(v) => set("seoImageId", v)}
            />
            <SeoPreview
              title={
                textIn(site.seoTitle, locale, ctx.locales) ||
                textIn(site.title, locale, ctx.locales)
              }
              description={textIn(site.seoDescription, locale, ctx.locales)}
              imageId={typeof site.seoImageId === "string" ? site.seoImageId : null}
              path={locale === ctx.defaultLocale ? "/" : `/${locale}/`}
            />
          </Section>
        </div>
      </OutdatedScope>
    </section>
  );
}

function HomeSelect({
  value,
  pages,
  option,
  disabled,
  onChange,
}: {
  value: string;
  pages: PageDoc[];
  option: (p: PageDoc) => string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const t = useT();
  return (
    <Select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="w-full max-w-sm"
    >
      <option value="">{t(ST.noHome)}</option>
      {pages.map((p) => (
        <option key={p.id} value={p.id}>
          {option(p)}
        </option>
      ))}
    </Select>
  );
}

/**
 * The page one kind's detail pages live under. A page another kind holds is offered disabled,
 * saying which kind, unless it is this one's (a draft where two kinds share it, with `error`).
 */
function DetailPicker({
  label,
  value,
  pages,
  option,
  taken,
  takenOption,
  error,
  disabled,
  onChange,
  explain,
}: {
  label: string;
  value: string;
  pages: PageDoc[];
  option: (p: PageDoc) => string;
  /** The pages another kind holds, with that kind's name. */
  taken: Map<string, string>;
  takenOption: (p: PageDoc, kind: string) => string;
  error: string | undefined;
  disabled: boolean;
  onChange: (id: string) => void;
  explain: ReactNode;
}) {
  const t = useT();
  return (
    <Field label={label} error={error}>
      <div className="flex flex-col gap-1.5">
        <Select
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="w-full max-w-sm"
        >
          <option value="">{t(ST.noDetail)}</option>
          {pages.map((p) => {
            const kind = p.id === value ? undefined : taken.get(p.id);
            return (
              <option key={p.id} value={p.id} disabled={kind !== undefined}>
                {kind === undefined ? option(p) : takenOption(p, kind)}
              </option>
            );
          })}
        </Select>
        <p className="text-xs text-muted-foreground">{explain}</p>
      </div>
    </Field>
  );
}

/** The home page as a search engine and a link preview would show it, with every fallback. */
function SeoPreview({
  title,
  description,
  imageId,
  path,
}: {
  title: string;
  description: string;
  imageId: string | null;
  path: string;
}) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const { canManageDomains } = useSitePermissions();
  const { byId } = useLookup("media");
  const media = imageId ? byId.get(imageId) : undefined;
  const src = media ? previewSource(media, 360) : null;
  // The address visitors use: the primary name, else the platform one. Reading the names needs
  // `settings:manage`; other roles see a placeholder.
  const domains = useQuery({
    ...domainsQuery(org.id, ctx.event.id),
    enabled: canManageDomains,
    staleTime: 60_000,
  });
  const rows = domains.data?.items ?? [];
  const host =
    rows.find((d) => d.isPrimary && d.status === "verified")?.host ??
    rows.find((d) => d.kind === "platform")?.host ??
    t(ST.yourSite);
  return (
    <div className="flex flex-col gap-3">
      <h4 className="text-sm font-medium">{t(ST.seoPreview)}</h4>
      <div className="grid gap-4 md:grid-cols-2">
        <figure className="flex min-w-0 flex-col gap-1.5">
          <figcaption className="text-xs text-muted-foreground">{t(ST.searchResult)}</figcaption>
          <div className="rounded-md border bg-surface p-3" data-content>
            <p className="truncate text-xs text-muted-foreground">
              {host}
              {path}
            </p>
            <p className="line-clamp-1 text-base text-info">{title}</p>
            <p className="line-clamp-2 text-xs text-muted-foreground">
              {description || t(ST.noDescription)}
            </p>
          </div>
        </figure>
        <figure className="flex min-w-0 flex-col gap-1.5">
          <figcaption className="text-xs text-muted-foreground">{t(ST.socialCard)}</figcaption>
          <div className="overflow-hidden rounded-md border bg-surface" data-content>
            {src ? (
              <img src={src} alt="" className="aspect-[1.91/1] w-full object-cover" />
            ) : (
              <div className="flex h-16 items-center justify-center gap-1.5 bg-muted text-xs text-muted-foreground">
                <ImageIcon className="size-4" aria-hidden="true" />
                {t(ST.noImage)}
              </div>
            )}
            <div className="flex flex-col gap-0.5 border-t p-3">
              <p className="truncate text-xs uppercase text-muted-foreground">{host}</p>
              <p className="line-clamp-2 text-sm font-medium">{title}</p>
              {description ? (
                <p className="line-clamp-2 text-xs text-muted-foreground">{description}</p>
              ) : null}
            </div>
          </div>
        </figure>
      </div>
    </div>
  );
}
