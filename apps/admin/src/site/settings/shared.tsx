/**
 * What the settings screens share: the screen's title, the tab bar of
 * Settings, Redirects and Tracking, a section, the permissions of the interface, the content locale
 * bar with missing translations, the source text under a translation, and the gate for an event
 * that has no site document yet.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Button, EmptyState, cn } from "@openodeon/ui";
import { Link, useParams } from "@tanstack/react-router";
import { Globe } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { api } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { useOrg } from "../../auth/session.tsx";
import { pickText, useEventCtx } from "../../content/context.tsx";
import type { FieldDesc } from "../../forms/describe.ts";
import { F, LocaleSwitcher } from "../../forms/schema-form.tsx";
import type { FieldError } from "../../forms/validate.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import { useDraftStore, useEditHistory } from "../draft/context.tsx";
import type { PageDoc, SiteDoc } from "../draft/edits.ts";
import { useSiteOrNull } from "../editor/site-doc.ts";
import { EditorFieldRow } from "../../editor/widgets/field-row.tsx";
import { useContentLocale } from "../../editor/state.tsx";
import { PAGE_NOT_IN_NEXT } from "../../editor/status.ts";

export const SS = {
  title: msg("admin.nav.site_settings", "Settings"),
  tabs: msg("admin.site.settings.tabs", "Site settings"),
  tabSettings: msg("admin.site.settings.tab.settings", "General"),
  tabRedirects: msg("admin.site.settings.tab.redirects", "Redirects"),
  tabTracking: msg("admin.site.settings.tab.tracking", "Tracking"),
  tabDomains: msg("admin.events.settings.tab.domains", "Domains"),
  noSite: msg("admin.site.settings.no_site.title", "This event has no website yet"),
  noSiteBody: msg(
    "admin.site.settings.no_site.body",
    "Create it to choose its name, theme and menu. Nothing is public until you publish.",
  ),
  noSiteReadOnly: msg(
    "admin.site.settings.no_site.read_only",
    "An editor of the event can create it.",
  ),
  create: msg("admin.site.settings.no_site.create", "Create the website"),
  untitled: msg("admin.site.settings.untitled_page", "Untitled page"),
  draftPage: PAGE_NOT_IN_NEXT,
  readOnly: msg(
    "admin.site.settings.read_only",
    "Your role can view these settings but not change them.",
  ),
};

/** What the interface lets the caller change; the server enforces. */
export function useSitePermissions() {
  const { can } = useOrg();
  const ctx = useEventCtx();
  const canWrite = can("site:write");
  const canTranslate = can("translations:write");
  return {
    /** Everything in the site document. */
    canWrite,
    /** A translatable text in `locale`: editors always, translators outside the default locale. */
    editsText: (locale: string) => canWrite || (canTranslate && locale !== ctx.defaultLocale),
    /** A translator in the default locale: the source shows read-only. */
    translatorOnly: !canWrite && canTranslate,
    /** The event's domains (`settings:manage`), which the search preview reads. */
    canManageDomains: can("settings:manage"),
  };
}

/** A page's title in the first locale that has one. */
export function pageTitle(
  t: ReturnType<typeof useT>,
  page: PageDoc | undefined,
  locales: readonly string[],
): string {
  return (page && pickText(page.title, locales)) || t(SS.untitled);
}

/** A page is in the next publish when its status is `published`. */
export const isDraftPage = (page: PageDoc) => page.status !== "published";

/** The screen's `<h2>` in the top bar and the tab title. */
export function ScreenTitle({
  title,
  headingTitle,
}: {
  title: MessageDescriptor;
  /** Shown in the top bar when the tab's document title differs (Settings tabs). */
  headingTitle?: MessageDescriptor;
}) {
  const t = useT();
  useDocumentTitle(t(title));
  return (
    <PageHeader
      heading="h2"
      title={<span id="site-screen-title">{t(headingTitle ?? title)}</span>}
    />
  );
}

/** A block of related fields with its own heading. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = `section-${title.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <section
      aria-labelledby={id}
      className={cn("flex flex-col gap-5 rounded-lg border bg-surface p-4 sm:p-6", className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 id={id} className="text-base font-semibold leading-tight">
            {title}
          </h3>
          {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

type Tab = "settings" | "redirects" | "tracking" | "domains";

/**
 * The tabs of Settings: a route each, so each screen draws the bar with its own tab current.
 * Domains is for `settings:manage`: connecting one needs the domain's DNS.
 */
