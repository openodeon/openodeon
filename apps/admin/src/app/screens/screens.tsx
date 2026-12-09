/**
 * The screens editor, the app's page editor: a searchable picker of the app's screens
 * with the outline of the chosen one, the inspector (the selected block's form, or the screen: its
 * title and its place in the navigation), and the phone preview, laid out by the block editor's
 * panes (`editor/panes.tsx`): side by side, each scrolling by itself, the phone at the inline end
 * as on the navigation and design screens; on a narrow window three tabs, the phone first. Adding
 * a screen is a button beside the picker, which lists the screens as the app orders them (the tab
 * bar, More, then the screens no entry opens); renaming and deleting one are in its settings.
 * `?screen=` and `?block=` select, `?locale=` picks the content locale; the selection is shared
 * with the phone (a click in the frame selects a block, selecting a row reveals it). The outline,
 * the inspector and the picker are the block editor's, the same as the website's; the outline of
 * a screen is a flat list, without the moves into and out of a section and without duplicating.
 * A block's moments ("Where and when it shows") are offered on the home screen only, and never
 * for a venue (the inspector leaves them out).
 */
import { newBlockId } from "@openodeon/document";
import { msg } from "@openodeon/i18n";
import { APP_MORE_MAX, APP_SCREENS_MAX, APP_TABS_MAX, type StoredBlock } from "@openodeon/schema";
import {
  Badge,
  Button,
  Combobox,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Tooltip,
} from "@openodeon/ui";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Home, PanelsTopLeft, Plus, Settings2, Trash2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { useOrg } from "../../auth/session.tsx";
import { pickText, useEventCtx } from "../../content/context.tsx";
import { useAnnounce } from "../../editor/announce.tsx";
import { useBlockDraft } from "../../editor/blocks.tsx";
import { BlockInspector, SECTION_TITLE } from "../../editor/inspector.tsx";
import type { Where } from "../../editor/operations.ts";
import { Outline, OT, RegionRow, useBlockName } from "../../editor/outline.tsx";
import { Choice } from "../../site/settings/theme.tsx";
import { IconPicker, iconFor, NV } from "../navigation/navigation.tsx";
import {
  EditorPanes,
  paneLayout,
  ScrollArea,
  useElementWidth,
  type PaneTab,
} from "../../editor/panes.tsx";
import { BlockPicker } from "../../editor/picker.tsx";
import type { AppRenderOutcome } from "../../editor/preview/engine.ts";
import { useContentLocale, useSelection } from "../../editor/state.tsx";
import { NO_RENDER, renderStateOf, type RenderState } from "../../editor/status.ts";
import { EditorFieldProvider } from "../../editor/widgets/context.ts";
import { describeZodField } from "../../forms/describe.ts";
import { validateEntity } from "../../forms/validate.ts";
import { codeMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useWideMain } from "../../shell/page.tsx";
import { TranslatableText } from "../../site/settings/shared.tsx";
import { useAppActions, useAppDraft, useOpenApp } from "../draft/context.tsx";
import {
  AppEditError,
  screenUses,
  screensInAppOrder,
  type AppDoc,
  type AppScreenDoc,
  type AppTabDoc,
} from "../draft/edits.ts";
import { appIcon } from "../icons.ts";
import { PhonePreview } from "../preview/phone.tsx";
import { useAppAccess } from "../shell/access.ts";
import { useAppPaths } from "../shell/paths.ts";
import { AppLocaleMenu, AppScreenHeader, useAppFieldContext } from "../shell/shared.tsx";
import { AppOutdatedScope } from "../shell/outdated.tsx";
import { PathPart } from "../../editor/widgets/translation-path.tsx";
import { appScreenSchema } from "@openodeon/schema";

