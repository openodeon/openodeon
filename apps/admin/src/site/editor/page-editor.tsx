/**
 * The page editor: the outline, the live preview and the inspector, three
 * labelled regions laid out by the block editor's panes (`editor/panes.tsx`), as the app's screens
 * editor: the outline at the inline start, the preview in the middle, the inspector at the inline
 * end, each as tall as the window and scrolling by itself; too narrow for the three, they are
 * tabs, the preview first. Over the outline, a searchable picker of the site's pages opens another
 * page, as the app's screen picker. Each side pane folds away from the button in its own header, and the
 * choice is kept in this browser for the signed-in user.
 *
 * Selection is shared with the preview (a click in the frame selects, selecting a row reveals the
 * block) and mirrored in `?block=`; `?locale=` picks the content locale. Undo and redo are the
 * draft's stack of this page: the buttons of the site header, and Mod+Z and Shift+Mod+Z outside
 * text fields, where the browser's own undo applies.
 */
import { msg } from "@openodeon/i18n";
import { Badge, Button, Combobox, Tooltip } from "@openodeon/ui";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { CircleDashed, FileCog, House, PanelBottom, PanelTop, Plus } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useOrg } from "../../auth/session.tsx";
import { pickText, useEventCtx } from "../../content/context.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { PageHeader, useDocumentTitle, useWideMain } from "../../shell/page.tsx";
import {
  pageKey,
  useDraftActions,
  useEditHistory,
  useOpenDocument,
  usePageDraft,
  usePagesDraft,
} from "../draft/context.tsx";
import type { RenderOutcome } from "../../editor/preview/engine.ts";
import { PreviewPane } from "../preview/pane.tsx";
import { PUBLISHING_SECTION, useSitePaths } from "../publish/paths.ts";
import { SiteBackLink } from "../shell/back-link.tsx";
import { useContentLocale, useSelection } from "../../editor/state.tsx";
import { useSiteFieldContext } from "../shell/field-context.tsx";
import { Announcer, useAnnounce, useEditAccess } from "../../editor/announce.tsx";
import { NewPageDialog, NP } from "./new-page.tsx";
import { Inspector } from "./page-inspector.tsx";
import type { Where } from "../../editor/operations.ts";
import { Outline, OT, RegionRow, useBlockName } from "../../editor/outline.tsx";
import {
  EditorPanes,
  paneLayout,
  readPanes as readStoredPanes,
  ScrollArea,
  useElementWidth,
  type PaneTab,
  type Panes,
} from "../../editor/panes.tsx";
import { BlockPicker } from "../../editor/picker.tsx";
import { useSiteOrNull } from "./site-doc.ts";
import {
  NO_RENDER,
  PAGE_NOT_IN_NEXT,
  renderStateOf,
  type RenderState,
} from "../../editor/status.ts";
import { EditorFieldProvider } from "../../editor/widgets/context.ts";

export const PE = {
  missing: msg("admin.site.editor.missing", "This page does not exist any more."),
  back: msg("admin.site.editor.back", "Pages"),
  untitled: msg("admin.site.editor.untitled", "Untitled page"),
  home: msg("admin.site.editor.home", "Home page"),
  pages: msg("admin.site.editor.pages", "Pages of the site"),
  page: msg("admin.site.editor.page", "Page"),
  search: msg("admin.site.editor.search_pages", "Search the pages"),
  notInNextHelp: msg(
    "admin.site.editor.not_in_next_help",
    "Publishing the site leaves this page out. Turn on “Part of the next publish” in the page settings to include it.",
  ),
  outline: msg("admin.site.editor.tab.outline", "Blocks"),
  preview: msg("admin.site.editor.tab.preview", "Preview"),
  inspector: msg("admin.site.editor.tab.inspector", "Edit"),
  inspectorRegion: msg("admin.site.editor.inspector", "Selected block"),
  hideOutline: msg("admin.site.editor.hide_outline", "Hide the blocks"),
  showOutline: msg("admin.site.editor.show_outline", "Show the blocks"),
};

const panesKey = (userId: string) => `odeon.siteEditor.panes.${userId}`;

