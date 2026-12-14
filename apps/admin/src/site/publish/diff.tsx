/**
 * A site diff (`site.diff`) in plain words: what goes live (pages added, removed and
 * changed with their blocks, the parts of the site document, changed addresses, site texts), what
 * stops a publish, and the warnings, each linking to where to fix it. Used by the publish dialog,
 * the versions screen and the rollback confirmation.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { blockRegistry, fieldMeta, Page, Site, type StoredBlock } from "@openodeon/schema";
import type { SiteDiff } from "@openodeon/sdk";
import { Badge, cn } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  ChevronRight,
  Contrast,
  Cookie,
  FileMinus,
  FilePen,
  FilePlus,
  Languages,
  Link2Off,
  OctagonX,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import type { z } from "zod";
import { pickText, useEventCtx } from "../../content/context.tsx";
import { describeZodField, type Label } from "../../forms/describe.ts";
import { useLabel } from "../../forms/widget.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT, type T } from "../../i18n/i18n.tsx";
import { useNow } from "../../shell/now.ts";
import { usePagesDraft } from "../draft/context.tsx";
import { useSiteOrNull } from "../editor/site-doc.ts";
import { sitePartPath, useSitePaths, type Target } from "./paths.ts";

export const D = {
  nothing: msg(
    "admin.site.publish.diff.nothing",
    "Nothing changed since the live version: publishing would write no new version.",
  ),
  first: msg(
    "admin.site.publish.diff.first",
    "This is the first version of the website: every page marked “part of the next publish” goes live.",
  ),
  pages: msg("admin.site.publish.diff.pages", "Pages"),
  pageAdded: msg("admin.site.publish.diff.page_added", "New page"),
  pageRemoved: msg("admin.site.publish.diff.page_removed", "Taken off the site"),
  pageChanged: msg("admin.site.publish.diff.page_changed", "Changed"),
  untitled: msg("admin.site.publish.diff.untitled", "Untitled page"),
  fields: msg("admin.site.publish.diff.fields", "Settings: {fields}"),
  blocksAdded: msg("admin.site.publish.diff.blocks_added", "Blocks added: {names}"),
  blocksChanged: msg("admin.site.publish.diff.blocks_changed", "Blocks changed: {names}"),
  blocksMoved: msg("admin.site.publish.diff.blocks_moved", "Blocks moved: {names}"),
  blocksRemoved: msg(
    "admin.site.publish.diff.blocks_removed",
    "{count, plural, one {# block removed} other {# blocks removed}}",
  ),
  unknownBlocks: msg(
    "admin.site.publish.diff.unknown_blocks",
    "{count, plural, one {# block} other {# blocks}}",
  ),
  site: msg("admin.site.publish.diff.site", "Site settings"),
  slugs: msg("admin.site.publish.diff.slugs", "Changed addresses"),
  slugHint: msg(
    "admin.site.publish.diff.slug_hint",
    "Links shared elsewhere and search engines still use the old address. Add a redirect so they keep working.",
  ),
  addRedirect: msg("admin.site.publish.diff.add_redirect", "Add a redirect"),
  slugGone: msg("admin.site.publish.diff.slug_gone", "none"),
  strings: msg("admin.site.publish.diff.strings", "Site texts"),
  stringsCount: msg(
    "admin.site.publish.diff.strings_count",
    "{language}: {count, plural, one {# text changed} other {# texts changed}}",
  ),
  open: msg("admin.site.publish.diff.open", "Open"),
  blockers: msg("admin.site.publish.diff.blockers", "Cannot publish yet"),
  homeMissing: msg(
    "admin.site.publish.diff.home_missing",
    "The website has no home page, or its home page is not part of the next publish.",
  ),
  homeFix: msg("admin.site.publish.diff.home_fix", "Choose the home page"),
  homeLeftOut: msg(
    "admin.site.publish.diff.home_left_out",
    "The home page, “{title}”, is not part of the next publish.",
  ),
  homeLeftOutFix: msg("admin.site.publish.diff.home_left_out_fix", "Open its page settings"),
  warnings: msg("admin.site.publish.diff.warnings", "Check before publishing"),
  warningsHint: msg(
    "admin.site.publish.diff.warnings_hint",
    "These do not stop a publish. Visitors will see the site as described.",
  ),
  links: msg(
    "admin.site.publish.diff.links",
    "{count, plural, one {# link points to a page that will not be on the site. It shows nothing.} other {# links point to pages that will not be on the site. They show nothing.}}",
  ),
  linkTo: msg("admin.site.publish.diff.link_to", "{where}, to {target}"),
  inSite: msg("admin.site.publish.diff.in_site", "Menu, footer or site settings"),
  missingPage: msg("admin.site.publish.diff.missing_page", "a page that does not exist"),
  forms: msg(
    "admin.site.publish.diff.forms",
    "{count, plural, one {# form block shows a form that is not published. It shows nothing.} other {# form blocks show forms that are not published. They show nothing.}}",
  ),
  formIn: msg("admin.site.publish.diff.form_in", "{form}, on {where}"),
  unknownForm: msg("admin.site.publish.diff.unknown_form", "A form that does not exist"),
  publishForm: msg("admin.site.publish.diff.publish_form", "Open the form"),
  privacy: msg(
    "admin.site.publish.diff.privacy",
    "The consent banner links no privacy policy: visitors are asked to agree to tracking they cannot read about.",
  ),
  privacyFix: msg("admin.site.publish.diff.privacy_fix", "Link the privacy policy"),
  contrast: msg(
    "admin.site.publish.diff.contrast",
    "{count, plural, one {# color pair is hard to read.} other {# color pairs are hard to read.}}",
  ),
  contrastPair: msg(
    "admin.site.publish.diff.contrast_pair",
    "{text} on {on}: contrast {ratio} to 1",
  ),
  fixColors: msg("admin.site.publish.diff.fix_colors", "Adjust the colors"),
  scheduled: msg(
    "admin.site.publish.diff.scheduled",
    "{count, plural, one {# page is scheduled for later and stays out of this version.} other {# pages are scheduled for later and stay out of this version.}}",
  ),
  scheduledAt: msg(
    "admin.site.publish.diff.scheduled_at",
    "{title}: from {when}. Publish again after that time.",
  ),
  translations: msg("admin.site.publish.diff.translations", "Translations"),
  translationsHint: msg(
    "admin.site.publish.diff.translations_hint",
    "Missing texts show in {language} instead.",
  ),
  translationCounts: msg(
    "admin.site.publish.diff.translation_counts",
    "{missing, plural, =0 {nothing missing} one {# missing} other {# missing}}{outdated, plural, =0 {} one {, # outdated} other {, # outdated}}",
  ),
  translate: msg("admin.site.publish.diff.translate", "Translate"),
};

/** The labels of the site document's parts and of a page's own fields, from the schema. */
function shapeLabel(shape: Record<string, z.ZodType>, key: string): MessageDescriptor | undefined {
  const s = shape[key];
  return s ? fieldMeta(s)?.label : undefined;
}
const SITE_SHAPE = Site.schema.shape as unknown as Record<string, z.ZodType>;
const PAGE_SHAPE = Page.schema.shape as unknown as Record<string, z.ZodType>;
/** The theme's color names (`background`, `onPrimary`, ...), as the theme screen labels them. */
export const THEME_COLORS: Record<string, Label> = Object.fromEntries(
  (
    describeZodField("theme", SITE_SHAPE.theme!)?.fields?.find((f) => f.name === "colors")
      ?.fields ?? []
  ).map((f) => [f.name, f.label]),
);

