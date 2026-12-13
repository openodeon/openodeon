/**
 * The phone preview of the app: the app draft compiled in the browser as an app snapshot
 * for the chosen locale and moment, and one of its screens drawn in the sandboxed frame by the app
 * screen renderer (`@openodeon/renderer-web/app`), which lays blocks out as the iPhone app does.
 * Over the frame the admin draws what the iPhone app's shell draws (`AppShellView.swift`), in the
 * app's palette and fonts: the status bar, the title bar (the event's name and its edition on the
 * home tab, a tab's title at the leading edge, a pushed screen's centred with the way back) with
 * its buttons on glass, clear over a hero's picture until that has scrolled away, the floating tab
 * bar with the More tab, and the More list with My tickets, its promo (the `more` slot, drawn by
 * the engine with the screen's seed), the favorites and the settings. The screen fills the phone
 * and scrolls under the bars, as in the app. The search and favorites screens, and their promos,
 * are the app's own and are not drawn. Icons are Lucide's, the nearest to the system's.
 *
 * It follows the app's layout and is not the app: the browser draws it. The bar over it is one
 * line: the moment, while the home screen shows (blocks show by the moment there only), and the
 * content locale's control when the screen around it gives one (`locale`). "Open on a phone", the
 * draft in openodeon Go, is in the shell's top bar (`AppScreenHeader`); without a shell it ends
 * the bar.
 *
 * Selecting a block elsewhere scrolls to it and outlines it; a click in a block selects it. A tap
 * on a tab opens that screen, and so does a link to a screen; a pick on a screen (a schedule's
 * day) draws it again with that pick.
 */
