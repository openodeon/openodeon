/**
 * An app diff (`app.diff`) in plain words, with the site diff's parts (`site/publish/
 * diff.tsx`): screens added, removed and changed with their blocks, the parts of the document,
 * app texts, and the warnings (contrast, missing translations), each linking to where
 * to fix it. Used by the publish dialog, the versions screen and the rollback confirmation.
 */
import { msg } from "@openodeon/i18n";
import { App, fieldMeta, type StoredBlock } from "@openodeon/schema";
import type { AppDiff } from "@openodeon/sdk";
import { Badge } from "@openodeon/ui";
import { AlertTriangle, Contrast, FileMinus, FilePen, FilePlus, Languages } from "lucide-react";
import type { z } from "zod";
import { useEventCtx } from "../../content/context.tsx";
import { useLabel } from "../../forms/widget.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT, type T } from "../../i18n/i18n.tsx";
import { blockLabel, D, DiffSection, FixLink, THEME_COLORS } from "../../site/publish/diff.tsx";
import { appPartPath, useAppPaths } from "../shell/paths.ts";

export const AD = {
  nothing: msg(
    "admin.app.publish.diff.nothing",
    "Nothing changed since the live version: publishing would write no new version.",
  ),
  first: msg(
    "admin.app.publish.diff.first",
    "This is the first version of the app: phones get it instead of the default app.",
  ),
  screens: msg("admin.app.publish.diff.screens", "Screens"),
  added: msg("admin.app.publish.diff.added", "New screen"),
  removed: msg("admin.app.publish.diff.removed", "Taken out of the app"),
  changed: msg("admin.app.publish.diff.changed", "Changed"),
  untitled: msg("admin.app.publish.diff.untitled", "Untitled screen"),
  title: msg("admin.app.publish.diff.title", "Title changed"),
  parts: msg("admin.app.publish.diff.parts", "App settings"),
  strings: msg("admin.app.publish.diff.strings", "App texts"),
  summaryAdded: msg(
    "admin.app.publish.summary.added",
    "{count, plural, one {# screen added} other {# screens added}}",
  ),
  summaryRemoved: msg(
    "admin.app.publish.summary.removed",
    "{count, plural, one {# screen removed} other {# screens removed}}",
  ),
  summaryChanged: msg(
    "admin.app.publish.summary.changed",
    "{count, plural, one {# screen changed} other {# screens changed}}",
  ),
  summaryStrings: msg(
    "admin.app.publish.summary.strings",
    "{count, plural, one {# app text} other {# app texts}}",
  ),
};

const APP_SHAPE = App.schema.shape as unknown as Record<string, z.ZodType>;

/** A part of the app document by its label in the schema: `Tab bar`, `Theme`, ... */
export function appPartLabel(t: T, part: string): string {
  const s = APP_SHAPE[part];
  const l = s ? fieldMeta(s)?.label : undefined;
  return l ? t(l) : part;
}

/** Finds a block by screen and id, to name it: the draft's, when the screen has one. */
export type ScreenBlockLookup = (screenId: string, blockId: string) => StoredBlock | null;

/** One line of counts for a stored diff (the versions list). */
export function appDiffSummary(t: T, diff: Partial<AppDiff> | null | undefined, first = false) {
  if (!diff?.screens) return "";
  const { added = [], removed = [], changed = [] } = diff.screens;
  const parts: string[] = [];
  if (added.length && !first) parts.push(t(AD.summaryAdded, { count: added.length }));
  if (removed.length) parts.push(t(AD.summaryRemoved, { count: removed.length }));
  if (changed.length) parts.push(t(AD.summaryChanged, { count: changed.length }));
  if (diff.app?.length && !first) parts.push(diff.app.map((p) => appPartLabel(t, p)).join(", "));
  if (diff.strings?.length) parts.push(t(AD.summaryStrings, { count: diff.strings.length }));
  return parts.join(" · ");
}

export function appDiffIsEmpty(diff: AppDiff): boolean {
  const s = diff.screens;
  return (
    !s.added.length &&
    !s.removed.length &&
    !s.changed.length &&
    !diff.app.length &&
    !diff.strings.length
  );
}

const screenTitle = (t: T, title: string | null) => title || t(AD.untitled);