export function sitePartLabel(t: T, part: string): string {
  const l = shapeLabel(SITE_SHAPE, part);
  return l ? t(l) : part;
}

export function pageFieldLabel(t: T, field: string): string {
  const l = shapeLabel(PAGE_SHAPE, field);
  return l ? t(l) : field;
}

/** A block's name from the catalog, or its type when this admin does not know it. */
export function blockLabel(t: T, block: Pick<StoredBlock, "type"> | null | undefined): string {
  if (!block) return "";
  const def = blockRegistry.get(block.type);
  return def ? t(def.label) : block.type;
}

/** Finds a block by page and id, to name it: the draft's, when the screen has one. */
export type BlockLookup = (pageId: string, blockId: string) => StoredBlock | null;

/** One line of counts for a stored diff (the versions list). */
export function diffSummary(
  t: T,
  diff: Partial<SiteDiff> | null | undefined,
  /** Nothing was live before: every part of the site document is new, so none is named. */
  first = false,
): string {
  if (!diff || !diff.pages) return "";
  const parts: string[] = [];
  const { added = [], removed = [], changed = [] } = diff.pages;
  if (added.length) parts.push(t(S.added, { count: added.length }));
  if (removed.length) parts.push(t(S.removed, { count: removed.length }));
  if (changed.length) parts.push(t(S.changed, { count: changed.length }));
  if (diff.site?.length && !first) parts.push(diff.site.map((p) => sitePartLabel(t, p)).join(", "));
  if (diff.strings?.length) parts.push(t(S.strings, { count: diff.strings.length }));
  return parts.length ? parts.join(" · ") : t(S.none);
}