import { msg } from "@openodeon/i18n";
import type { AppBarItem, AppMorePromo, AppScreenLayout } from "@openodeon/renderer-web/app";
import { APP_SCREEN_PATH, type PreviewTarget } from "@openodeon/renderer-web/preview-messages";
import {
  APP_SHELL_COLORS,
  type Moment,
  type ThemeColorKey,
  type ThemeFont,
  type ThemeForegrounds,
  themeForegrounds,
} from "@openodeon/schema";
import { Alert, Button, Spinner, cn } from "@openodeon/ui";
import {
  ChevronLeft,
  ChevronRight,
  Columns3,
  Heart,
  List,
  Search,
  Settings,
  Ticket,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { APP_TEXT, appTranslator } from "../../editor/preview/app-strings.ts";
import { usePreviewEngine, type Engine } from "../../editor/preview/context.tsx";
import type { AppRenderOutcome } from "../../editor/preview/engine.ts";
import { PreviewBar } from "../../editor/preview-bar.tsx";
import { useLatest } from "../../shell/latest.ts";
import { HeaderEndSlotContext } from "../../shell/page.tsx";
import { LivePreview } from "../../editor/preview/live-preview.ts";
import { sameSelection, useContentLocale, useEditorStateStore } from "../../editor/state.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { PV } from "../../site/preview/pane.tsx";
import {
  FontFaces,
  OwnFontFace,
  ownFontFamily,
  previewFamily,
} from "../../site/settings/theme.tsx";
import { useAppStore } from "../draft/context.tsx";
import { appIcon } from "../icons.ts";
import { useAppControls } from "../operations/controls.ts";
import { usePhoneState, type PhoneView } from "../shell/phone-state.tsx";
import { OpenInGo } from "./open-in-go.tsx";

export const PH = {
  region: msg("admin.app.preview.region", "Phone preview"),
  frame: msg("admin.app.preview.frame", "Preview of the app screen"),
  settingsRow: msg(
    "admin.app.preview.own_row",
    "A screen of the app itself, not of this document.",
  ),
  tabs: msg("admin.app.preview.tabs", "Tab bar"),
  noScreen: msg("admin.app.preview.no_screen", "This screen is not in the app any more."),
  failed: msg(
    "admin.app.preview.failed",
    "The app could not be compiled in this tab ({code}). Editing and saving still work.",
  ),
  maintenance: msg(
    "admin.app.preview.maintenance",
    "Maintenance mode is on: phones show its message instead of the app.",
  ),
  killed: msg(
    "admin.app.preview.killed",
    "{count, plural, one {# block type is switched off} other {# block types are switched off}}: its blocks are left out here as on phones.",
  ),
};

/**
 * The phone's logical size, in CSS pixels: an iPhone 16, as wide as the app's golden images. The
 * status bar holds the island, the title bar is the app's one line, and `tabs` is what the
 * floating tab bar and the home indicator keep of the bottom.
 */
const PHONE = { width: 393, height: 852, status: 54, title: 44, tabs: 83 } as const;

/** What the bars cover of the screen: the frame's document keeps clear of it. */
const INSETS = { top: PHONE.status + PHONE.title, bottom: PHONE.tabs } as const;

/** How far a screen scrolls before the bar over its hero turns solid (`heroScrolledAway`). */
const HERO_SCROLLED_AWAY = 240;

/** A floating control of the system's: glass over what scrolls under it. */
const GLASS: CSSProperties = {
  background: "color-mix(in srgb, var(--ph-bg) 62%, transparent)",
  WebkitBackdropFilter: "blur(18px) saturate(1.7)",
  backdropFilter: "blur(18px) saturate(1.7)",
  boxShadow:
    "inset 0 0 0 1px color-mix(in srgb, #fff 38%, transparent), 0 0 0 0.5px color-mix(in srgb, var(--ph-text) 12%, transparent), 0 6px 18px rgb(0 0 0 / 0.1)",
};

/** The shell's foregrounds, for the frame before an app snapshot has compiled. */
const SHELL_FOREGROUNDS = themeForegrounds(APP_SHELL_COLORS);

/** What the phone draws around the frame, from the last app snapshot compiled. */
interface Chrome {
  title: string;
  colors: Record<ThemeColorKey, string>;
  /** The primary as a label (a tab, the way back) and as an icon alone, readable on the bars. */
  foregrounds: ThemeForegrounds;
  dark: boolean;
  /** Corner radius of the More list's cards, and the scale of its spacing. */
  radius: number;
  density: number;
  /** The theme's families, and the system font where it names none. */
  fonts: {
    display?: ThemeFont | undefined;
    body?: ThemeFont | undefined;
    /** The address of a role's own font file, which wins over its family. */
    displayFile?: string | undefined;
    bodyFile?: string | undefined;
    system: string;
  };
  /** The event's name and its edition's, which the home tab's bar shows. */
  eventName: string;
  editionName: string;
  /** The event sells tickets: the app offers My tickets. */
  sells: boolean;
  layout: AppScreenLayout;
  /** The buttons the screen itself puts in the bar: a schedule's favorites and its view. */
  bar: AppBarItem[];
  tabs: { id: string; screenId: string; label: string; icon: string }[];
  more: { id: string; screenId: string; label: string; icon: string }[];
  homeScreenId: string;
  screens: string[];
  moment: Moment;
  /** The screen opens on a hero: its title is centred, as the system draws a plain one. */
  heroFirst: boolean;
  /** The promo above the More list's first row. */
  morePromo: AppMorePromo | null;
  /** The app's own words for its bars, in the preview's locale. */
  words: {
    more: string;
    back: string;
    search: string;
    settings: string;
    favorites: string;
    tickets: string;
  };
}

function chromeOf(outcome: AppRenderOutcome, locale: string): Chrome {
  const app = outcome.app.app!;
  const nav = app.navigation;
  const t = appTranslator(locale, outcome.app.strings).t;
  return {
    title: outcome.screen?.title ?? "",
    colors: outcome.tokens.colors,
    foregrounds: outcome.tokens.foregrounds,
    dark: outcome.tokens.dark,
    radius: outcome.tokens.radius,
    density: outcome.tokens.density,
    fonts: {
      display: app.theme.fonts?.display,
      body: app.theme.fonts?.body,
      displayFile: outcome.fontFiles.display?.url,
      bodyFile: outcome.fontFiles.body?.url,
      system: outcome.tokens.fontFamily,
    },
    eventName: outcome.app.event.name ?? "",
    editionName: outcome.app.event.editionName ?? "",
    sells: !!outcome.app.event.ticketsUrl,
    layout: outcome.layout,
    bar: outcome.bar,
    tabs: nav.tabs,
    more: nav.more,
    homeScreenId: app.homeScreenId,
    screens: outcome.app.screens.map((s) => s.id),
    moment: outcome.moment,
    heroFirst: outcome.heroFirst,
    morePromo: outcome.morePromo,
    words: {
      more: t(APP_TEXT.more),
      back: t(APP_TEXT.back),
      search: t(APP_TEXT.search),
      settings: t(APP_TEXT.settings),
      favorites: t(APP_TEXT.favorites),
      tickets: t(APP_TEXT.tickets),
    },
  };
}

export interface PhonePreviewProps {
  /** The screen shown; null shows the phone's own view (a tapped tab, else the home screen). */
  screenId: string | null;
  /** A tab or a More entry was tapped. Without it the phone opens the screen itself. */
  onOpenScreen?(screenId: string): void;
  /** Called after each render: the blocks that rendered nothing, the moment. */
  onRendered?(outcome: AppRenderOutcome): void;
  /** Escape that nothing in the frame used. */
  onEscape?(): void;
  /** The content locale's control, at the end of the bar under a shell. */
  locale?: ReactNode;
  className?: string;
}

export function PhonePreview(props: PhonePreviewProps) {
  const t = useT();
  const { state, retry, retain } = usePreviewEngine();
  useEffect(() => retain(), [retain]);
  const engine = state.status === "ready" ? state.engine : null;
  return (
    <section
      aria-label={t(PH.region)}
      className={cn("flex min-h-0 min-w-0 flex-col gap-2", props.className)}
      data-testid="app-phone-preview"
    >
      {state.status === "failed" ? (
        <Alert
          tone="warning"
          title={t(state.reason === "chunk" ? PV.chunkTitle : PV.wasmTitle)}
          action={
            <Button size="sm" variant="outline" onClick={retry}>
              {t(PV.retry)}
            </Button>
          }
        >
          {state.reason === "wasm" ? t(PV.wasmBody) : errorMessage(t, state.error)}
        </Alert>
      ) : engine ? (
        <Phone engine={engine} {...props} />
      ) : (
        <div className="flex flex-1 items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
          <Spinner />
          {t(PV.loading)}
        </div>
      )}
    </section>
  );
}

function Phone({
  engine,
  screenId,
  onOpenScreen,
  onRendered,
  onEscape,
  locale: localeControl,
}: PhonePreviewProps & { engine: Engine }) {
  const t = useT();
  const end = useContext(HeaderEndSlotContext);
  const store = useAppStore();
  const editor = useEditorStateStore();
  const [locale] = useContentLocale();
  const phone = usePhoneState();
  const controls = useAppControls().data;
  const [frameKey, setFrameKey] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  const [chrome, setChrome] = useState<Chrome | null>(null);
  // The screen in the frame has scrolled its hero's picture away from under the bar.
  const [heroAway, setHeroAway] = useState(false);

  // What the phone shows: the screen the editor names, else the tab tapped, else home.
  const app = store.app();
  const own: PhoneView = phone.view ?? { screenId: app?.homeScreenId ?? "" };
  // Over a screen the editor names, the More list is the phone's own: it covers that screen until
  // an entry or a tab is tapped, or the editor names another screen.
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => setListOpen(false), [screenId]);
  const shownScreen = screenId ?? ("screenId" in own ? own.screenId : null);
  const showingMore = screenId ? listOpen : "more" in own;
  const open = (id: string) => {
    setListOpen(false);
    if (onOpenScreen) onOpenScreen(id);
    else phone.setView({ screenId: id });
  };
  const openMore = () => (screenId ? setListOpen(true) : phone.setView({ more: true }));
  // What was picked on each screen in the frame (a schedule's day, its view), kept while the
  // phone is on screen.
  const [picks, setPicks] = useState<Record<string, string>>({});
  const pick = shownScreen ? (picks[shownScreen] ?? "") : "";

  const latest = useLatest({ shownScreen, controls, onRendered, pick, open });

  const render = useCallback(async (): Promise<string | null> => {
    const doc = store.app();
    if (!doc || !engine.renderApp) return null;
    const { locale: l, moment: m } = editor.get();
    const cur = latest.current;
    let outcome: AppRenderOutcome;
    try {
      outcome = await engine.renderApp({
        app: doc as never,
        ...(cur.controls
          ? {
              controls: {
                killSwitches: cur.controls.killSwitches,
                maintenance: cur.controls.maintenance,
              },
            }
          : {}),
        screenId: cur.shownScreen ?? doc.homeScreenId,
        ...(cur.pick ? { query: cur.pick } : {}),
        insets: INSETS,
        locale: l,
        moment: m,
        now: new Date(),
      });
    } catch (error) {
      setFailure((error as { code?: string })?.code ?? String((error as Error)?.message ?? error));
      return null;
    }
    setFailure(null);
    const next = chromeOf(outcome, l);
    setChrome((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    cur.onRendered?.(outcome);
    return outcome.html;
  }, [engine, store, editor, latest]);
  const latestRender = useLatest(render);
  const latestEscape = useLatest(onEscape);

  const preview = useMemo(
    () =>
      new LivePreview({
        render: () => latestRender.current(),
        onSelect: (target: PreviewTarget) => {
          if (target.blockId) editor.set({ selection: target });
        },
        // A link in the frame: another screen opens, this one is drawn again with the pick.
        onOpen: (path, query) => {
          if (!path.startsWith(APP_SCREEN_PATH)) return;
          let id: string;
          try {
            id = decodeURIComponent(path.slice(APP_SCREEN_PATH.length));
          } catch {
            return;
          }
          setPicks((prev) => (prev[id] === query ? prev : { ...prev, [id]: query }));
          if (id !== latest.current.shownScreen) latest.current.open(id);
        },
        onEscape: () => latestEscape.current?.(),
        onScroll: (y) => setHeroAway(y >= HERO_SCROLLED_AWAY),
        onReplace: () => setFrameKey((k) => k + 1),
        onFrameError: (message) => setFailure(message || "morph"),
        onRenderError: (error) => setFailure(String((error as Error)?.message ?? error)),
      }),
    [editor, latest, latestRender, latestEscape],
  );
  useEffect(() => () => preview.dispose(), [preview]);
  useEffect(() => store.subscribe(() => preview.invalidate()), [store, preview]);
  useEffect(() => engine.feeds.onChange(() => preview.invalidate()), [engine, preview]);
  useEffect(() => {
    let last = editor.get();
    return editor.subscribe(() => {
      const next = editor.get();
      if (next.locale !== last.locale || next.moment !== last.moment) preview.invalidate();
      if (!sameSelection(next.selection, last.selection)) {
        const s = next.selection;
        preview.reveal(s && "blockId" in s ? s : null);
      }
      last = next;
    });
  }, [editor, preview]);
  useEffect(() => preview.invalidate(), [shownScreen, controls, pick, preview]);
  const attach = useCallback(
    (el: HTMLIFrameElement | null) => {
      if (el) preview.attach(el);
    },
    [preview],
  );

  // The phone scaled down to the box it sits in.
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const frameW = PHONE.width + 20;
  const frameH = PHONE.height + 20;
  const scale = size.width
    ? Math.min(1, size.width / frameW, size.height ? size.height / frameH : 1)
    : 0.7;

  const colors = chrome?.colors ?? APP_SHELL_COLORS;
  const foregrounds = chrome?.foregrounds ?? SHELL_FOREGROUNDS;
  const inTabs = !!chrome && chrome.tabs.some((x) => x.screenId === shownScreen);
  const inMore = !!chrome && !!shownScreen && chrome.more.some((m) => m.screenId === shownScreen);
  // A tab's screen is a root, with its title at the leading edge and the app's buttons; any other
  // screen is one the app pushes, with the way back and its title centred.
  const pushed = !!chrome && !showingMore && !inTabs;
  const activeTab = showingMore || inMore ? "more" : shownScreen;
  const killed = controls?.killSwitches ?? [];
  // A block shows by the moment on the home screen only: so does the moment's menu.
  const onHome = !showingMore && (!shownScreen || shownScreen === chrome?.homeScreenId);
  const heroFirst = !showingMore && !!chrome?.heroFirst;
  // The bar is clear while a hero's picture is under it.
  const overHero = heroFirst && !heroAway;
  // The home tab's root names the event; a map that is the whole screen keeps its own title.
  const home = !!chrome && onHome && !pushed && chrome.layout !== "map";
  const title = showingMore ? (chrome?.words.more ?? "") : (chrome?.title ?? "");
  const leading = showingMore || (!pushed && !heroFirst);
  const system = chrome?.fonts.system ?? "system-ui, sans-serif";
  const family = (font: ThemeFont | undefined, file: string | undefined) =>
    file
      ? `'${ownFontFamily(file)}', ${system}`
      : font
        ? `'${previewFamily(font)}', ${system}`
        : system;
  // The page of a list of settings is on the theme's surface, its groups on the raised one.
  const ground = showingMore ? colors.surface : colors.background;
  const groupFill =
    colors.surfaceRaised !== colors.surface ? colors.surfaceRaised : colors.background;

  const style = {
    "--ph-bg": colors.background,
    "--ph-ground": ground,
    "--ph-text": colors.text,
    "--ph-muted": colors.muted,
    "--ph-line": colors.border,
    "--ph-primary-text": foregrounds.primaryText,
    "--ph-primary-icon": foregrounds.primaryIcon,
    "--ph-surface": colors.surface,
    "--ph-group": groupFill,
    "--ph-group-line":
      groupFill === colors.surface
        ? `color-mix(in srgb, ${colors.border} 70%, transparent)`
        : "transparent",
    "--ph-radius": `${chrome?.radius ?? 12}px`,
    "--ph-d": String(chrome?.density ?? 1),
    "--ph-font": family(chrome?.fonts.body, chrome?.fonts.bodyFile),
    "--ph-font-display": family(chrome?.fonts.display, chrome?.fonts.displayFile),
    // The status bar and the tab bar are the system's own, in its font whatever the theme's.
    "--ph-font-system": "system-ui, -apple-system, 'SF Pro Text', sans-serif",
    colorScheme: chrome?.dark ? "dark" : "light",
  } as CSSProperties;

  // The bar's buttons, as the app's roots have them: search, then the favorites (a schedule has
  // its own heart and its view instead), and without a More tab what More would hold.
  const noMore = !!chrome && chrome.more.length === 0;
  const pickOnScreen = (query: string) => {
    if (!shownScreen) return;
    setPicks((prev) => (prev[shownScreen] === query ? prev : { ...prev, [shownScreen]: query }));
  };
  const barIcon: Record<AppBarItem["icon"], LucideIcon> = {
    heart: Heart,
    list: List,
    grid: Columns3,
  };

  return (
    <>
      <FontFaces />
      {[...new Set([chrome?.fonts.displayFile, chrome?.fonts.bodyFile])].map((url) =>
        url ? <OwnFontFace key={url} url={url} /> : null,
      )}
      <PreviewBar
        label={t(PH.region)}
        shownMoment={chrome?.moment ?? null}
        moment={onHome}
        language={false}
        end={
          end === undefined ? (
            <>
              <span className="flex-1" />
              <OpenInGo />
            </>
          ) : (
            localeControl
          )
        }
      />
      {controls?.maintenance.enabled ? (
        <p className="flex items-center gap-1.5 text-xs font-medium text-warning-foreground">
          <Wrench className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
          {t(PH.maintenance)}
        </p>
      ) : null}
      {killed.length ? (
        <p className="text-xs text-muted-foreground">{t(PH.killed, { count: killed.length })}</p>
      ) : null}
      {failure ? <Alert tone="danger">{t(PH.failed, { code: failure })}</Alert> : null}
      <div ref={box} className="relative flex min-h-[420px] flex-1 justify-center overflow-hidden">
        <div
          className="absolute top-0 origin-top rounded-[52px] bg-neutral-900 p-[10px] shadow-xl ring-1 ring-black/20"
          style={{ width: frameW, height: frameH, transform: `scale(${scale})` }}
        >
          <div
            className="relative h-full w-full overflow-hidden rounded-[44px]"
            style={{
              ...style,
              background: "var(--ph-ground)",
              color: "var(--ph-text)",
              fontFamily: "var(--ph-font)",
            }}
            lang={locale}
          >
            {/* The screen fills the phone and scrolls under the bars. */}
            <iframe
              key={frameKey}
              ref={attach}
              title={t(PH.frame)}
              src={`${import.meta.env.BASE_URL}app-preview.html`}
              sandbox="allow-scripts"
              data-testid="app-preview-frame"
              className={cn("absolute inset-0 h-full w-full border-0", showingMore && "invisible")}
              style={{ background: "var(--ph-bg)" }}
            />
            {showingMore && chrome ? (
              <div
                className="absolute inset-0 flex flex-col overflow-auto [scrollbar-width:none]"
                style={{
                  background: "var(--ph-ground)",
                  gap: "calc(24px * var(--ph-d))",
                  paddingTop: INSETS.top + 8,
                  paddingBottom: INSETS.bottom + 32,
                }}
              >
                {chrome.sells ? (
                  <MoreGroup>
                    <MoreRow label={chrome.words.tickets} icon={Ticket} hint={t(PH.settingsRow)} />
                  </MoreGroup>
                ) : null}
                {chrome.morePromo ? <MorePromo promo={chrome.morePromo} /> : null}
                {chrome.more.length ? (
                  <MoreGroup>
                    {chrome.more.map((m) => (
                      <MoreRow
                        key={m.id}
                        label={m.label}
                        icon={appIcon(m.icon)}
                        onClick={() => open(m.screenId)}
                      />
                    ))}
                  </MoreGroup>
                ) : null}
                <MoreGroup>
                  <MoreRow label={chrome.words.favorites} icon={Heart} hint={t(PH.settingsRow)} />
                  <MoreRow label={chrome.words.settings} icon={Settings} hint={t(PH.settingsRow)} />
                </MoreGroup>
              </div>
            ) : null}

            {/* What scrolls under the bars fades into the ground, as the system's edge does;
                over a hero's picture the bar is clear. */}
            <div
              className="pointer-events-none absolute inset-x-0 top-0 transition-opacity duration-200"
              style={{
                height: INSETS.top + 16,
                opacity: overHero ? 0 : 1,
                background:
                  "linear-gradient(to bottom, var(--ph-ground) 0%, color-mix(in srgb, var(--ph-ground) 86%, transparent) 55%, color-mix(in srgb, var(--ph-ground) 55%, transparent) 82%, transparent 100%)",
                WebkitBackdropFilter: "blur(14px)",
                backdropFilter: "blur(14px)",
                maskImage: "linear-gradient(to bottom, #000 0%, #000 70%, transparent 100%)",
              }}
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between px-9 pt-2 text-[17px] font-semibold"
              style={{ height: PHONE.status, fontFamily: "var(--ph-font-system)" }}
              aria-hidden="true"
            >
              <span>9:41</span>
              <span className="absolute top-[11px] left-1/2 h-[35px] w-[122px] -translate-x-1/2 rounded-full bg-black" />
              <span className="flex items-center gap-1.5">
                <span className="flex h-[11px] items-end gap-[2px]">
                  {[4, 6, 8, 11].map((h) => (
                    <span
                      key={h}
                      className="w-[3px] rounded-[1px] bg-current"
                      style={{ height: h }}
                    />
                  ))}
                </span>
                <span className="h-[12px] w-[25px] rounded-[4px] border border-current/40 p-[1.5px]">
                  <span className="block h-full w-full rounded-[2px] bg-current" />
                </span>
              </span>
            </div>
            <div
              className="pointer-events-none absolute inset-x-0 flex items-center gap-3 px-4"
              style={{ top: PHONE.status, height: PHONE.title }}
            >
              {pushed ? (
                <button
                  type="button"
                  onClick={inMore ? openMore : () => open(chrome?.homeScreenId ?? "")}
                  aria-label={inMore ? chrome?.words.more : chrome?.words.back}
                  className="pointer-events-auto z-10 grid size-11 shrink-0 place-items-center rounded-full"
                  style={{ ...GLASS, color: "var(--ph-primary-text)" }}
                >
                  <ChevronLeft
                    className="size-6 -translate-x-px"
                    strokeWidth={2.4}
                    aria-hidden="true"
                  />
                </button>
              ) : null}
              {home && chrome ? (
                // The home tab: the event's name over its edition, white on the hero's shade.
                <span className="flex min-w-0 flex-1 flex-col">
                  <span
                    className="truncate text-[17px] leading-[22px] font-bold"
                    style={{
                      fontFamily: "var(--ph-font-display)",
                      color: overHero ? "#fff" : "var(--ph-text)",
                    }}
                    data-testid="app-phone-title"
                  >
                    {chrome.eventName || title}
                  </span>
                  {chrome.editionName ? (
                    <span
                      className="truncate text-[12px] leading-4 font-medium"
                      style={{ color: overHero ? "rgb(255 255 255 / 0.88)" : "var(--ph-muted)" }}
                      data-testid="app-phone-status"
                    >
                      {chrome.editionName}
                    </span>
                  ) : null}
                </span>
              ) : (
                <span
                  className={cn(
                    "min-w-0 truncate",
                    leading
                      ? "flex-1 text-[20px] leading-[25px] font-bold"
                      : "absolute inset-x-24 text-center text-[17px] font-semibold transition-opacity duration-200",
                  )}
                  style={{
                    fontFamily: leading ? "var(--ph-font-display)" : "var(--ph-font)",
                    // A centred title waits until the picture has scrolled away.
                    opacity: !leading && overHero ? 0 : 1,
                  }}
                  data-testid="app-phone-title"
                >
                  {title}
                </span>
              )}
              {pushed || !chrome ? null : (
                <span
                  className="pointer-events-auto ms-auto flex h-11 shrink-0 items-center rounded-full px-1.5"
                  style={{ ...GLASS, color: "var(--ph-primary-text)" }}
                >
                  <BarIcon icon={Search} label={chrome.words.search} />
                  {showingMore ? null : chrome.layout === "schedule" ? (
                    chrome.bar.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-label={item.label}
                        aria-pressed={item.on === undefined ? undefined : item.on}
                        onClick={() => pickOnScreen(item.query)}
                        className="grid h-11 w-[42px] place-items-center"
                        style={{ color: item.on ? "var(--ph-primary-icon)" : "var(--ph-text)" }}
                      >
                        <BarGlyph icon={barIcon[item.icon]} filled={!!item.on} />
                      </button>
                    ))
                  ) : (
                    <BarIcon icon={Heart} label={chrome.words.favorites} />
                  )}
                  {noMore && chrome.sells ? (
                    <BarIcon icon={Ticket} label={chrome.words.tickets} />
                  ) : null}
                  {noMore ? <BarIcon icon={Settings} label={chrome.words.settings} /> : null}
                </span>
              )}
            </div>

            <nav
              aria-label={t(PH.tabs)}
              className="absolute inset-x-[21px] bottom-[21px] flex h-[62px] items-stretch rounded-full p-1"
              style={{ ...GLASS, fontFamily: "var(--ph-font-system)" }}
            >
              {(chrome?.tabs ?? []).map((tab) => (
                <PhoneTab
                  key={tab.id}
                  label={tab.label}
                  icon={tab.icon}
                  active={activeTab === tab.screenId}
                  onClick={() => open(tab.screenId)}
                />
              ))}
              {chrome?.more.length ? (
                <PhoneTab
                  label={chrome.words.more}
                  icon="more"
                  active={activeTab === "more"}
                  onClick={openMore}
                />
              ) : null}
            </nav>
            <span
              className="pointer-events-none absolute bottom-2 left-1/2 h-[5px] w-[134px] -translate-x-1/2 rounded-full"
              style={{ background: "var(--ph-text)" }}
              aria-hidden="true"
            />
          </div>
        </div>
      </div>
    </>
  );
}