export const SC = {
  title: msg("admin.app.screens.title", "Screens"),
  list: msg("admin.app.screens.list", "Screens of the app"),
  screen: msg("admin.app.screens.screen", "Screen"),
  search: msg("admin.app.screens.search", "Search the screens"),
  add: msg("admin.app.screens.add", "Add a screen"),
  addTitle: msg("admin.app.screens.add_title", "New screen"),
  addHelp: msg(
    "admin.app.screens.add_help",
    "A new screen is in no tab yet: put it in the tab bar or under More from its settings.",
  ),
  name: msg("admin.app.screens.name", "Title"),
  nameHelp: msg(
    "admin.app.screens.name_help",
    "Shown at the top of the screen and, unless a tab has its own label, in the tab bar.",
  ),
  create: msg("admin.app.screens.create", "Add the screen"),
  cancel: msg("admin.app.screens.cancel", "Cancel"),
  full: msg("admin.app.screens.full", "An app holds at most {max} screens."),
  untitled: msg("admin.app.screens.untitled", "Untitled screen"),
  home: msg("admin.app.screens.home", "Home screen"),
  inTabs: msg("admin.app.screens.in_tabs", "In the tab bar"),
  inMore: msg("admin.app.screens.in_more", "Under More"),
  hidden: msg("admin.app.screens.hidden", "No tab"),
  remove: msg("admin.app.screens.remove", "Delete"),
  removeScreen: msg("admin.app.screens.remove_screen", "Delete this screen"),
  removeTitle: msg("admin.app.screens.remove_title", "Delete {name}?"),
  removeBody: msg(
    "admin.app.screens.remove_body",
    "The screen and its blocks leave the draft. Phones keep it until the next publish. You can undo this.",
  ),
  removed: msg("admin.app.screens.removed", "{name} deleted."),
  inUseTitle: msg("admin.app.screens.in_use_title", "{name} is still in use"),
  inUse: msg(
    "admin.app.screens.in_use",
    "It is {uses}. Take it out of the tab bar and More, and choose another home screen, on the navigation screen first.",
  ),
  useTab: msg("admin.app.screens.use.tab", "a tab"),
  useMore: msg("admin.app.screens.use.more", "an entry under More"),
  useHome: msg("admin.app.screens.use.home", "the home screen"),
  lastScreen: msg("admin.app.screens.last", "An app keeps at least one screen."),
  openNavigation: msg("admin.app.screens.open_navigation", "Open the navigation"),
  settings: msg("admin.app.screens.settings", "Screen settings"),
  navigation: msg("admin.app.screens.navigation", "In the navigation"),
  place: msg("admin.app.screens.place", "Reached from"),
  placeTabs: msg("admin.app.screens.place.tabs", "The tab bar"),
  placeMore: msg("admin.app.screens.place.more", "The More tab"),
  placeNone: msg("admin.app.screens.place.none", "Nowhere"),
  notInTabs: msg(
    "admin.app.screens.not_in_tabs",
    "Not reachable yet: no tab and no entry under More opens it.",
  ),
  isHome: msg("admin.app.screens.is_home", "The app opens on this screen."),
  makeHome: msg("admin.app.screens.make_home", "Open the app on this screen"),
  navigationHelp: msg(
    "admin.app.screens.navigation_help",
    "The order of the tabs and their labels are on the navigation screen.",
  ),
  blocks: msg(
    "admin.app.screens.blocks",
    "{count, plural, =0 {No blocks} one {# block} other {# blocks}}",
  ),
  empty: msg("admin.app.screens.empty", "This screen has no blocks yet."),
  outline: msg("admin.app.screens.tab.outline", "Screens and blocks"),
  preview: msg("admin.app.screens.tab.preview", "Phone"),
  inspector: msg("admin.app.screens.tab.inspector", "Edit"),
  inspectorRegion: msg("admin.app.screens.inspector", "Selected block or screen"),
  hideOutline: msg("admin.app.screens.hide_outline", "Hide the screens and blocks"),
  showOutline: msg("admin.app.screens.show_outline", "Show the screens and blocks"),
  readOnly: msg("admin.app.screens.read_only", "Your role can read the app but not change it."),
  refused: msg("admin.app.screens.refused", "Not done: {reason}"),
};