const S = {
  added: msg(
    "admin.site.publish.summary.added",
    "{count, plural, one {# page added} other {# pages added}}",
  ),
  removed: msg(
    "admin.site.publish.summary.removed",
    "{count, plural, one {# page removed} other {# pages removed}}",
  ),
  changed: msg(
    "admin.site.publish.summary.changed",
    "{count, plural, one {# page changed} other {# pages changed}}",
  ),
  strings: msg(
    "admin.site.publish.summary.strings",
    "{count, plural, one {# site text} other {# site texts}}",
  ),
  none: msg("admin.site.publish.summary.none", "No visible change"),
};

/** Whether a diff has anything to show under "What goes live". */
export function diffIsEmpty(diff: SiteDiff): boolean {
  const p = diff.pages;
  return (
    !p.added.length &&
    !p.removed.length &&
    !p.changed.length &&
    !diff.site.length &&
    !diff.slugs.length &&
    !diff.strings.length
  );
}

/** A link to where something is fixed. Closing the dialog first, when there is one. */
export function FixLink({
  target,
  children,
  onNavigate,
}: {
  target: Target | string;
  children: ReactNode;
  onNavigate?: () => void;
}) {
  const to = typeof target === "string" ? { to: target } : target;
  return (
    <Link
      to={to.to}
      search={to.search as never}
      {...(to.hash ? { hash: to.hash } : {})}
      onClick={onNavigate}
      className="group inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
    >
      {children}
      <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
    </Link>
  );
}

