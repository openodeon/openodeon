/**
 * The live preview of a page: the draft compiled and rendered in the browser, posted
 * into the sandboxed frame, which morphs in place. The bar above the frame picks the device
 * width, the moment and the content locale. A click in the frame selects; selecting elsewhere
 * reveals the block in the frame.
 */
import { msg } from "@openodeon/i18n";
import { splitLocale } from "@openodeon/renderer-web";
import type { PreviewTarget } from "@openodeon/renderer-web/preview-messages";
import { blockRegistry, type LayoutSnapshot, type Moment } from "@openodeon/schema";
import { Alert, Button, Spinner, ToggleGroup, ToggleGroupItem, cn } from "@openodeon/ui";
import { useNavigate, useParams } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, Monitor, Smartphone, Tablet } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useLatest } from "../../shell/latest.ts";
import { useDraftStore } from "../draft/context.tsx";
import { SharePreviewDialog } from "../publish/share-preview.tsx";
import type { DraftStore } from "../draft/store.ts";
import {
  DEVICES,
  fitDevice,
  sameSelection,
  useEditorStateStore,
  usePreviewControls,
  type Device,
} from "../../editor/state.tsx";
import { usePreviewEngine, type Engine } from "../../editor/preview/context.tsx";
import type { RenderOutcome, RenderRequest } from "../../editor/preview/engine.ts";
import { PB, PreviewBar } from "../../editor/preview-bar.tsx";
import { LivePreview } from "../../editor/preview/live-preview.ts";
import { recordTiming } from "../../editor/preview/timings.ts";

export const PV = {
  region: msg("admin.site.preview.region", "Preview"),
  frame: msg("admin.site.preview.frame", "Preview of the page"),
  device: msg("admin.site.preview.device", "Device"),
  desktop: msg("admin.site.preview.device.desktop", "Desktop"),
  tablet: msg("admin.site.preview.device.tablet", "Tablet"),
  phone: msg("admin.site.preview.device.phone", "Phone"),
  loading: msg("admin.site.preview.loading", "Starting the preview…"),
  wasmTitle: msg("admin.site.preview.wasm.title", "The preview could not start"),
  wasmBody: msg(
    "admin.site.preview.wasm.body",
    "This browser did not load the site engine (WebAssembly). Editing and saving still work.",
  ),
  chunkTitle: msg("admin.site.preview.chunk.title", "A new version of the admin is installed"),
  chunkBody: msg("admin.site.preview.chunk.body", "Reload the page to see the preview."),
  otherTitle: msg("admin.site.preview.failed.title", "The preview could not start"),
  retry: msg("admin.site.preview.retry", "Try again"),
  openPreview: msg("admin.site.preview.open", "Open preview"),
  reload: msg("admin.site.preview.reload", "Reload"),
  frameTitle: msg("admin.site.preview.frame_error", "The preview could not show this version"),
  fallbackTitle: msg("admin.site.preview.fallback.title", "Showing the last saved version"),
  fallbackBody: msg(
    "admin.site.preview.fallback.body",
    "The draft could not be compiled in this tab ({code}). The preview follows saves, not keystrokes.",
  ),
  outdatedTitle: msg("admin.site.preview.outdated.title", "This tab is older than the server"),
  outdatedBody: msg(
    "admin.site.preview.outdated.body",
    "The page holds blocks this version of the admin does not know. Reload to see them.",
  ),
  failedBody: msg(
    "admin.site.preview.failed.body",
    "Neither the draft nor the saved version could be shown ({code}).",
  ),
  detail: msg("admin.site.preview.detail", "Showing {path}, read-only."),
  notFound: msg("admin.site.preview.not_found", "No page answers {path}."),
  back: msg("admin.site.preview.back", "Back to the page"),
  ...PB,
};

