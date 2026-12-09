/**
 * The phone preview of the app: the app draft compiled in the browser as an app snapshot
 * for the chosen locale and moment, and one of its screens drawn in the sandboxed frame by the app
 * screen renderer (`@openodeon/renderer-web/app`), which lays blocks out as the iPhone app does.
 * Around the frame the admin draws what the system draws on a phone, in the app's palette: the
 * status bar, the title bar with its buttons, the tab bar with the More tab, and the More list
 * with its promo (the `more` slot, drawn by the engine with the screen's seed), the favorites and
 * the settings. The search and favorites screens, and their promos, are the app's own and are not
 * drawn.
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
import type { AppMorePromo } from "@openodeon/renderer-web/app";
import { APP_SCREEN_PATH, type PreviewTarget } from "@openodeon/renderer-web/preview-messages";
import {
  APP_SHELL_COLORS,
  type Moment,
  type ThemeColorKey,
  type ThemeForegrounds,
  themeForegrounds,
} from "@openodeon/schema";
import { Alert, Button, Spinner, cn } from "@openodeon/ui";
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  Search,
  Settings,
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
 * status bar holds the island, the title bar is the app's one line, the tab bar ends in the home
 * indicator's strip.
 */
const PHONE = { width: 393, height: 852, status: 54, title: 44, tabs: 83 } as const;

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
  // A tab's screen has its title at the leading edge and the app's buttons; any other screen is
  // one the app pushes, with the way back and its title centred.
  const pushed = !!chrome && !showingMore && !inTabs;
  const activeTab = showingMore || inMore ? "more" : shownScreen;
  const contentH = PHONE.height - PHONE.status - PHONE.title - PHONE.tabs;
  const killed = controls?.killSwitches ?? [];
  // A block shows by the moment on the home screen only: so does the moment's menu.
  const onHome = !showingMore && (!shownScreen || shownScreen === chrome?.homeScreenId);
  const title = showingMore ? chrome?.words.more : (chrome?.title ?? "");
  const centred = pushed || (!showingMore && !!chrome?.heroFirst);

  const style = {
    "--ph-bg": colors.background,
    "--ph-text": colors.text,
    "--ph-muted": colors.muted,
    "--ph-line": colors.border,
    "--ph-primary-text": foregrounds.primaryText,
    "--ph-primary-icon": foregrounds.primaryIcon,
    "--ph-surface": colors.surface,
    // The system's bar over the app's background, and its grey for what is not picked.
    "--ph-bar": `color-mix(in srgb, ${colors.background} 96%, ${colors.text})`,
    "--ph-idle": `color-mix(in srgb, ${colors.text} 42%, ${colors.background})`,
    "--ph-radius": `${chrome?.radius ?? 12}px`,
    "--ph-d": String(chrome?.density ?? 1),
    colorScheme: chrome?.dark ? "dark" : "light",
  } as CSSProperties;

  return (
    <>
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
            className="relative flex h-full w-full flex-col overflow-hidden rounded-[44px]"
            style={{ ...style, background: "var(--ph-bg)", color: "var(--ph-text)" }}
            lang={locale}
          >
            <div
              className="relative flex shrink-0 items-center justify-between px-9 pt-2 text-[17px] font-semibold"
              style={{ height: PHONE.status }}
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
              className="relative flex shrink-0 items-center gap-2 px-4"
              style={{ height: PHONE.title }}
            >
              {pushed ? (
                <button
                  type="button"
                  onClick={inMore ? openMore : () => open(chrome?.homeScreenId ?? "")}
                  className="z-10 flex items-center text-[17px]"
                  style={{ color: "var(--ph-primary-text)" }}
                >
                  <ChevronLeft className="-ms-2 size-7" aria-hidden="true" />
                  {inMore ? chrome?.words.more : chrome?.words.back}
                </button>
              ) : null}
              <span
                className={cn(
                  "min-w-0 truncate",
                  centred
                    ? "pointer-events-none absolute inset-x-24 text-center text-[17px] font-semibold"
                    : "flex-1 text-[20px] leading-tight font-bold",
                )}
                data-testid="app-phone-title"
              >
                {title}
              </span>
              {pushed || !chrome ? null : (
                <span
                  className="ms-auto flex items-center gap-4"
                  style={{ color: "var(--ph-primary-icon)" }}
                >
                  <Search className="size-[22px]" role="img" aria-label={chrome.words.search} />
                  {chrome.more.length ? null : (
                    <Settings
                      className="size-[22px]"
                      role="img"
                      aria-label={chrome.words.settings}
                    />
                  )}
                </span>
              )}
            </div>
            <div className="relative min-h-0 flex-1" style={{ height: contentH }}>
              <iframe
                key={frameKey}
                ref={attach}
                title={t(PH.frame)}
                src={`${import.meta.env.BASE_URL}app-preview.html`}
                sandbox="allow-scripts"
                data-testid="app-preview-frame"
                className={cn(
                  "absolute inset-0 h-full w-full border-0",
                  showingMore && "invisible",
                )}
                style={{ background: "var(--ph-bg)" }}
              />
              {showingMore && chrome ? (
                <div
                  className="absolute inset-0 flex flex-col overflow-auto px-4 pt-2 pb-8"
                  style={{ background: "var(--ph-bg)", gap: "calc(24px * var(--ph-d))" }}
                >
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
                    <MoreRow
                      label={chrome.words.settings}
                      icon={Settings}
                      hint={t(PH.settingsRow)}
                    />
                  </MoreGroup>
                </div>
              ) : null}
            </div>
            <nav
              aria-label={t(PH.tabs)}
              className="relative flex shrink-0 items-start justify-around border-t px-1 pt-[7px]"
              style={{
                height: PHONE.tabs,
                borderColor: "color-mix(in srgb, var(--ph-text) 14%, transparent)",
                background: "var(--ph-bar)",
              }}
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
              <span
                className="absolute bottom-2 left-1/2 h-[5px] w-[134px] -translate-x-1/2 rounded-full"
                style={{ background: "var(--ph-text)" }}
                aria-hidden="true"
              />
            </nav>
          </div>
        </div>
      </div>
    </>
  );
}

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
      className="flex min-w-0 flex-1 flex-col items-center gap-[3px] text-[10px] font-medium"
      style={{ color: active ? "var(--ph-primary-text)" : "var(--ph-idle)" }}
    >
      {/* eslint-disable-next-line react/static-components -- a component looked up, not made here */}
      <Icon className="size-[26px]" aria-hidden="true" />
      <span className="max-w-full truncate">{label}</span>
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
      className="shrink-0 overflow-hidden"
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