/** The panes the user folded, as this browser remembers them; both open by default. */
export function readPanes(userId: string): Panes {
  return readStoredPanes(panesKey(userId));
}

export function PageEditorScreen({ pageId }: { pageId: string }) {
  return (
    <Announcer>
      <PageEditor pageId={pageId} />
    </Announcer>
  );
}

function PageEditor({ pageId }: { pageId: string }) {
  const t = useT();
  const ctx = useEventCtx();
  const page = usePageDraft(pageId);
  const site = useSiteOrNull();
  const access = useEditAccess();
  const actions = useDraftActions();
  const announce = useAnnounce();
  const name = useBlockName();
  const [selection, select] = useSelection();
  const [locale, setLocale] = useContentLocale();
  const search = useSearch({ strict: false }) as { block?: string; locale?: string };
  const navigate = useNavigate();
  useOpenDocument(pageKey(pageId));
  useOpenDocument("site");
  const title = page
    ? (pickText(page.title, [locale, ...ctx.locales]) ?? t(PE.untitled))
    : undefined;
  useDocumentTitle(title);

  // `?block=` and `?locale=` on arrival.
  const applied = useRef<string | null>(null);
  // The render that applies them still holds the old selection and locale: the address waits.
  const justApplied = useRef(false);
  const onArrival = useEffectEvent(() => {
    if (!page || applied.current === pageId) return;
    applied.current = pageId;
    justApplied.current = true;
    if (search.locale && ctx.locales.includes(search.locale)) setLocale(search.locale);
    else if (access === "translate" && locale === ctx.defaultLocale && ctx.locales.length > 1)
      // A translator edits the other languages; the default one shows as the source.
      setLocale(ctx.locales.find((l) => l !== ctx.defaultLocale)!);
    const found =
      search.block &&
      (page.blocks ?? []).some(
        (b) => b.id === search.block || b.children?.some((c) => c.id === search.block),
      );
    select(found ? { blockId: search.block! } : null);
  });
  useEffect(() => onArrival(), [page, pageId]);

  // The selection and the locale in the address, so a link opens the same block.
  const blockId = selection && "blockId" in selection ? (selection.blockId ?? null) : null;
  const region = selection && "region" in selection ? selection.region : null;
  const toAddress = useEffectEvent(() => {
    if (applied.current !== pageId) return;
    if (justApplied.current) {
      justApplied.current = false;
      return;
    }
    const next = {
      block: blockId ?? undefined,
      locale: locale !== ctx.defaultLocale ? locale : undefined,
    };
    if (next.block === search.block && next.locale === search.locale) return;
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({ ...prev, ...next }),
      replace: true,
    } as never);
  });
  useEffect(() => toAddress(), [blockId, locale, pageId]);

  // A pending edit is sent when the selection changes.
  useEffect(() => {
    void actions.flush();
  }, [blockId, actions]);

  // Undo and redo of this page's stack: the header's buttons, and the keys outside text fields.
  useEditHistory(pageKey(pageId), access !== "read");

  // What the last render said about each block, kept while it says the same.
  const [render, setRender] = useState<RenderState>(NO_RENDER);
  const onRendered = useCallback((outcome: RenderOutcome) => {
    const next = renderStateOf(outcome);
    setRender((prev) => {
      const same =
        prev.moment === next.moment &&
        [...(prev.shown ?? [])].join() === [...(next.shown ?? [])].join() &&
        [...prev.errors].join() === [...next.errors].join() &&
        (prev.shown === null) === (next.shown === null);
      return same ? prev : next;
    });
  }, []);

  // The picker, and where its block goes.
  const [adding, setAdding] = useState<Where | null>(null);
  const [focusRow, setFocusRow] = useState<{ id: string; n: number } | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // A visual editor opens on what it edits: the preview.
  const [tab, setTab] = useState<PaneTab>("preview");
  const inspect = useCallback(() => {
    setTab("inspector");
    requestAnimationFrame(() => headingRef.current?.focus());
  }, []);

  useWideMain();
  const pagesPath = useSitePaths().pages;
  const userId = useOrg().member.userId;
  const [root, width] = useElementWidth<HTMLDivElement>();
  const layout = paneLayout(width);
  const tabs = layout === "tabs";

  // A link to the page's publishing settings (the publish dialog's, when the home page is left
  // out): the page settings in the inspector, with the switch in view.
  const hash = useLocation({ select: (l) => l.hash });
  const toPublishing = !!page && hash === PUBLISHING_SECTION;
  useEffect(() => {
    if (!toPublishing) return;
    select({ page: true });
    setTab("inspector");
    const frame = requestAnimationFrame(() => {
      const section = document.getElementById(PUBLISHING_SECTION);
      section?.scrollIntoView?.({ block: "start" });
      section?.querySelector<HTMLElement>('[role="switch"]')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [toPublishing, select]);

  const fieldContext = useSiteFieldContext();

  if (!page) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-muted-foreground">{t(PE.missing)}</p>
        <BackToPages />
      </div>
    );
  }

  const blocks = page.blocks ?? [];
  // In the tabs, choosing something in the outline opens where it is edited.
  const pick = (s: Parameters<typeof select>[0]) => {
    select(s);
    if (tabs) setTab("inspector");
  };
  const localesFirst = [locale, ...ctx.locales.filter((l) => l !== locale)];
  const outline = (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <PagePicker current={pageId} homePageId={site?.homePageId as string | undefined} />
      <section aria-label={t(OT.region)} className="flex min-h-0 flex-1 flex-col">
        <ScrollArea className="-m-1 flex-1" scrollerClassName="p-1">
          <Outline
            docId={pageId}
            top={
              <>
                <RegionRow
                  icon={<PanelTop aria-hidden="true" />}
                  label={t(OT.header)}
                  current={region === "header"}
                  onClick={() => pick({ region: "header" })}
                />
                <RegionRow
                  icon={<FileCog aria-hidden="true" />}
                  label={t(OT.page)}
                  current={selection ? "page" in selection : true}
                  onClick={() => pick({ page: true })}
                />
              </>
            }
            bottom={
              <RegionRow
                icon={<PanelBottom aria-hidden="true" />}
                label={t(OT.footer)}
                current={region === "footer"}
                onClick={() => pick({ region: "footer" })}
              />
            }
            blocks={blocks}
            access={access}
            locales={localesFirst}
            locale={locale}
            defaultLocale={ctx.defaultLocale}
            render={render}
            onAdd={setAdding}
            onInspect={inspect}
            onPick={() => tabs && setTab("inspector")}
            focus={focusRow}
          />
        </ScrollArea>
      </section>
    </div>
  );
  // Escape that nothing in the inspector used goes back to the block's row, as from the frame.
  const backToOutline = () => {
    const id = blockId ?? blocks[0]?.id;
    const row = id ? document.querySelector<HTMLElement>(`[data-block-row="${id}"]`) : null;
    if (tabs) setTab("outline");
    requestAnimationFrame(() => row?.focus());
  };
  const inspector = (
    <div
      onBlur={() => void actions.flush()}
      onKeyDown={(e) => {
        // Not from a popup rendered elsewhere (a picker's list), which Escape closes.
        if (e.key !== "Escape" || e.defaultPrevented) return;
        if (e.currentTarget.contains(e.target as Node)) backToOutline();
      }}
    >
      <Inspector pageId={pageId} access={access} headingRef={headingRef} />
    </div>
  );
  const preview = (
    <PreviewPane
      pageId={pageId}
      onRendered={onRendered}
      onEscape={backToOutline}
      className="min-h-0"
    />
  );

  const isHome = site?.homePageId === pageId;
  return (
    <EditorFieldProvider value={fieldContext}>
      <div ref={root} className="flex min-w-0 flex-col gap-3">
        {/* The way back, the title and its mark are the end of the top bar's path. */}
        <PageHeader
          heading="h2"
          title={
            <>
              {isHome ? (
                <Tooltip content={t(PE.home)}>
                  <span
                    role="img"
                    aria-label={t(PE.home)}
                    className="me-1.5 inline-block align-[-0.125em] text-muted-foreground"
                    data-testid="page-home-mark"
                  >
                    <House className="size-4" aria-hidden="true" />
                  </span>
                </Tooltip>
              ) : null}
              <span lang={locale}>{title}</span>
            </>
          }
          back={{ to: pagesPath, label: t(PE.back) }}
          badge={
            // The one thing about this page to act on before publishing; the site's published
            // state is beside Publish. Under the desktop width the mark keeps its icon.
            page.status !== "published" ? (
              <Tooltip content={t(PE.notInNextHelp)}>
                <span tabIndex={0} className="flex rounded-full max-sm:hidden">
                  <Badge tone="neutral" data-testid="page-not-in-next">
                    <CircleDashed aria-hidden="true" />
                    <span className="max-xl:sr-only">{t(PAGE_NOT_IN_NEXT)}</span>
                  </Badge>
                </span>
              </Tooltip>
            ) : undefined
          }
        />
        <EditorPanes
          layout={layout}
          width={width}
          storageKey={panesKey(userId)}
          tab={tab}
          onTabChange={setTab}
          labels={{
            structure: t(PE.outline),
            preview: t(PE.preview),
            inspector: t(PE.inspector),
            hideStructure: t(PE.hideOutline),
            showStructure: t(PE.showOutline),
          }}
          structure={outline}
          structureScrollsItself
          preview={preview}
          inspector={inspector}
          inspectorRegion={t(PE.inspectorRegion)}
        />
      </div>
      <BlockPicker
        pageId={pageId}
        open={adding !== null}
        onOpenChange={(o) => !o && setAdding(null)}
        inside={!!adding?.parentId}
        onPick={(block) => {
          if (!adding) return;
          try {
            actions.addBlock(pageId, block, adding);
          } catch {
            return;
          }
          setAdding(null);
          select({ blockId: block.id });
          // After the dialog gave focus back to what opened it (Radix does so in a timeout): the
          // new block's row, or, in the tabs, its form.
          setTimeout(
            () => (tabs ? inspect() : setFocusRow((f) => ({ id: block.id, n: (f?.n ?? 0) + 1 }))),
            30,
          );
          announce(t(OT.added, { name: name(block) }));
        }}
      />
    </EditorFieldProvider>
  );
}