export interface PreviewPaneProps {
  /** The page compiled whole and shown. */
  pageId: string;
  /** Called after each render: the blocks that rendered nothing, the path shown. */
  onRendered?(outcome: RenderOutcome): void;
  /** Escape that nothing in the frame used: give focus back to the outline. */
  onEscape?(): void;
  className?: string;
  /** Extra controls in the bar above the frame (the page shown, on the theme screen). */
  toolbar?: ReactNode;
}

type Notice =
  | { kind: "fallback"; code: string }
  | { kind: "outdated" }
  | { kind: "failed"; code: string }
  | null;

/** Whether the draft holds a block type this bundle does not know. */
function knowsEveryBlock(store: DraftStore): boolean {
  return store
    .pages()
    .every((p) =>
      (p.blocks ?? []).every(
        (b) =>
          blockRegistry.get(b.type) && (b.children ?? []).every((c) => blockRegistry.get(c.type)),
      ),
    );
}

export function PreviewPane({
  pageId,
  onRendered,
  onEscape,
  className,
  toolbar,
}: PreviewPaneProps) {
  const t = useT();
  const { can } = useOrg();
  const { state, retry, retain } = usePreviewEngine();
  const [sharing, setSharing] = useState(false);
  useEffect(() => retain(), [retain]);
  const engine = state.status === "ready" ? state.engine : null;
  return (
    <section
      aria-label={t(PV.region)}
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col gap-2", className)}
    >
      {/* The caller's controls stay within reach while there is no frame to put them beside. */}
      {!engine && toolbar ? <div className="flex justify-end">{toolbar}</div> : null}
      {state.status === "failed" ? (
        state.reason === "chunk" ? (
          <Alert
            tone="warning"
            title={t(PV.chunkTitle)}
            action={
              <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
                {t(PV.reload)}
              </Button>
            }
          >
            {t(PV.chunkBody)}
          </Alert>
        ) : (
          <Alert
            tone="warning"
            title={t(state.reason === "wasm" ? PV.wasmTitle : PV.otherTitle)}
            action={
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={retry}>
                  {t(PV.retry)}
                </Button>
                {/* The site process renders the draft from a preview link. */}
                {can("site:write") ? (
                  <Button size="sm" variant="outline" onClick={() => setSharing(true)}>
                    <ExternalLink aria-hidden="true" />
                    {t(PV.openPreview)}
                  </Button>
                ) : null}
                <SharePreviewDialog open={sharing} onOpenChange={setSharing} />
              </div>
            }
          >
            <span data-testid="preview-failure" data-reason={state.reason}>
              {state.reason === "wasm" ? t(PV.wasmBody) : errorMessage(t, state.error)}
            </span>
          </Alert>
        )
      ) : engine ? (
        <LiveFrame
          engine={engine}
          pageId={pageId}
          {...(onRendered ? { onRendered } : {})}
          {...(onEscape ? { onEscape } : {})}
          toolbar={toolbar}
        />
      ) : (
        <div className="flex flex-1 items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
          <Spinner />
          {t(PV.loading)}
        </div>
      )}
    </section>
  );
}