export function DiffSection({
  icon: Icon,
  title,
  tone = "neutral",
  children,
  testId,
}: {
  icon: LucideIcon;
  title: ReactNode;
  tone?: "neutral" | "warning" | "danger";
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="flex flex-col gap-2" data-testid={testId}>
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <Icon
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0",
            tone === "warning" && "text-warning",
            tone === "danger" && "text-destructive",
            tone === "neutral" && "text-muted-foreground",
          )}
        />
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A changed page or screen, linked, with what changed in it. */
export function ChangedItem({
  badge,
  title,
  target,
  lines,
  onNavigate,
}: {
  badge: string;
  title: string;
  target: Target | string;
  lines: string[];
  onNavigate?: (() => void) | undefined;
}) {
  return (
    <li className="flex flex-col gap-1 px-3 py-2">
      <span className="flex flex-wrap items-center gap-2">
        <FilePen className="size-4 text-muted-foreground" aria-hidden="true" />
        <Badge tone="neutral">{badge}</Badge>
        <FixLink target={target} onNavigate={onNavigate}>
          <bdi>{title}</bdi>
        </FixLink>
      </span>
      {lines.length ? (
        <ul className="ms-6 list-disc ps-4 text-xs text-muted-foreground">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** The changed texts of the interface, counted by language, with a link to them. */
export function StringsChanges({
  title,
  strings,
  target,
  onNavigate,
}: {
  title: string;
  strings: readonly { locale: string }[];
  target: Target | string;
  onNavigate?: (() => void) | undefined;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const stringLocales = [...new Set(strings.map((s) => s.locale))];
  return (
    <DiffSection icon={Languages} title={title} testId="diff-strings">
      <ul className="flex flex-col gap-1 text-sm">
        {stringLocales.map((l) => (
          <li key={l}>
            {t(D.stringsCount, {
              language: languageName(l, ui),
              count: strings.filter((s) => s.locale === l).length,
            })}
          </li>
        ))}
      </ul>
      <span className="text-sm">
        <FixLink target={target} onNavigate={onNavigate}>
          {t(D.open)}
        </FixLink>
      </span>
    </DiffSection>
  );
}

/** What heads the warnings: that a publish goes through them. */
export function WarningsLead() {
  const t = useT();
  return (
    <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
      <span>
        <span className="font-semibold text-foreground">{t(D.warnings)}.</span> {t(D.warningsHint)}
      </span>
    </p>
  );
}

/** The theme's color pairs that are hard to read, with a link to the theme. */
export function ContrastWarnings({
  contrast,
  target,
  onNavigate,
}: {
  contrast: readonly { text: string; on: string; ratio: number }[];
  target: Target | string;
  onNavigate?: (() => void) | undefined;
}) {
  const t = useT();
  const f = useFormat();
  const label = useLabel();
  const color = (k: string) => (THEME_COLORS[k] ? label(THEME_COLORS[k]) : k);
  return (
    <DiffSection icon={Contrast} tone="warning" title={t(D.contrast, { count: contrast.length })}>
      <ul className="flex flex-col gap-1 text-sm">
        {contrast.map((c) => (
          <li key={`${c.text}:${c.on}`}>
            {t(D.contrastPair, {
              text: color(c.text),
              on: color(c.on),
              ratio: f.number(Math.floor(c.ratio * 10) / 10),
            })}
          </li>
        ))}
      </ul>
      <span className="text-sm">
        <FixLink target={target} onNavigate={onNavigate}>
          {t(D.fixColors)}
        </FixLink>
      </span>
    </DiffSection>
  );
}

/** The languages with texts missing or out of date, each with a link to translate them. */
export function TranslationWarnings({
  translations,
  target,
  onNavigate,
}: {
  translations: readonly { locale: string; missing: number; outdated?: number | undefined }[];
  target: Target | string;
  onNavigate?: (() => void) | undefined;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const { locale: ui } = useI18n();
  return (
    <DiffSection icon={Languages} tone="warning" title={t(D.translations)}>
      <p className="text-xs text-muted-foreground">
        {t(D.translationsHint, { language: languageName(ctx.defaultLocale, ui) })}
      </p>
      <ul className="flex flex-col gap-1 text-sm" data-testid="diff-translations">
        {translations.map((x) => (
          <li key={x.locale} className="flex flex-wrap items-center gap-3">
            <span className="font-medium">{languageName(x.locale, ui)}</span>
            <span className="text-muted-foreground">
              {t(D.translationCounts, { missing: x.missing, outdated: x.outdated ?? 0 })}
            </span>
            <FixLink target={target} onNavigate={onNavigate}>
              {t(D.translate)}
            </FixLink>
          </li>
        ))}
      </ul>
    </DiffSection>
  );
}

const pageTitle = (t: T, title: string | null) => title || t(D.untitled);

/** What goes live: pages, site settings, addresses and site texts. */
export function DiffChanges({
  diff,
  lookup,
  onNavigate,
  firstVersion,
}: {
  diff: SiteDiff;
  lookup?: BlockLookup;
  onNavigate?: () => void;
  /** Nothing was live before: say so instead of listing every page as new. */
  firstVersion?: boolean;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const paths = useSitePaths();
  const names = (pageId: string, ids: string[]) => {
    const known = ids.map((id) => (lookup ? lookup(pageId, id) : null));
    const named = known.filter((b): b is StoredBlock => b !== null).map((b) => blockLabel(t, b));
    const unknown = known.length - named.length;
    return [...named, ...(unknown ? [t(D.unknownBlocks, { count: unknown })] : [])].join(", ");
  };
  if (diffIsEmpty(diff)) return <p className="text-sm text-muted-foreground">{t(D.nothing)}</p>;
  const { added, removed, changed } = diff.pages;
  const titleOf = (pageId: string) =>
    [...added, ...removed, ...changed].find((p) => p.id === pageId)?.title ?? null;
  return (
    <div className="flex flex-col gap-4">
      {firstVersion ? <p className="text-sm text-muted-foreground">{t(D.first)}</p> : null}
      {added.length || removed.length || changed.length ? (
        <DiffSection icon={FilePen} title={t(D.pages)} testId="diff-pages">
          <ul className="flex flex-col divide-y rounded-md border text-sm">
            {added.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <FilePlus className="size-4 text-success" aria-hidden="true" />
                <Badge tone="success">{t(D.pageAdded)}</Badge>
                <FixLink target={paths.page(p.id)} onNavigate={onNavigate}>
                  <bdi>{pageTitle(t, p.title)}</bdi>
                </FixLink>
              </li>
            ))}
            {removed.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <FileMinus className="size-4 text-destructive" aria-hidden="true" />
                <Badge tone="danger">{t(D.pageRemoved)}</Badge>
                <bdi className="font-medium">{pageTitle(t, p.title)}</bdi>
              </li>
            ))}
            {changed.map((p) => {
              const b = p.blocks;
              const lines = [
                p.fields.length
                  ? t(D.fields, { fields: p.fields.map((f) => pageFieldLabel(t, f)).join(", ") })
                  : null,
                b.added.length ? t(D.blocksAdded, { names: names(p.id, b.added) }) : null,
                b.changed.length ? t(D.blocksChanged, { names: names(p.id, b.changed) }) : null,
                b.moved.length ? t(D.blocksMoved, { names: names(p.id, b.moved) }) : null,
                b.removed.length ? t(D.blocksRemoved, { count: b.removed.length }) : null,
              ].filter((x): x is string => x !== null);
              return (
                <ChangedItem
                  key={p.id}
                  badge={t(D.pageChanged)}
                  title={pageTitle(t, p.title)}
                  target={paths.page(p.id)}
                  lines={lines}
                  onNavigate={onNavigate}
                />
              );
            })}
          </ul>
        </DiffSection>
      ) : null}
      {diff.site.length && !firstVersion ? (
        <DiffSection icon={FilePen} title={t(D.site)} testId="diff-site">
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {diff.site.map((part) => (
              <li key={part}>
                <FixLink target={sitePartPath(paths, part)} onNavigate={onNavigate}>
                  {sitePartLabel(t, part)}
                </FixLink>
              </li>
            ))}
          </ul>
        </DiffSection>
      ) : null}
      {diff.slugs.length ? (
        <DiffSection icon={ArrowRight} title={t(D.slugs)} testId="diff-slugs">
          <ul className="flex flex-col gap-1 text-sm">
            {diff.slugs.map((s) => (
              <li key={`${s.pageId}:${s.locale}`} className="flex flex-wrap items-center gap-2">
                <bdi className="font-medium">{pageTitle(t, titleOf(s.pageId))}</bdi>
                <span className="text-xs text-muted-foreground">{languageName(s.locale, ui)}</span>
                <code className="rounded bg-muted px-1 text-xs">/{s.from ?? t(D.slugGone)}</code>
                <ArrowRight className="size-3.5" aria-hidden="true" />
                <code className="rounded bg-muted px-1 text-xs">/{s.to ?? t(D.slugGone)}</code>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {t(D.slugHint)}{" "}
            <FixLink target={paths.redirects} onNavigate={onNavigate}>
              {t(D.addRedirect)}
            </FixLink>
          </p>
        </DiffSection>
      ) : null}
      {diff.strings.length ? (
        <StringsChanges
          title={t(D.strings)}
          strings={diff.strings}
          target={paths.strings}
          onNavigate={onNavigate}
        />
      ) : null}
    </div>
  );
}

/** What stops a publish, each with where to fix it. */
export function DiffBlockers({ diff, onNavigate }: { diff: SiteDiff; onNavigate?: () => void }) {
  const t = useT();
  const paths = useSitePaths();
  const ctx = useEventCtx();
  const site = useSiteOrNull();
  const pages = usePagesDraft();
  const now = useNow();
  if (!diff.blockers.length) return null;
  // The home page is chosen but left out of the publish (its switch is off, or it is scheduled
  // for later): the fix is in that page's settings, not in the site's.
  const home = site?.homePageId ? pages.find((p) => p.id === site.homePageId) : undefined;
  const at = typeof home?.publishedAt === "string" ? Date.parse(home.publishedAt) : 0;
  const leftOut = !!home && (home.status !== "published" || at > now);
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3"
      data-testid="diff-blockers"
    >
      <DiffSection icon={OctagonX} tone="danger" title={t(D.blockers)}>
        <ul className="flex flex-col gap-1 text-sm">
          {diff.blockers.map((b) => (
            <li key={b} className="flex flex-wrap items-center gap-2">
              {b !== "home_page_missing" ? (
                b
              ) : leftOut ? (
                <>
                  {t(D.homeLeftOut, { title: pickText(home.title, ctx.locales) ?? "" })}
                  <FixLink target={paths.pagePublishing(home.id)} onNavigate={onNavigate}>
                    {t(D.homeLeftOutFix)}
                  </FixLink>
                </>
              ) : (
                <>
                  {t(D.homeMissing)}
                  <FixLink target={paths.settings} onNavigate={onNavigate}>
                    {t(D.homeFix)}
                  </FixLink>
                </>
              )}
            </li>
          ))}
        </ul>
      </DiffSection>
    </div>
  );
}

/** Whether a diff has warnings to show. */
export function hasWarnings(diff: SiteDiff): boolean {
  const w = diff.warnings;
  return (
    w.links.length > 0 ||
    w.forms.length > 0 ||
    w.contrast.length > 0 ||
    w.scheduled.length > 0 ||
    w.privacy === true ||
    w.translations.some((x) => x.missing > 0 || (x.outdated ?? 0) > 0)
  );
}

/** The warnings: a publish goes through, each says what visitors will see and where to fix it. */
export function DiffWarnings({
  diff,
  lookup,
  pageTitle: titleOfPage,
  formName,
  onNavigate,
}: {
  diff: SiteDiff;
  lookup?: BlockLookup;
  /** A page's title, for pages the diff does not name (link targets, link holders). */
  pageTitle: (pageId: string) => string | null;
  formName: (formId: string) => string | null;
  onNavigate?: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const paths = useSitePaths();
  const w = diff.warnings;
  if (!hasWarnings(diff)) return null;
  const where = (pageId: string | null, blockId: string | null) => {
    if (!pageId) return t(D.inSite);
    const title = pageTitle(t, titleOfPage(pageId));
    const block = blockId && lookup ? lookup(pageId, blockId) : null;
    return block ? `${title} › ${blockLabel(t, block)}` : title;
  };
  const translations = w.translations.filter((x) => x.missing > 0 || (x.outdated ?? 0) > 0);
  return (
    <div className="flex flex-col gap-4" data-testid="diff-warnings">
      <WarningsLead />
      {w.links.length ? (
        <DiffSection icon={Link2Off} tone="warning" title={t(D.links, { count: w.links.length })}>
          <ul className="flex flex-col gap-1 text-sm">
            {w.links.map((l, i) => (
              <li key={`${l.pageId}:${l.blockId}:${l.path}:${i}`}>
                <FixLink
                  target={l.pageId ? paths.page(l.pageId, l.blockId) : paths.navigation}
                  onNavigate={onNavigate}
                >
                  {t(D.linkTo, {
                    where: where(l.pageId, l.blockId),
                    target: titleOfPage(l.target) ?? t(D.missingPage),
                  })}
                </FixLink>
              </li>
            ))}
          </ul>
        </DiffSection>
      ) : null}
      {w.forms.length ? (
        <DiffSection
          icon={AlertTriangle}
          tone="warning"
          title={t(D.forms, { count: w.forms.length })}
        >
          <ul className="flex flex-col gap-1 text-sm">
            {w.forms.map((x) => (
              <li key={`${x.pageId}:${x.blockId}`} className="flex flex-wrap items-center gap-3">
                <span>
                  {t(D.formIn, {
                    form: formName(x.formId) ?? t(D.unknownForm),
                    where: where(x.pageId, x.blockId),
                  })}
                </span>
                {formName(x.formId) ? (
                  <FixLink target={paths.form(x.formId)} onNavigate={onNavigate}>
                    {t(D.publishForm)}
                  </FixLink>
                ) : (
                  <FixLink target={paths.page(x.pageId, x.blockId)} onNavigate={onNavigate}>
                    {t(D.open)}
                  </FixLink>
                )}
              </li>
            ))}
          </ul>
        </DiffSection>
      ) : null}
      {w.contrast.length ? (
        <ContrastWarnings contrast={w.contrast} target={paths.theme} onNavigate={onNavigate} />
      ) : null}
      {w.privacy ? (
        <DiffSection icon={Cookie} tone="warning" title={t(D.privacy)}>
          <span className="text-sm">
            <FixLink target={paths.tracking} onNavigate={onNavigate}>
              {t(D.privacyFix)}
            </FixLink>
          </span>
        </DiffSection>
      ) : null}
      {w.scheduled.length ? (
        <DiffSection
          icon={CalendarClock}
          tone="warning"
          title={t(D.scheduled, { count: w.scheduled.length })}
        >
          <ul className="flex flex-col gap-1 text-sm">
            {w.scheduled.map((p) => (
              <li key={p.id}>
                <FixLink target={paths.page(p.id)} onNavigate={onNavigate}>
                  {t(D.scheduledAt, {
                    title: pageTitle(t, p.title),
                    when: f.dateTime(p.publishedAt, ctx.timeZone),
                  })}
                </FixLink>
              </li>
            ))}
          </ul>
        </DiffSection>
      ) : null}
      {translations.length ? (
        <TranslationWarnings
          translations={translations}
          target={paths.translations}
          onNavigate={onNavigate}
        />
      ) : null}
    </div>
  );
}