/** Room around the rows inside a scroll, so a focus ring at an edge is not cut off. */
const SCROLL_ROOM = "p-1";

/** The search params of the screens route. */
export interface ScreensSearch {
  screen?: string;
  block?: string;
  locale?: string;
}

const titleField = describeZodField("title", appScreenSchema.shape.title)!;

export function screenName(
  t: ReturnType<typeof useT>,
  screen: Pick<AppScreenDoc, "title"> | undefined,
  locales: readonly string[],
): string {
  return (screen && pickText(screen.title, locales)) || t(SC.untitled);
}

export function ScreensScreen() {
  const t = useT();
  const ctx = useEventCtx();
  const app = useAppDraft();
  const access = useAppAccess();
  const actions = useAppActions();
  const announce = useAnnounce();
  const name = useBlockName();
  const [selection, select] = useSelection();
  const [locale, setLocale] = useContentLocale();
  const search = useSearch({ strict: false }) as ScreensSearch;
  const navigate = useNavigate();
  useOpenApp();
  useWideMain();

  const screenId =
    search.screen && app.screens.some((s) => s.id === search.screen)
      ? search.screen
      : app.homeScreenId;
  const screen = app.screens.find((s) => s.id === screenId) ?? app.screens[0]!;
  const blockId = selection && "blockId" in selection ? (selection.blockId ?? null) : null;
  const localesFirst = [locale, ...ctx.locales.filter((l) => l !== locale)];

  // `?block=` and `?locale=` on arrival.
  const applied = useRef(false);
  const onArrival = useEffectEvent(() => {
    if (applied.current) return;
    applied.current = true;
    if (search.locale && ctx.locales.includes(search.locale)) setLocale(search.locale);
    const found = search.block && screen.blocks.some((b) => b.id === search.block);
    select(found ? { blockId: search.block! } : null);
  });
  useEffect(() => onArrival(), []);

  const go = useCallback(
    (next: ScreensSearch) =>
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({ ...prev, ...next }),
        replace: true,
      } as never),
    [navigate],
  );
  // The selection and the locale in the address, so a link opens the same block.
  const toAddress = useEffectEvent(() => {
    if (!applied.current) return;
    const next = {
      block: blockId ?? undefined,
      locale: locale !== ctx.defaultLocale ? locale : undefined,
    };
    if (next.block !== search.block || next.locale !== search.locale) go(next);
  });
  useEffect(() => toAddress(), [blockId, locale]);
  // A pending edit is sent when the selection changes.
  useEffect(() => {
    void actions.flush();
  }, [blockId, screenId, actions]);

  const openScreen = (id: string) => {
    if (id === screenId) return;
    select(null);
    go({ screen: id, block: undefined });
  };

  const [render, setRender] = useState<RenderState>(NO_RENDER);
  const onRendered = useCallback((outcome: AppRenderOutcome) => {
    const next = renderStateOf(outcome);
    setRender((prev) =>
      prev.moment === next.moment &&
      [...(prev.shown ?? [])].join() === [...(next.shown ?? [])].join() &&
      [...prev.errors].join() === [...next.errors].join()
        ? prev
        : next,
    );
  }, []);

  const [adding, setAdding] = useState<Where | null>(null);
  const [focusRow, setFocusRow] = useState<{ id: string; n: number } | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // A visual editor opens on what it edits: the phone.
  const [tab, setTab] = useState<PaneTab>("preview");
  const inspect = useCallback(() => {
    setTab("inspector");
    requestAnimationFrame(() => headingRef.current?.focus());
  }, []);
  const userId = useOrg().member.userId;
  const [root, width] = useElementWidth<HTMLDivElement>();
  // The screens and the outline, the phone and the inspector need about 840 pixels side by side.
  const layout = paneLayout(width);
  const base = useAppFieldContext();
  // A link in a block leads to one of the draft's screens.
  const fieldContext = useMemo(() => ({ ...base, screens: app.screens }), [base, app.screens]);

  const backToOutline = () => {
    const id = blockId ?? screen.blocks[0]?.id;
    const row = id ? document.querySelector<HTMLElement>(`[data-block-row="${id}"]`) : null;
    if (layout === "tabs") setTab("outline");
    requestAnimationFrame(() => row?.focus());
  };

  const settings = () => {
    select({ page: true });
    if (layout === "tabs") setTab("inspector");
  };
  // The screen picker stays put over the blocks, which scroll by themselves.
  const left = (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <ScreenPicker app={app} current={screen.id} locales={localesFirst} onOpen={openScreen} />
      <section aria-label={t(OT.region)} className="flex min-h-0 flex-1 flex-col">
        <ScrollArea className="-m-1 flex-1" scrollerClassName={SCROLL_ROOM}>
          <Outline
            docId={screen.id}
            blocks={screen.blocks}
            flat
            duplicates={false}
            commandButtons={false}
            access={access}
            locales={localesFirst}
            locale={locale}
            defaultLocale={ctx.defaultLocale}
            render={render}
            onAdd={setAdding}
            onInspect={inspect}
            onPick={() => layout === "tabs" && setTab("inspector")}
            focus={focusRow}
            emptyText={t(SC.empty)}
            top={
              <RegionRow
                icon={<Settings2 aria-hidden="true" />}
                label={t(SC.settings)}
                current={selection ? "page" in selection : true}
                onClick={settings}
              />
            }
          />
        </ScrollArea>
      </section>
    </div>
  );
  const phone = (
    <PhonePreview
      screenId={screen.id}
      onOpenScreen={openScreen}
      onRendered={onRendered}
      onEscape={backToOutline}
      locale={layout === "three" ? <AppLocaleMenu texts={screenTexts(app)} /> : undefined}
      className="min-h-0 flex-1"
    />
  );
  const inspector = (
    <div
      onBlur={() => void actions.flush()}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        if (e.currentTarget.contains(e.target as Node)) backToOutline();
      }}
    >
      <AppInspector
        screen={screen}
        app={app}
        blockId={blockId}
        headingRef={headingRef}
        onRemoved={() => go({ screen: undefined, block: undefined })}
      />
    </div>
  );

  return (
    <EditorFieldProvider value={fieldContext}>
      <div ref={root} className="flex min-w-0 flex-col gap-3">
        <AppScreenHeader title={SC.title} texts={screenTexts(app)} locale={layout === "tabs"} />
        {access === "read" ? (
          <p className="text-sm text-muted-foreground">{t(SC.readOnly)}</p>
        ) : null}
        <EditorPanes
          layout={layout}
          width={width}
          storageKey={`odeon.appEditor.panes.${userId}`}
          tab={tab}
          onTabChange={setTab}
          labels={{
            structure: t(SC.outline),
            preview: t(SC.preview),
            inspector: t(SC.inspector),
            hideStructure: t(SC.hideOutline),
            showStructure: t(SC.showOutline),
          }}
          structure={left}
          structureScrollsItself
          preview={phone}
          previewSize="phone"
          inspector={inspector}
          inspectorRegion={t(SC.inspectorRegion)}
        />
      </div>
      <BlockPicker
        surface="app"
        screenId={screen.id}
        open={adding !== null}
        onOpenChange={(o) => !o && setAdding(null)}
        inside={false}
        onPick={(block: StoredBlock) => {
          if (!adding) return;
          try {
            actions.apply({ kind: "block.add", screenId: screen.id, block, ...adding });
          } catch {
            return;
          }
          setAdding(null);
          select({ blockId: block.id });
          setTimeout(
            () =>
              layout === "tabs"
                ? inspect()
                : setFocusRow((f) => ({ id: block.id, n: (f?.n ?? 0) + 1 })),
            30,
          );
          announce(t(OT.added, { name: name(block) }));
        }}
      />
    </EditorFieldProvider>
  );
}

