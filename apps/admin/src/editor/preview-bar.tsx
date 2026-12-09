/**
 * The controls of a live preview, the same for the website's frame and the app's phone: the moment
 * previewed and the content locale, in one slim bar above the frame, so nothing sits over the page
 * being edited. A preview leaves out the ones it has no use for, and a venue's has no moment to
 * choose: it is always open. A preview adds its own controls at the start
 * (the device widths, the page shown) and at the end (open on a phone), and leaves the locale out
 * where the screen around it already offers it (the app's screens, in their header).
 */
import { msg } from "@openodeon/i18n";
import type { Moment } from "@openodeon/schema";
import { Select, cn } from "@openodeon/ui";
import type { ReactNode } from "react";
import { isVenue, useEventCtx } from "../content/context.tsx";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import type { MomentChoice } from "./preview/engine.ts";
import { useContentLocale, usePreviewControls } from "./state.tsx";
import { DATED_MOMENTS } from "./status.ts";

export const PB = {
  moment: msg("admin.site.preview.moment", "Moment"),
  momentAuto: msg("admin.site.preview.moment.auto", "Now ({moment})"),
  before: msg("admin.site.preview.moment.before", "Before the edition"),
  during: msg("admin.site.preview.moment.during", "During the edition"),
  after: msg("admin.site.preview.moment.after", "After the edition"),
  open: msg("admin.site.preview.moment.open", "Open"),
  language: msg("admin.site.preview.language", "Language"),
  rendering: msg("admin.site.preview.rendering", "Updating the preview"),
};

export function PreviewBar({
  label,
  shownMoment,
  busy = false,
  moment: withMoment = true,
  language = true,
  start,
  end,
  className,
}: {
  /** The toolbar's accessible name: the preview it controls. */
  label: string;
  /** The moment the last render showed, named in the automatic choice; null before the first. */
  shownMoment: Moment | null;
  /** A render is on its way: said politely. */
  busy?: boolean;
  /** Whether the bar offers the moment. */
  moment?: boolean;
  /** Whether the bar offers the content locale. */
  language?: boolean;
  start?: ReactNode;
  end?: ReactNode;
  className?: string;
}) {
  const t = useT();
  const { locale: uiLocale } = useI18n();
  const ctx = useEventCtx();
  const [locale, setLocale] = useContentLocale();
  const { moment, setMoment } = usePreviewControls();
  const momentLabel = (m: Moment) => t(PB[m]);
  return (
    <div
      role="toolbar"
      aria-label={label}
      className={cn("flex shrink-0 flex-wrap items-center gap-1.5", className)}
    >
      {start}
      {withMoment && !isVenue(ctx.event) ? (
        <Select
          value={moment}
          onChange={(e) => setMoment(e.target.value as MomentChoice)}
          // Shrinks before the bar wraps in a narrow pane.
          className="h-8 max-w-56 min-w-0 flex-[1_1_8rem]"
          aria-label={t(PB.moment)}
        >
          <option value="auto">
            {t(PB.momentAuto, {
              moment: shownMoment && moment === "auto" ? momentLabel(shownMoment) : "…",
            })}
          </option>
          {DATED_MOMENTS.map((m) => (
            <option key={m} value={m}>
              {momentLabel(m)}
            </option>
          ))}
        </Select>
      ) : null}
      {language && ctx.locales.length > 1 ? (
        <Select
          value={locale}
          onChange={(e) => setLocale(e.target.value)}
          className="h-8 w-auto max-w-full"
          aria-label={t(PB.language)}
        >
          {ctx.locales.map((l) => (
            <option key={l} value={l}>
              {languageName(l, uiLocale)}
            </option>
          ))}
        </Select>
      ) : null}
      {end}
      <span role="status" aria-live="polite" className="sr-only">
        {busy ? t(PB.rendering) : ""}
      </span>
    </div>
  );
}
