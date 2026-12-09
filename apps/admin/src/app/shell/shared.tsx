/**
 * What the app screens share: the widgets' field context (the content locale, what the role may
 * change, the query widget's count), the header of a screen, the content locale with what is left
 * to translate (a menu in the phone's bar, or a bar in the header where the phone has no column of
 * its own), and the two columns of a form with the phone preview beside it.
 * The screens, the navigation and the design show the phone in the same column under the same
 * header, so it stays where it is from one to the next.
 */
import type { MessageDescriptor } from "@openodeon/i18n";
import type { DataQuery } from "@openodeon/schema";
import { Badge, Select } from "@openodeon/ui";
import { useContext, useMemo, type ReactNode } from "react";
import { useEventCtx } from "../../content/context.tsx";
import { useReadyEngine } from "../../editor/preview/context.tsx";
import { useContentLocale } from "../../editor/state.tsx";
import { EditorFieldProvider, type EditorFieldContext } from "../../editor/widgets/context.ts";
import { F, LocaleSwitcher } from "../../forms/schema-form.tsx";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import {
  HeaderEndSlotContext,
  PageHeader,
  TopBarActions,
  useDocumentTitle,
  useFillViewport,
  useWideMain,
} from "../../shell/page.tsx";
import { useMediaQuery } from "../../shell/sidebar.ts";
import { missingIn } from "../../site/settings/shared.tsx";
import { OpenInGo } from "../preview/open-in-go.tsx";
import { PhonePreview } from "../preview/phone.tsx";
import { useAppAccess } from "./access.ts";
import { AppOutdatedScope } from "./outdated.tsx";

export function useAppFieldContext(): EditorFieldContext {
  const ctx = useEventCtx();
  const access = useAppAccess();
  const [locale] = useContentLocale();
  const engine = useReadyEngine();
  return useMemo<EditorFieldContext>(
    () => ({
      locales: ctx.locales,
      defaultLocale: ctx.defaultLocale,
      locale,
      access,
      surface: "app",
      ...(engine?.count ? { count: (q: DataQuery) => engine.count!(locale, q) } : {}),
    }),
    [ctx.locales, ctx.defaultLocale, locale, access, engine],
  );
}

/** The field context of the app document's forms, with its outdated translations marked. */
export function AppFieldProvider({ children }: { children: ReactNode }) {
  return (
    <EditorFieldProvider value={useAppFieldContext()}>
      <AppOutdatedScope>{children}</AppOutdatedScope>
    </EditorFieldProvider>
  );
}

/** The content locale the forms edit and the phone shows, with the texts left to translate in each. */
export function AppLocaleBar({ texts }: { texts: readonly unknown[] }) {
  const ctx = useEventCtx();
  const [locale, setLocale] = useContentLocale();
  if (ctx.locales.length < 2) return null;
  return (
    <LocaleSwitcher
      locales={ctx.locales}
      value={locale}
      onChange={setLocale}
      missing={(l) => missingIn(texts, l, ctx.defaultLocale)}
    />
  );
}

/**
 * The content locale as one compact menu, for the phone's bar: each locale with the texts left to
 * translate in it, and their total beside the menu.
 */
export function AppLocaleMenu({ texts }: { texts: readonly unknown[] }) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ctx = useEventCtx();
  const [locale, setLocale] = useContentLocale();
  if (ctx.locales.length < 2) return null;
  const missing = (l: string) => missingIn(texts, l, ctx.defaultLocale);
  const total = ctx.locales.reduce((n, l) => n + missing(l), 0);
  return (
    <span className="ms-auto flex min-w-0 items-center gap-1.5">
      <Select
        value={locale}
        onChange={(e) => setLocale(e.target.value)}
        className="h-8 w-auto max-w-32 min-w-0"
        aria-label={t(F.localeSwitcher)}
      >
        {ctx.locales.map((l) => {
          const n = missing(l);
          return (
            <option key={l} value={l}>
              {languageName(l, ui) + (n ? ` · ${t(F.missingCount, { count: n })}` : "")}
            </option>
          );
        })}
      </Select>
      {total ? (
        <Badge tone="warning" aria-hidden="true" className="px-1.5 py-0">
          {total}
        </Badge>
      ) : null}
    </span>
  );
}

/** Whether the phone has its column beside the form (`WITH_PHONE`, from `lg`). */
export function usePhoneBeside(): boolean {
  return useMediaQuery("(min-width: 64rem)", true);
}

/**
 * The header of an app screen that shows the phone: its title in the shell's top bar
 * (`PageHeader`, an `<h2>` with the id `site-screen-title` under the app header's `<h1>`), and
 * "Open on a phone" among the screen's actions there (`TopBarActions`). The content locale is a
 * menu in the phone's bar, so the screen starts with its content. `locale` puts the locale bar
 * here, where the phone has no column of its own; so does a page without a shell, whose phone
 * keeps "Open on a phone" in its bar.
 */
export function AppScreenHeader({
  title,
  texts,
  locale,
}: {
  title: MessageDescriptor;
  /** The translatable texts of the screen, for the locale bar's counts. */
  texts: readonly unknown[];
  /** Whether the content locale bar is shown here, not in the phone's bar. */
  locale: boolean;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const inShell = useContext(HeaderEndSlotContext) !== undefined;
  useDocumentTitle(t(title));
  return (
    <>
      <PageHeader heading="h2" title={<span id="site-screen-title">{t(title)}</span>} />
      {inShell ? (
        <TopBarActions>
          <OpenInGo />
        </TopBarActions>
      ) : null}
      {(locale || !inShell) && ctx.locales.length > 1 ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <AppLocaleBar texts={texts} />
        </div>
      ) : null}
    </>
  );
}

/** What a screen is for, at the top of its form. */
export function AppScreenIntro({ children }: { children: ReactNode }) {
  return <p className="max-w-prose text-sm text-muted-foreground">{children}</p>;
}

/**
 * The two columns of a form with the phone: stacked on narrow screens, side by side from `lg`,
 * where the form takes the room the phone leaves and each column scrolls by itself. The phone's
 * column is `PHONE_COLUMN`, as in the screens editor.
 */
export const WITH_PHONE =
  "grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_22rem]";

export const WITH_PHONE_FORM =
  "flex min-w-0 flex-col gap-5 lg:relative lg:-mx-1 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:px-1 lg:pb-1";

/**
 * The ref of the `WITH_PHONE` element. Side by side, the two columns end at the bottom of the
 * window: the form and the phone scroll, the page does not.
 */
export function useWithPhone() {
  return useFillViewport<HTMLDivElement>({ enabled: usePhoneBeside() });
}

/**
 * The phone beside a form: it shows the screen tapped in it, the home screen at first. `texts`
 * puts the content locale menu in its bar, with the texts left to translate in each locale.
 */
export function PhoneColumn({ texts }: { texts?: readonly unknown[] }) {
  useWideMain();
  return (
    <PhonePreview
      screenId={null}
      locale={texts ? <AppLocaleMenu texts={texts} /> : undefined}
      className="h-[calc(100dvh-5.5rem)] min-h-[32rem] lg:h-full lg:min-h-0"
    />
  );
}