/** Every translatable text of the screens, for the locale bar's counts. */
function screenTexts(app: AppDoc): unknown[] {
  return app.screens.map((s) => s.title);
}

/** Where a screen is reached from, in a few words: the hint under its name in the picker. */
function useScreenPlace(app: AppDoc) {
  const t = useT();
  return (id: string) => {
    const words: string[] = [];
    if (app.homeScreenId === id) words.push(t(SC.home));
    if (app.tabs.some((x) => x.screenId === id)) words.push(t(SC.inTabs));
    else if (app.more.some((x) => x.screenId === id)) words.push(t(SC.inMore));
    else words.push(t(SC.hidden));
    return words.join(" · ");
  };
}

/** The screen being edited: a searchable picker of the app's screens and a button that adds one. */
function ScreenPicker({
  app,
  current,
  locales,
  onOpen,
}: {
  app: AppDoc;
  current: string;
  locales: readonly string[];
  onOpen(id: string): void;
}) {
  const t = useT();
  const access = useAppAccess();
  const actions = useAppActions();
  const place = useScreenPlace(app);
  const [adding, setAdding] = useState(false);
  const edit = access === "edit";
  const full = app.screens.length >= APP_SCREENS_MAX;
  return (
    <section aria-label={t(SC.list)} className="flex shrink-0 items-center gap-1">
      <Combobox
        className="flex-1"
        label={t(SC.screen)}
        options={screensInAppOrder(app).map((s) => ({
          value: s.id,
          label: screenName(t, s, locales),
          hint: place(s.id),
        }))}
        value={current}
        onChange={(id) => id && onOpen(id)}
        placeholder={t(SC.screen)}
        searchPlaceholder={t(SC.search)}
      />
      {edit ? (
        <Tooltip content={full ? t(SC.full, { max: APP_SCREENS_MAX }) : t(SC.add)}>
          <span tabIndex={full ? 0 : -1} className="shrink-0">
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={full}
              aria-label={t(SC.add)}
              onClick={() => setAdding(true)}
            >
              <Plus aria-hidden="true" />
            </Button>
          </span>
        </Tooltip>
      ) : null}
      <AddScreenDialog
        open={adding}
        onOpenChange={setAdding}
        onAdd={(title) => {
          const id = newBlockId();
          const at = app.screens.findIndex((s) => s.id === current);
          actions.apply({
            kind: "screen.add",
            screen: { id, title, blocks: [] },
            position: at < 0 ? app.screens.length : at + 1,
          });
          setAdding(false);
          onOpen(id);
        }}
      />
    </section>
  );
}