function BackToPages() {
  const t = useT();
  return <SiteBackLink to={useSitePaths().pages} label={t(PE.back)} />;
}

/**
 * The page being edited: a searchable picker of the site's pages, each with its address, and a
 * button that adds one. It stays put over the blocks, which scroll by themselves.
 */
function PagePicker({ current, homePageId }: { current: string; homePageId: string | undefined }) {
  const t = useT();
  const ctx = useEventCtx();
  const access = useEditAccess();
  const pages = usePagesDraft();
  const paths = useSitePaths();
  const navigate = useNavigate();
  const [locale] = useContentLocale();
  const [creating, setCreating] = useState(false);
  const locales = [locale, ...ctx.locales.filter((l) => l !== locale)];
  return (
    <section aria-label={t(PE.pages)} className="flex shrink-0 items-center gap-1">
      <Combobox
        className="flex-1"
        label={t(PE.page)}
        options={pages.map((p) => ({
          value: p.id,
          label: pickText(p.title, locales) ?? t(PE.untitled),
          hint: p.id === homePageId ? "/" : `/${pickText(p.slug, [ctx.defaultLocale]) ?? ""}`,
        }))}
        value={current}
        onChange={(id) => {
          if (id && id !== current) void navigate({ to: paths.page(id).to });
        }}
        placeholder={t(PE.page)}
        searchPlaceholder={t(PE.search)}
      />
      {access === "edit" ? (
        <>
          <Tooltip content={t(NP.open)}>
            <Button
              size="icon-sm"
              variant="ghost"
              className="shrink-0"
              aria-label={t(NP.open)}
              onClick={() => setCreating(true)}
            >
              <Plus aria-hidden="true" />
            </Button>
          </Tooltip>
          <NewPageDialog open={creating} onOpenChange={setCreating} />
        </>
      ) : null}
    </section>
  );
}