function LiveFrame({
  engine,
  pageId,
  onRendered,
  onEscape,
  toolbar,
}: {
  engine: Engine;
  pageId: string;
  onRendered?(outcome: RenderOutcome): void;
  onEscape?(): void;
  toolbar?: ReactNode;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const store = useDraftStore();
  const editor = useEditorStateStore();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as Record<string, string>;
  const { device, setDevice } = usePreviewControls();
  const [frameKey, setFrameKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [frameError, setFrameError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [shown, setShown] = useState<{ path: string; status: number; moment: Moment } | null>(null);
  /** A path other than the page's own, opened from a link in the frame. */
  const [away, setAway] = useState<{ path: string; query: string } | null>(null);
  const latest = useLatest({ pageId, away, onRendered, locales: ctx.event.locales });
  const fallback = useRef<{ key: string; snapshot: LayoutSnapshot } | null>(null);

  const event = ctx.event;
  const render = useCallback(async (): Promise<string | null> => {
    const site = store.site();
    if (!site) return null;
    const { locale: l, moment: m } = editor.get();
    const { pageId: id, away: a } = latest.current;
    const req: RenderRequest = {
      docs: { site, pages: store.pages(), strings: store.strings() },
      pageId: id,
      locale: l,
      moment: m,
      now: new Date(),
      ...(a ? { path: a.path, query: a.query } : {}),
    };
    let outcome: RenderOutcome;
    try {
      outcome = await engine.render(req);
      setNotice(null);
    } catch (error) {
      if ((error as Error)?.name !== "CompileFailure") throw error;
      const code = (error as { code: string }).code;
      // The saved draft, compiled by the server: it follows saves, not keystrokes.
      const key = `${l}\n${store.base("site")?.updatedAt}\n${store
        .pages()
        .map((p) => store.base(`page:${p.id}`)?.updatedAt)
        .join()}`;
      try {
        if (fallback.current?.key !== key) {
          const snapshot = (await api.site.preview({
            event: event.id,
            locale: l,
          } as never)) as unknown as LayoutSnapshot;
          fallback.current = { key, snapshot };
        }
        const { docs: _docs, ...rest } = req;
        outcome = await engine.renderSnapshot(fallback.current.snapshot, rest);
        setNotice(knowsEveryBlock(store) ? { kind: "fallback", code } : { kind: "outdated" });
      } catch (err) {
        setNotice({ kind: "failed", code: (err as { code?: string })?.code ?? code });
        return null;
      }
    }
    recordTiming(outcome.timings);
    // A keystroke re-renders the pane only when what its controls show changed.
    setShown((s) =>
      s?.path === outcome.path && s.status === outcome.status && s.moment === outcome.moment
        ? s
        : { path: outcome.path, status: outcome.status, moment: outcome.moment },
    );
    latest.current.onRendered?.(outcome);
    // A link opened another page of the site: edit that page instead.
    if (a && outcome.kind === "page" && outcome.pageId && outcome.pageId !== id) {
      setAway(null);
      void navigate({
        to: "/o/$org/e/$event/ed/$edition/site/pages/$page",
        params: { ...params, page: outcome.pageId } as never,
      });
    }
    return outcome.html;
  }, [engine, store, editor, event.id, navigate, params, latest]);

  const latestRender = useLatest(render);
  const latestEscape = useLatest(onEscape);
  const preview = useMemo(
    () =>
      new LivePreview({
        render: () => latestRender.current(),
        onSelect: (target: PreviewTarget) => editor.set({ selection: target }),
        onOpen: (path, query) => {
          const split = splitLocale(path, latest.current.locales);
          if (split.locale !== editor.get().locale) editor.set({ locale: split.locale });
          setAway({ path: split.path, query });
        },
        onEscape: () => latestEscape.current?.(),
        onReplace: () => setFrameKey((k) => k + 1),
        onFrameError: (message) => setFrameError(message || "morph"),
        onBusy: setBusy,
        onRenderError: (error) =>
          setNotice({ kind: "failed", code: String((error as Error)?.message ?? error) }),
      }),
    // One controller per pane; the callbacks read the latest values through refs.
    [editor, latest, latestRender, latestEscape],
  );

  useEffect(() => () => preview.dispose(), [preview]);
  // Re-render on every change of the draft, of the feeds, of the locale or the moment.
  useEffect(() => store.subscribe(() => preview.invalidate()), [store, preview]);
  useEffect(() => engine.feeds.onChange(() => preview.invalidate()), [engine, preview]);
  useEffect(() => {
    let last = editor.get();
    return editor.subscribe(() => {
      const next = editor.get();
      if (next.locale !== last.locale || next.moment !== last.moment) preview.invalidate();
      if (!sameSelection(next.selection, last.selection)) {
        const s = next.selection;
        preview.reveal(s && !("page" in s) ? s : null);
      }
      last = next;
    });
  }, [editor, preview]);
  useEffect(() => {
    setAway(null);
    preview.invalidate();
  }, [pageId, preview]);
  useEffect(() => preview.invalidate(), [away, preview]);

  const attach = useCallback(
    (el: HTMLIFrameElement | null) => {
      if (el) preview.attach(el);
    },
    [preview],
  );

  // Scale the device width down to the pane.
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
  // `auto` shows the widest device the pane keeps legible.
  const shownDevice = device === "auto" ? fitDevice(size.width) : device;
  const width = DEVICES[shownDevice];
  const scale = size.width ? Math.min(1, size.width / width) : 1;
  // A device narrower than the pane sits in its middle.
  const inset = size.width ? Math.max(0, (size.width - width * scale) / 2) : 0;

  return (
    <>
      {/* The controls sit in a bar above the frame, never over the page it shows. */}
      <PreviewBar
        label={t(PV.region)}
        shownMoment={shown?.moment ?? null}
        busy={busy}
        start={
          <>
            <ToggleGroup
              type="single"
              value={shownDevice}
              onValueChange={(v) => v && setDevice(v as Device)}
              aria-label={t(PV.device)}
              className="rounded-[1.125rem] bg-muted p-0.5"
            >
              <ToggleGroupItem value="desktop" aria-label={t(PV.desktop)}>
                <Monitor aria-hidden="true" />
              </ToggleGroupItem>
              <ToggleGroupItem value="tablet" aria-label={t(PV.tablet)}>
                <Tablet aria-hidden="true" />
              </ToggleGroupItem>
              <ToggleGroupItem value="phone" aria-label={t(PV.phone)}>
                <Smartphone aria-hidden="true" />
              </ToggleGroupItem>
            </ToggleGroup>
            {toolbar}
          </>
        }
      />
      {notice ? <PreviewNotice notice={notice} /> : null}
      {away && shown ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Button variant="outline" size="sm" onClick={() => setAway(null)}>
            <ArrowLeft aria-hidden="true" />
            {t(PV.back)}
          </Button>
          {t(shown.status === 404 ? PV.notFound : PV.detail, { path: shown.path })}
        </div>
      ) : null}
      {frameError ? (
        <Alert
          tone="danger"
          title={t(PV.frameTitle)}
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setFrameError(null);
                setFrameKey((k) => k + 1);
              }}
            >
              {t(PV.reload)}
            </Button>
          }
        >
          {frameError}
        </Alert>
      ) : null}
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden rounded-md border bg-muted">
        {/* A served file and not `srcdoc`, which would inherit the admin's policy. No
            `allow-same-origin`: the frame's origin is opaque, so markup the renderer let through
            cannot read the session cookie, call `/v1` or reach the admin's DOM. */}
        <iframe
          key={frameKey}
          ref={attach}
          title={t(PV.frame)}
          src={`${import.meta.env.BASE_URL}preview.html`}
          sandbox="allow-scripts"
          data-testid="site-preview-frame"
          className="absolute top-0 border-0 bg-white"
          style={{
            insetInlineStart: `${inset}px`,
            width: `${width}px`,
            height: `${size.height ? size.height / scale : 600}px`,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        />
      </div>
    </>
  );
}

function PreviewNotice({ notice }: { notice: NonNullable<Notice> }) {
  const t = useT();
  if (notice.kind === "outdated")
    return (
      <Alert
        tone="warning"
        title={t(PV.outdatedTitle)}
        action={
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            {t(PV.reload)}
          </Button>
        }
      >
        {t(PV.outdatedBody)}
      </Alert>
    );
  if (notice.kind === "fallback")
    return (
      <Alert tone="info" title={t(PV.fallbackTitle)}>
        {t(PV.fallbackBody, { code: notice.code })}
      </Alert>
    );
  return (
    <Alert tone="danger" title={t(PV.otherTitle)}>
      {t(PV.failedBody, { code: notice.code })}
    </Alert>
  );
}