/** Asks before deleting a screen; one still named by a tab or as home says where to change that. */
function RemoveScreenDialog({
  screen,
  app,
  name,
  navigation,
  onClose,
  onRemove,
}: {
  screen: AppScreenDoc;
  app: AppDoc;
  name: string;
  navigation: string;
  onClose(): void;
  onRemove(): void;
}) {
  const t = useT();
  const uses = screenUses(app, screen.id);
  if (uses.length || app.screens.length === 1) {
    const words = uses.map((u) =>
      t(u === "tab" ? SC.useTab : u === "more" ? SC.useMore : SC.useHome),
    );
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={t(SC.inUseTitle, { name })}
        description={uses.length ? t(SC.inUse, { uses: words.join(", ") }) : t(SC.lastScreen)}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {t(SC.cancel)}
            </Button>
            {uses.length ? (
              <Button asChild>
                <Link to={navigation}>{t(SC.openNavigation)}</Link>
              </Button>
            ) : null}
          </>
        }
      >
        {null}
      </Dialog>
    );
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(SC.removeTitle, { name })}
      description={t(SC.removeBody)}
      confirmLabel={t(SC.remove)}
      cancelLabel={t(SC.cancel)}
      destructive
      onConfirm={onRemove}
    />
  );
}

/** A new screen: its title in the content locale. */
function AddScreenDialog({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange(o: boolean): void;
  onAdd(title: Record<string, string>): void;
}) {
  const t = useT();
  const [locale] = useContentLocale();
  const [title, setTitle] = useState("");
  useEffect(() => {
    if (open) setTitle("");
  }, [open]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = title.trim();
    if (!v) return;
    onAdd({ [locale]: v });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(SC.addTitle)}
      description={t(SC.addHelp)}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t(SC.name)} help={t(SC.nameHelp)}>
          <Input
            value={title}
            autoFocus
            maxLength={200}
            className="max-w-sm"
            lang={locale}
            onChange={(e) => setTitle(e.target.value)}
            data-testid="app-new-screen-title"
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
            {t(SC.cancel)}
          </Button>
          <Button type="submit" disabled={!title.trim()}>
            {t(SC.create)}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** The selected block's form, or the screen's settings. */