/** A button of the title bar that the preview only names: the app's own screen opens there. */
function BarIcon({ icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <span className="grid h-11 w-[42px] place-items-center" role="img" aria-label={label}>
      <BarGlyph icon={icon} filled={false} />
    </span>
  );
}

function BarGlyph({ icon: Icon, filled }: { icon: LucideIcon; filled: boolean }) {
  return (
    <Icon
      className="size-[22px]"
      strokeWidth={2.2}
      fill={filled ? "currentColor" : "none"}
      aria-hidden="true"
    />
  );
}

/** A tab of the floating bar: the one shown is in the primary colour on a darker pill. */
function PhoneTab({
  label,
  icon,
  active,
  onClick,
}: {
  label: string;
  icon: string;
  active: boolean;
  onClick: () => void;
}) {
  const Icon = appIcon(icon);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className="flex min-w-0 flex-1 flex-col items-center justify-center gap-[2px] rounded-full text-[10px] leading-3 font-semibold"
      style={{
        color: active ? "var(--ph-primary-text)" : "var(--ph-text)",
        background: active ? "color-mix(in srgb, var(--ph-text) 9%, transparent)" : undefined,
      }}
    >
      {/* eslint-disable-next-line react/static-components -- a component looked up, not made here */}
      <Icon className="size-[24px]" strokeWidth={2.2} aria-hidden="true" />
      <span className="max-w-full truncate px-1">{label}</span>
    </button>
  );
}