/** What goes live: screens, app settings and app texts. */
export function AppDiffChanges({
  diff,
  lookup,
  onNavigate,
  firstVersion,
}: {
  diff: AppDiff;
  lookup?: ScreenBlockLookup;
  onNavigate?: () => void;
  firstVersion?: boolean;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const paths = useAppPaths();
  const names = (screenId: string, ids: string[]) => {
    const known = ids.map((id) => (lookup ? lookup(screenId, id) : null));
    const named = known.filter((b): b is StoredBlock => b !== null).map((b) => blockLabel(t, b));
    const unknown = known.length - named.length;
    return [...named, ...(unknown ? [t(D.unknownBlocks, { count: unknown })] : [])].join(", ");
  };
  if (appDiffIsEmpty(diff)) return <p className="text-sm text-muted-foreground">{t(AD.nothing)}</p>;
  const { added, removed, changed } = diff.screens;
  const stringLocales = [...new Set(diff.strings.map((s) => s.locale))];
  return (
    <div className="flex flex-col gap-4">
      {firstVersion ? <p className="text-sm text-muted-foreground">{t(AD.first)}</p> : null}
      {added.length || removed.length || changed.length ? (
        <DiffSection icon={FilePen} title={t(AD.screens)} testId="diff-screens">
          <ul className="flex flex-col divide-y rounded-md border text-sm">
            {added.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <FilePlus className="size-4 text-success" aria-hidden="true" />
                <Badge tone="success">{t(AD.added)}</Badge>
                <FixLink target={paths.screen(s.id)} onNavigate={onNavigate}>
                  <bdi>{screenTitle(t, s.title)}</bdi>
                </FixLink>
              </li>
            ))}
            {removed.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <FileMinus className="size-4 text-destructive" aria-hidden="true" />
                <Badge tone="danger">{t(AD.removed)}</Badge>
                <bdi className="font-medium">{screenTitle(t, s.title)}</bdi>
              </li>
            ))}
            {changed.map((s) => {
              const b = s.blocks;
              const lines = [
                s.fields.includes("title") ? t(AD.title) : null,
                b.added.length ? t(D.blocksAdded, { names: names(s.id, b.added) }) : null,
                b.changed.length ? t(D.blocksChanged, { names: names(s.id, b.changed) }) : null,
                b.moved.length ? t(D.blocksMoved, { names: names(s.id, b.moved) }) : null,
                b.removed.length ? t(D.blocksRemoved, { count: b.removed.length }) : null,
              ].filter((x): x is string => x !== null);
              return (
                <li key={s.id} className="flex flex-col gap-1 px-3 py-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <FilePen className="size-4 text-muted-foreground" aria-hidden="true" />
                    <Badge tone="neutral">{t(AD.changed)}</Badge>
                    <FixLink target={paths.screen(s.id)} onNavigate={onNavigate}>
                      <bdi>{screenTitle(t, s.title)}</bdi>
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
            })}
          </ul>
        </DiffSection>
      ) : null}
      {diff.app.length && !firstVersion ? (
        <DiffSection icon={FilePen} title={t(AD.parts)} testId="diff-app">
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {diff.app.map((part) => (
              <li key={part}>
                <FixLink target={appPartPath(paths, part)} onNavigate={onNavigate}>
                  {appPartLabel(t, part)}
                </FixLink>
              </li>
            ))}
          </ul>
        </DiffSection>
      ) : null}
      {diff.strings.length ? (
        <DiffSection icon={Languages} title={t(AD.strings)} testId="diff-strings">
          <ul className="flex flex-col gap-1 text-sm">
            {stringLocales.map((l) => (
              <li key={l}>
                {t(D.stringsCount, {
                  language: languageName(l, ui),
                  count: diff.strings.filter((s) => s.locale === l).length,
                })}
              </li>
            ))}
          </ul>
          <span className="text-sm">
            <FixLink target={paths.strings} onNavigate={onNavigate}>
              {t(D.open)}
            </FixLink>
          </span>
        </DiffSection>
      ) : null}
    </div>
  );
}

/** The warnings: contrast and missing translations. A publish goes through. */
export function AppDiffWarnings({ diff, onNavigate }: { diff: AppDiff; onNavigate?: () => void }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const { locale: ui } = useI18n();
  const label = useLabel();
  const paths = useAppPaths();
  const w = diff.warnings;
  const translations = w.translations.filter((x) => x.missing > 0);
  if (!w.contrast.length && !translations.length) return null;
  const color = (k: string) => (THEME_COLORS[k] ? label(THEME_COLORS[k]) : k);
  return (
    <div className="flex flex-col gap-4" data-testid="diff-warnings">
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
        <span>
          <span className="font-semibold text-foreground">{t(D.warnings)}.</span>{" "}
          {t(D.warningsHint)}
        </span>
      </p>
      {w.contrast.length ? (
        <DiffSection
          icon={Contrast}
          tone="warning"
          title={t(D.contrast, { count: w.contrast.length })}
        >
          <ul className="flex flex-col gap-1 text-sm">
            {w.contrast.map((c) => (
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
            <FixLink target={paths.theme} onNavigate={onNavigate}>
              {t(D.fixColors)}
            </FixLink>
          </span>
        </DiffSection>
      ) : null}
      {translations.length ? (
        <DiffSection icon={Languages} tone="warning" title={t(D.translations)}>
          <p className="text-xs text-muted-foreground">
            {t(D.translationsHint, { language: languageName(ctx.defaultLocale, ui) })}
          </p>
          <ul className="flex flex-col gap-1 text-sm" data-testid="diff-translations">
            {translations.map((x) => (
              <li key={x.locale} className="flex flex-wrap items-center gap-3">
                <span className="font-medium">{languageName(x.locale, ui)}</span>
                <span className="text-muted-foreground">
                  {t(D.translationCounts, { missing: x.missing, outdated: 0 })}
                </span>
                <FixLink target={paths.screens} onNavigate={onNavigate}>
                  {t(D.translate)}
                </FixLink>
              </li>
            ))}
          </ul>
        </DiffSection>
      ) : null}
    </div>
  );
}