function AppInspector({
  screen,
  app,
  blockId,
  headingRef,
  onRemoved,
}: {
  screen: AppScreenDoc;
  app: AppDoc;
  blockId: string | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onRemoved(): void;
}) {
  const t = useT();
  const access = useAppAccess();
  const block = useBlockDraft(screen.id, blockId);
  // The app document's outdated translations, read once for the document and the locale.
  return (
    <AppOutdatedScope>
      <PathPart part={`screens:${screen.id}`}>
        {blockId && block ? (
          <PathPart part={`blocks:${block.id}`}>
            <BlockInspector
              key={block.id}
              docId={screen.id}
              block={block}
              access={access}
              headingRef={headingRef}
              readOnlyNote={t(SC.readOnly)}
              // Moments belong to the home screen; a block that has some elsewhere (the home
              // screen changed) keeps the section, so they can be cleared.
              placement={screen.id === app.homeScreenId || !!block.moments?.length}
            />
          </PathPart>
        ) : (
          <ScreenSettings screen={screen} app={app} headingRef={headingRef} onRemoved={onRemoved} />
        )}
      </PathPart>
    </AppOutdatedScope>
  );
}

/**
 * The screen itself, shown while no block is selected: its title, and its place in the app (the
 * tab bar, the More tab or nowhere, its icon there, whether the app opens on it), and deleting it.
 */
