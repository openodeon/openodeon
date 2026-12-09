/**
 * The live preview beside the theme and navigation forms: the home page by default, any
 * other page through the switcher. Everything a form changes is in the draft, so the frame follows
 * each edit before it is saved.
 */
import { msg } from "@openodeon/i18n";
import { EmptyState, Select } from "@openodeon/ui";
import { useEffect, useState } from "react";
import { useEventCtx } from "../../content/context.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { useFillViewport, useWideMain } from "../../shell/page.tsx";
import { usePagesDraft } from "../draft/context.tsx";
import { PreviewPane } from "../preview/pane.tsx";
import { useSiteOrNull } from "../editor/site-doc.ts";
import { pageTitle } from "./shared.tsx";

const PC = {
  page: msg("admin.site.settings.preview.page", "Page shown"),
  home: msg("admin.site.settings.preview.home", "{title} (home page)"),
  noPages: msg("admin.site.settings.preview.no_pages", "Add a page to see the preview."),
};

export function PreviewColumn() {
  const t = useT();
  const ctx = useEventCtx();
  const site = useSiteOrNull();
  const pages = usePagesDraft();
  const home = typeof site?.homePageId === "string" ? site.homePageId : null;
  const [chosen, setChosen] = useState<string | null>(null);
  // The preview reads better the wider it is: the screen takes the window's width.
  useWideMain();
  const shown =
    (chosen && pages.some((p) => p.id === chosen) ? chosen : null) ??
    (home && pages.some((p) => p.id === home) ? home : null) ??
    pages[0]?.id ??
    null;
  if (!shown)
    return (
      <div className="min-w-0 flex-1">
        <EmptyState title={t(PC.noPages)} />
      </div>
    );
  return (
    <PreviewPane
      pageId={shown}
      // Stacked under the form, the pane is one window tall; beside it, the column's height.
      className="h-[calc(100dvh-5.5rem)] min-h-[28rem] flex-none xl:h-full xl:min-h-0"
      toolbar={
        pages.length > 1 ? (
          <Select
            value={shown}
            onChange={(e) => setChosen(e.target.value)}
            className="h-8 w-auto max-w-56"
            aria-label={t(PC.page)}
            data-content
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === home
                  ? t(PC.home, { title: pageTitle(t, p, ctx.locales) })
                  : pageTitle(t, p, ctx.locales)}
              </option>
            ))}
          </Select>
        ) : null
      }
    />
  );
}

/**
 * The two columns of a form with the preview: stacked on narrow screens. The form keeps 20 to 24
 * rem, so at a laptop's width the preview gets the rest and shows the widest device that fits.
 */
export const WITH_PREVIEW =
  "grid gap-6 xl:grid-cols-[minmax(20rem,24rem)_minmax(0,1fr)] xl:grid-rows-[minmax(0,1fr)]";

/** The form's column: beside the preview it scrolls by itself (the padding keeps focus rings). */
export const WITH_PREVIEW_FORM =
  "flex min-w-0 flex-col gap-5 xl:relative xl:-mx-1 xl:min-h-0 xl:overflow-y-auto xl:overscroll-contain xl:px-1 xl:pb-1";

/** The width from which the form and the preview sit side by side (Tailwind's `xl`). */
const SIDE_BY_SIDE = "(min-width: 80rem)";

/**
 * The ref of the `WITH_PREVIEW` element. Side by side, the two columns end at the bottom of the
 * window: the form and the frame scroll, the page does not.
 */
export function useWithPreview() {
  const [beside, setBeside] = useState(
    () => typeof matchMedia === "function" && matchMedia(SIDE_BY_SIDE).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(SIDE_BY_SIDE);
    const onChange = () => setBeside(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return useFillViewport<HTMLDivElement>({ enabled: beside });
}