export function SettingsTabs({ current }: { current: Tab }) {
  const t = useT();
  const params = useParams({ strict: false }) as never;
  const { can } = useOrg();
  const tabs: { id: Tab; label: MessageDescriptor; to: string }[] = [
    { id: "settings", label: SS.tabSettings, to: "/o/$org/e/$event/ed/$edition/site/settings" },
    { id: "redirects", label: SS.tabRedirects, to: "/o/$org/e/$event/ed/$edition/site/redirects" },
    { id: "tracking", label: SS.tabTracking, to: "/o/$org/e/$event/ed/$edition/site/tracking" },
    ...(can("settings:manage") || current === "domains"
      ? [
          {
            id: "domains" as const,
            label: SS.tabDomains,
            to: "/o/$org/e/$event/ed/$edition/site/domains",
          },
        ]
      : []),
  ];
  return (
    <nav aria-label={t(SS.tabs)} className="border-b">
      <ul className="-mb-px flex flex-wrap gap-1">
        {tabs.map((tab) => (
          <li key={tab.id}>
            <Link
              to={tab.to as never}
              params={params}
              aria-current={tab.id === current ? "page" : undefined}
              className={cn(
                "inline-flex h-9 items-center border-b-2 px-3 text-sm font-medium transition-colors",
                tab.id === current
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
              )}
            >
              {t(tab.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Whether a translatable value has text in `locale`. */
const has = (value: unknown, locale: string) => {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>)[locale] : null;
  return typeof v === "string" && v.trim() !== "";
};

/** How many of `values` have text in the default locale and none in `locale`. */
export function missingIn(values: readonly unknown[], locale: string, defaultLocale: string) {
  if (locale === defaultLocale) return 0;
  return values.filter((v) => has(v, defaultLocale) && !has(v, locale)).length;
}

/**
 * The content locale the forms edit and the preview shows, with the number of texts still to
 * translate in each. A translator editing the default locale is told it is the source.
 */
export function ContentLocaleBar({ texts }: { texts: readonly unknown[] }) {
  const t = useT();
  const ctx = useEventCtx();
  const { locale: ui } = useI18n();
  const [locale, setLocale] = useContentLocale();
  const { translatorOnly } = useSitePermissions();
  // As in the page editor, a translator arrives in a language to translate into.
  const onArrival = useEffectEvent(() => {
    if (translatorOnly && locale === ctx.defaultLocale && ctx.locales.length > 1)
      setLocale(ctx.locales.find((l) => l !== ctx.defaultLocale)!);
  });
  useEffect(() => onArrival(), []);
  return (
    <div className="flex flex-col gap-2">
      <LocaleSwitcher
        locales={ctx.locales}
        value={locale}
        onChange={setLocale}
        missing={(l) => missingIn(texts, l, ctx.defaultLocale)}
      />
      {translatorOnly && locale === ctx.defaultLocale ? (
        <p className="text-sm text-muted-foreground">
          {t(F.translatorOnly, { locale: languageName(locale, ui) })}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Renders the screen once the event has a site document. A website that is off is turned on from
 * the shell's screen, with a starting point (`shell/product-start.tsx`), before any site screen
 * shows; this is what a site screen shows when the shell could not tell (its read of the published
 * state failed). An editor can create the document here: `site.update` without `If-Match` creates
 * it (site/README.md).
 */
export function SiteGate({ title, children }: { title: MessageDescriptor; children: ReactNode }) {
  const t = useT();
  const ctx = useEventCtx();
  const store = useDraftStore();
  const site = useSiteOrNull();
  const { canWrite } = useSitePermissions();
  const creating = useWrite({
    run: async () => {
      const doc = await api.site.update(
        { title: { [ctx.defaultLocale]: ctx.event.slug } } as never,
        { event: ctx.event.id },
      );
      store.replace(doc as unknown as SiteDoc);
    },
    failure: "inline",
  });
  if (site) return <>{children}</>;
  const busy = creating.isPending;
  const error = creating.error;
  const create = () => creating.mutate();
  return (
    <section aria-labelledby="site-screen-title" className="flex flex-col gap-4">
      <ScreenTitle title={title} />
      <EmptyState
        icon={<Globe aria-hidden="true" />}
        title={t(SS.noSite)}
        description={canWrite ? t(SS.noSiteBody) : t(SS.noSiteReadOnly)}
        action={
          canWrite ? (
            <Button onClick={() => void create()} disabled={busy}>
              {t(SS.create)}
            </Button>
          ) : undefined
        }
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(t, error)}
        </p>
      ) : null}
    </section>
  );
}

/** The value a translatable field shows as a summary: the current locale, else any. */
export function textIn(value: unknown, locale: string, locales: readonly string[]): string {
  if (value && typeof value === "object") {
    const v = (value as Record<string, unknown>)[locale];
    if (typeof v === "string" && v) return v;
  }
  return pickText(value, locales) ?? "";
}

/**
 * Rendered by a screen that edits the site document: while it shows, the header's undo and redo
 * and Mod+Z, Shift+Mod+Z outside text fields work on the site document's stack of the session
 * (site/README.md).
 */
export function SiteDocHistory() {
  const { canWrite } = useSitePermissions();
  useEditHistory("site", canWrite);
  return null;
}

/**
 * A translatable text of the site document in the content locale, with the source under it, in
 * the site's field context (`SiteFieldProvider`). A value the schema refuses stays in the field
 * with its error.
 */
export function TranslatableText({
  field,
  value,
  onChange,
  check,
  help,
}: {
  field: FieldDesc;
  value: unknown;
  onChange: (v: unknown) => void;
  check: (v: unknown) => FieldError | undefined;
  help?: string;
}) {
  const [locale] = useContentLocale();
  // A refused value is kept for the locale it was typed in; another locale edits the draft's.
  const [refused, setInvalid] = useState<{
    value: unknown;
    error: FieldError;
    locale: string;
  } | null>(null);
  const invalid = refused?.locale === locale ? refused : null;
  // The page editor's row: the role and the locale applied, the source text under a translation.
  return (
    <EditorFieldRow
      field={help ? { ...field, help: { text: help } } : field}
      value={invalid ? invalid.value : value}
      error={invalid?.error}
      onChange={(v) => {
        const error = check(v);
        if (error) return setInvalid({ value: v, error, locale });
        setInvalid(null);
        onChange(v);
      }}
    />
  );
}