/**
 * The More list's promo, as the apps draw a promo: the image alone, at the list's width and its own
 * ratio, never cropped.
 */
function MorePromo({ promo }: { promo: AppMorePromo }) {
  return (
    <div
      className="mx-4 shrink-0 overflow-hidden"
      data-testid="app-phone-more-promo"
      data-odeon-promo={promo.promoId}
      data-odeon-promo-slot="more"
      style={{
        aspectRatio: `${promo.width}/${promo.height}`,
        borderRadius: "calc(var(--ph-radius) * 0.6)",
        background: "var(--ph-surface)",
        boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--ph-line) 70%, transparent)",
      }}
    >
      {promo.image ? (
        <img
          src={promo.image.src}
          srcSet={promo.image.srcset}
          sizes="361px"
          alt={promo.alt}
          className="block h-full w-full object-contain"
        />
      ) : null}
    </div>
  );
}

/**
 * A group of the More list (`RowGroup` on a grouped page): rows on the raised surface, which
 * stands out from the page's surface, a separator between them from the label's edge.
 */
function MoreGroup({ children }: { children: ReactNode }) {
  return (
    <ul
      className="mx-4 shrink-0 overflow-hidden border [&>li+li>*]:before:absolute [&>li+li>*]:before:inset-x-0 [&>li+li>*]:before:top-0 [&>li+li>*]:before:ms-[58px] [&>li+li>*]:before:h-px [&>li+li>*]:before:bg-[var(--ph-line)]"
      style={{
        background: "var(--ph-group)",
        borderRadius: "var(--ph-radius)",
        borderColor: "var(--ph-group-line)",
      }}
    >
      {children}
    </ul>
  );
}

/**
 * A row of the More list (`GroupRow`): the icon alone in the text colour, the label, a chevron.
 * Without `onClick` it is a screen of the app itself (My tickets, favorites, settings), which the
 * preview only names.
 */
function MoreRow({
  label,
  icon: Icon,
  onClick,
  hint,
}: {
  label: string;
  icon: LucideIcon;
  onClick?: () => void;
  hint?: string;
}) {
  const body = (
    <>
      <span className="grid size-7 shrink-0 place-items-center">
        <Icon className="size-[21px]" strokeWidth={1.9} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <ChevronRight
        className="size-[15px]"
        strokeWidth={2.6}
        style={{ color: "var(--ph-muted)" }}
        aria-hidden="true"
      />
    </>
  );
  const row =
    "relative flex min-h-12 w-full items-center gap-3.5 px-4 py-[11px] text-start text-[17px] leading-[22px]";
  return (
    <li>
      {onClick ? (
        <button type="button" onClick={onClick} className={row}>
          {body}
        </button>
      ) : (
        <div className={row} title={hint}>
          {body}
        </div>
      )}
    </li>
  );
}