/** A group of the More list: rows on the theme's surface, a separator between them. */
function MoreGroup({ children }: { children: ReactNode }) {
  return (
    <ul
      className="shrink-0 overflow-hidden border [&>li+li>*]:before:absolute [&>li+li>*]:before:inset-x-0 [&>li+li>*]:before:top-0 [&>li+li>*]:before:ms-[60px] [&>li+li>*]:before:h-px [&>li+li>*]:before:bg-[var(--ph-line)]"
      style={{
        background: "var(--ph-surface)",
        borderRadius: "var(--ph-radius)",
        borderColor: "color-mix(in srgb, var(--ph-line) 70%, transparent)",
      }}
    >
      {children}
    </ul>
  );
}

/**
 * A row of the More list: the icon on a tile of the primary colour, the label, a chevron. Without
 * `onClick` it is a screen of the app itself (favorites, settings), which the preview only names.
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
      <span
        className="grid size-[30px] shrink-0 place-items-center rounded-lg"
        style={{
          color: "var(--ph-primary-icon)",
          background: "color-mix(in srgb, var(--ph-primary-icon) 12%, transparent)",
        }}
      >
        <Icon className="size-[17px]" strokeWidth={2.4} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <ChevronRight className="size-4" style={{ color: "var(--ph-muted)" }} aria-hidden="true" />
    </>
  );
  const row =
    "relative flex min-h-12 w-full items-center gap-3.5 px-4 py-[11px] text-start text-[17px]";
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