function ScreenSettings({
  screen,
  app,
  headingRef,
  onRemoved,
}: {
  screen: AppScreenDoc;
  app: AppDoc;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onRemoved(): void;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const [locale] = useContentLocale();
  const actions = useAppActions();
  const access = useAppAccess();
  const paths = useAppPaths();
  const disabled = access !== "edit";
  const name = screenName(t, screen, [locale, ...ctx.locales]);
  const tab = app.tabs.find((x) => x.screenId === screen.id);
  const more = app.more.find((x) => x.screenId === screen.id);
  const entry = tab ?? more;
  const list = tab ? "tabs" : more ? "more" : "none";
  const home = app.homeScreenId === screen.id;
  const HeadIcon = entry ? appIcon(entry.icon) : PanelsTopLeft;
  const announce = useAnnounce();
  const [refused, setRefused] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeRefused, setRemoveRefused] = useState<string | null>(null);
  useEffect(() => {
    setRefused(null);
    setRemoveRefused(null);
  }, [screen.id]);

  const remove = () => {
    try {
      actions.apply({ kind: "screen.remove", screenId: screen.id });
    } catch (err) {
      setRemoveRefused(err instanceof AppEditError ? err.code : "internal");
      return;
    }
    announce(t(SC.removed, { name }));
    onRemoved();
  };

  const place = (to: string) => {
    if (to === list) return;
    const tabs = app.tabs.filter((x) => x.screenId !== screen.id);
    const others = app.more.filter((x) => x.screenId !== screen.id);
    const moved: AppTabDoc = entry ?? {
      id: newBlockId(),
      screenId: screen.id,
      icon: iconFor(name),
    };
    if (to === "tabs") tabs.push(moved);
    if (to === "more") others.push(moved);
    const why = !tabs.length
      ? t(NV.lastTab)
      : tabs.length > APP_TABS_MAX
        ? t(NV.tabsFull, { max: APP_TABS_MAX })
        : others.length > APP_MORE_MAX
          ? t(NV.moreFull, { max: APP_MORE_MAX })
          : null;
    setRefused(why);
    if (!why) actions.update({ tabs, more: others });
  };
  const setIcon = (icon: AppTabDoc["icon"]) => {
    if (!entry) return;
    const key = tab ? "tabs" : "more";
    actions.update({ [key]: app[key].map((x) => (x.id === entry.id ? { ...x, icon } : x)) });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4">
            {/* eslint-disable-next-line react/static-components -- a component looked up, not made here */}
            <HeadIcon aria-hidden="true" />
          </span>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 flex-1 truncate text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <bdi>{name}</bdi>
          </h2>
          {home ? <Badge tone="primary">{t(SC.home)}</Badge> : null}
        </div>
        <p className="text-xs text-muted-foreground">
          {t(SC.blocks, { count: screen.blocks.length })}
        </p>
      </div>
      <div>
        <TranslatableText
          field={titleField}
          value={screen.title}
          help={t(SC.nameHelp)}
          check={(v) =>
            validateEntity(appScreenSchema, "AppScreen", [titleField], { ...screen, title: v })
              .title
          }
          onChange={(v) =>
            actions.apply({
              kind: "screen.update",
              screenId: screen.id,
              title: (v ?? {}) as Record<string, string>,
            })
          }
        />
      </div>
      <div className="flex flex-col gap-4 border-t pt-4" data-testid="app-screen-navigation">
        <p className={SECTION_TITLE}>{t(SC.navigation)}</p>
        <Choice
          legend={t(SC.place)}
          value={list}
          disabled={disabled}
          options={[
            { value: "tabs", label: t(SC.placeTabs) },
            { value: "more", label: t(SC.placeMore) },
            { value: "none", label: t(SC.placeNone) },
          ]}
          onChange={place}
        />
        {refused ? (
          <p role="alert" className="-mt-2 text-xs text-destructive">
            {refused}
          </p>
        ) : !entry ? (
          <p className="-mt-2 text-xs text-muted-foreground">{t(SC.notInTabs)}</p>
        ) : null}
        {entry ? <IconPicker value={entry.icon} disabled={disabled} onChange={setIcon} /> : null}
        <div className="flex flex-col items-start gap-2">
          {home ? (
            <p className="flex items-center gap-1.5 text-sm">
              <Home className="size-4 text-muted-foreground" aria-hidden="true" />
              {t(SC.isHome)}
            </p>
          ) : !disabled ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => actions.update({ homeScreenId: screen.id })}
            >
              <Home aria-hidden="true" />
              {t(SC.makeHome)}
            </Button>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {t(SC.navigationHelp)}{" "}
            <Link to={paths.navigation} className="ui-link font-medium">
              {t(SC.openNavigation)}
            </Link>
          </p>
        </div>
      </div>
      {!disabled ? (
        <div className="flex flex-col items-start gap-2 border-t pt-4">
          <Button variant="outline" size="sm" onClick={() => setRemoving(true)}>
            <Trash2 aria-hidden="true" />
            {t(SC.removeScreen)}
          </Button>
          {removeRefused ? (
            <p role="alert" className="text-xs text-destructive">
              {t(SC.refused, { reason: codeMessage(t, removeRefused) })}
            </p>
          ) : null}
        </div>
      ) : null}
      {removing ? (
        <RemoveScreenDialog
          screen={screen}
          app={app}
          name={name}
          navigation={paths.navigation}
          onClose={() => setRemoving(false)}
          onRemove={remove}
        />
      ) : null}
    </div>
  );
}
