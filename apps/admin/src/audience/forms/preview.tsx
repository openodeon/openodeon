/**
 * The live preview of the form builder: the form as it is being edited, saved or not, drawn by
 * the website's own renderer (`renderFormPreview`, through the preview engine) in the sandboxed
 * frame the site editor uses, which morphs in place so a keystroke keeps the scroll position and
 * the step shown.
 *
 * The look is the event's: its live web snapshot when the website is published, else its app
 * snapshot (the published app's theme, or the built-in one), the same choice the form's own page
 * makes on the site. One row above the frame picks where the form is seen (a phone, a web page,
 * inside a page) and its state (being filled in, refused, sent, closed); the line under it holds
 * a light or dark ground and the ways out (enlarge, the form's own page). A phone is drawn whole,
 * at a phone's proportions, as large as the pane lets it be. Where and which state are the
 * builder's to hold: it shows the sent state while the ending is edited, and the
 * pane beside the form and the one opened over the page show the same. The language is the one
 * being edited. The element whose card is open is outlined and scrolled to.
 *
 * Nothing is sent from the frame: the renderer's runtime posts nothing there.
 */
import { FORM_FIELD_KEY, type LayoutSnapshot } from "@openodeon/schema";
import { Alert, Button, Spinner, ToggleGroup, ToggleGroupItem, cn } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Maximize2, Monitor, Moon, PanelTop, Smartphone, Sun } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api, errorCode } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useBoxSize } from "../../shell/box-size.ts";
import { useLatest } from "../../shell/latest.ts";
import { formKeys, formLinkQuery } from "./queries.ts";
import {
  PreviewEngineProvider,
  usePreviewEngine,
  type Engine,
  type EngineLoader,
} from "../../editor/preview/context.tsx";
import { LivePreview } from "../../editor/preview/live-preview.ts";
import type { Values } from "../../forms/schema-form.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { sampleErrors, type FormElement } from "./model.ts";
import { FF, FP } from "./strings.ts";

/** Loads the engine in place of the real one: a fake, in tests. */
export const FormPreviewEngine = createContext<EngineLoader | undefined>(undefined);

export type PreviewWhere = "phone" | "web" | "block";
export type PreviewShown = "filling" | "errors" | "sent" | "closed";
type Where = PreviewWhere;
type Shown = PreviewShown;
/** Where the form is seen and in which state. */
export interface PreviewView {
  where: PreviewWhere;
  shown: PreviewShown;
}
type Scheme = "light" | "dark";

/** The width the form is drawn at, before it is scaled to the pane. */
const WIDTHS: Record<Where, number> = { phone: 390, web: 768, block: 640 };
/** The outline drawn around a phone's screen, and the air around the phone. */
const BEZEL = 10;
const PHONE_GAP = 16;
/** The height of a phone's screen: with its width, the proportions it is drawn at. */
const PHONE_HEIGHT = 844;
/** How long the builder is left alone before the preview draws again. */
export const PREVIEW_DELAY_MS = 150;

const NIL = "00000000-0000-0000-0000-000000000000";

/**
 * The event's look in a locale: its live web snapshot, else its app snapshot, as the form's own
 * page reads it on the site.
 */
async function lookSnapshot(event: string, locale: string): Promise<LayoutSnapshot> {
  let name: string;
  try {
    ({ name } = await api.snapshots.current({ event, locale, surface: "web" }));
  } catch (error) {
    if (errorCode(error) !== "site_not_published") throw error;
    ({ name } = await api.snapshots.current({ event, locale, surface: "app" }));
  }
  return (await api.snapshots.get(name)) as unknown as LayoutSnapshot;
}

/** How long the frame is held on the element just opened, before it scrolls freely again. */
const SNAP_MS = 600;

/**
 * The rules that mark the open element, put in the document the frame is given: its outline, and
 * with `snap`, for a moment, the one place the document may rest, which scrolls it there. The
 * frame's own document cannot be reached to scroll it (its origin is opaque).
 */
function outlined(html: string, key: string | null, snap: boolean): string {
  if (!key || !FORM_FIELD_KEY.test(key)) return html;
  const at = `[data-odeon-field="${key}"]`;
  const rule =
    `${at}{outline:2px solid color-mix(in srgb,currentColor 60%,transparent);outline-offset:8px;border-radius:6px}` +
    (snap
      ? `html{scroll-snap-type:y mandatory}${at}{scroll-snap-align:start;scroll-margin-top:6rem}`
      : "");
  return html.replace("</head>", `<style data-builder-outline>${rule}</style></head>`);
}

export interface FormPreviewProps {
  /** The form's values as the editor holds them, saved or not. */
  draft: Values;
  /** The stored form's id; absent for a form not created yet. */
  formId?: string | undefined;
  /** The form is public: its real page can be opened. */
  published: boolean;
  /** The language being edited. */
  locale: string;
  /** The key of the element whose card is open. */
  open: string | null;
  /** Where the form is seen and in which state, and what changes either. */
  view: PreviewView;
  onView(next: Partial<PreviewView>): void;
  className?: string;
  /** Opens the preview in a large dialog; absent where it is in one already. */
  onEnlarge?: () => void;
}

export function FormPreview(props: FormPreviewProps) {
  const ctx = useEventCtx();
  const { org } = useOrg();
  const load = useContext(FormPreviewEngine);
  const lookKey = useMemo(() => formKeys.previewLook(org.id, ctx.event.id), [org.id, ctx.event.id]);
  return (
    <PreviewEngineProvider
      key={ctx.edition?.id ?? ""}
      event={ctx.event}
      edition={ctx.edition}
      // A publish of the website or the app changes the look: read it again.
      statusKey={lookKey}
      {...(load ? { load } : {})}
    >
      <Pane {...props} />
    </PreviewEngineProvider>
  );
}

function Pane({
  draft,
  formId,
  published,
  locale,
  open,
  view: { where, shown },
  onView,
  className,
  onEnlarge,
}: FormPreviewProps) {
  const t = useT();
  const ctx = useEventCtx();
  const { org } = useOrg();
  const { state, retry, retain } = usePreviewEngine();
  useEffect(() => retain(), [retain]);
  const engine = state.status === "ready" ? state.engine : null;
  const [scheme, setScheme] = useState<Scheme | "">("");
  const look = useQuery({
    queryKey: formKeys.previewLookIn(org.id, ctx.event.id, locale),
    queryFn: () => lookSnapshot(ctx.event.id, locale),
    staleTime: 60_000,
    retry: false,
  });
  const link = useQuery({
    ...formLinkQuery(org.id, formId, String(draft.key ?? "")),
    enabled: published && !!formId,
  });
  const fields = (Array.isArray(draft.fields) ? draft.fields : []) as FormElement[];
  const failure =
    state.status === "failed"
      ? state.reason === "wasm" || state.reason === "chunk"
        ? t(FP.failed)
        : errorMessage(t, state.error)
      : look.error
        ? errorMessage(t, look.error)
        : null;

  return (
    <section
      aria-label={t(FP.region)}
      className={cn("flex min-h-0 min-w-0 flex-col gap-2", className)}
      data-testid="form-preview"
    >
      {/* The labels of "where" show from the width that holds both groups on one row. */}
      <div className="@container flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          type="single"
          value={where}
          onValueChange={(v) => v && onView({ where: v as Where })}
          aria-label={t(FP.where)}
        >
          <ToggleGroupItem value="phone" title={t(FP.phone)}>
            <Smartphone aria-hidden="true" className="size-4" />
            <span className="@max-2xl:sr-only">{t(FP.phone)}</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="web" title={t(FP.web)}>
            <Monitor aria-hidden="true" className="size-4" />
            <span className="@max-2xl:sr-only">{t(FP.web)}</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="block" title={t(FP.block)}>
            <PanelTop aria-hidden="true" className="size-4" />
            <span className="@max-2xl:sr-only">{t(FP.block)}</span>
          </ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup
          type="single"
          value={shown}
          onValueChange={(v) => v && onView({ shown: v as Shown })}
          aria-label={t(FP.state)}
        >
          <ToggleGroupItem value="filling">{t(FP.filling)}</ToggleGroupItem>
          <ToggleGroupItem value="errors">{t(FP.errors)}</ToggleGroupItem>
          <ToggleGroupItem value="sent">{t(FP.sent)}</ToggleGroupItem>
          <ToggleGroupItem value="closed">{t(FP.closed)}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {failure ? (
        <Alert
          tone="warning"
          title={t(FP.failed)}
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => (state.status === "failed" ? retry() : void look.refetch())}
            >
              {t(FP.retry)}
            </Button>
          }
        >
          <span data-testid="form-preview-failure">
            {failure === t(FP.failed) ? null : failure}
          </span>
        </Alert>
      ) : engine?.renderForm && look.data ? (
        <Frame
          engine={engine}
          snapshot={look.data}
          draft={draft}
          formId={formId}
          locale={locale}
          open={open}
          where={where}
          shown={shown}
          scheme={scheme || undefined}
          hint={fields.length ? null : t(FP.noFields)}
        />
      ) : (
        <div className="flex min-h-48 flex-1 items-center justify-center gap-2 rounded-lg border bg-muted p-10 text-sm text-muted-foreground">
          <Spinner />
          {t(FP.loading)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <p className="min-w-40 flex-1 text-pretty">{t(FP.caption)}</p>
        {onEnlarge ? (
          <button
            type="button"
            onClick={onEnlarge}
            className="ui-link inline-flex items-center gap-1 rounded-sm font-medium"
            data-testid="form-preview-enlarge"
          >
            <Maximize2 aria-hidden="true" className="size-3" />
            {t(FP.enlarge)}
          </button>
        ) : null}
        {link.data?.url ? (
          <a
            href={link.data.url}
            target="_blank"
            rel="noreferrer"
            className="ui-link inline-flex items-center gap-1 font-medium"
          >
            {t(FP.openForm)}
            <ExternalLink aria-hidden="true" className="size-3" />
          </a>
        ) : null}
        <ToggleGroup
          type="single"
          value={scheme}
          onValueChange={(v) => setScheme(v as Scheme | "")}
          aria-label={t(FP.scheme)}
          className="shrink-0"
        >
          <ToggleGroupItem value="light" aria-label={t(FP.light)} title={t(FP.light)}>
            <Sun aria-hidden="true" className="size-4" />
          </ToggleGroupItem>
          <ToggleGroupItem value="dark" aria-label={t(FP.dark)} title={t(FP.dark)}>
            <Moon aria-hidden="true" className="size-4" />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </section>
  );
}

function Frame({
  engine,
  snapshot,
  draft,
  formId,
  locale,
  open,
  where,
  shown,
  scheme,
  hint,
}: {
  engine: Engine;
  snapshot: LayoutSnapshot;
  draft: Values;
  formId: string | undefined;
  locale: string;
  open: string | null;
  where: Where;
  shown: Shown;
  scheme: Scheme | undefined;
  hint: string | null;
}) {
  const t = useT();
  const [frameKey, setFrameKey] = useState(0);
  const [error, setError] = useState(false);
  const untitled = t(FF.untitled);
  const latest = useLatest({
    draft,
    snapshot,
    locale,
    open,
    where,
    shown,
    scheme,
    untitled,
    formId,
  });

  /** The frame is being held on the open element. */
  const snap = useRef(false);

  const preview = useMemo(
    () =>
      // eslint-disable-next-line react/refs -- the controller calls these later, not this render
      new LivePreview({
        render: async () => {
          const now = latest.current;
          const fields = (Array.isArray(now.draft.fields) ? now.draft.fields : []) as FormElement[];
          const { html } = await engine.renderForm!({
            form: {
              ...now.draft,
              id: now.formId ?? NIL,
              key: typeof now.draft.key === "string" && now.draft.key ? now.draft.key : "form",
              fields,
            },
            snapshot: now.snapshot,
            locale: now.locale,
            untitled: now.untitled,
            surface: now.where === "block" ? "block" : "page",
            variant: "card",
            state: now.shown,
            ...(now.shown === "errors" ? { errors: sampleErrors(fields) } : {}),
            ...(now.scheme ? { scheme: now.scheme } : {}),
            ...(now.open ? { open: now.open } : {}),
            now: new Date(),
          });
          setError(false);
          return outlined(
            html,
            now.shown === "filling" || now.shown === "errors" ? now.open : null,
            snap.current,
          );
        },
        onReplace: () => setFrameKey((k) => k + 1),
        // The person reads that it failed and tries again; why is for whoever opens the console.
        onFrameError: (message) => {
          // eslint-disable-next-line no-console -- the detail, for whoever looks into it
          console.error("form preview: the frame could not draw", message || "morph");
          setError(true);
        },
        onRenderError: (e) => {
          // eslint-disable-next-line no-console -- the detail, for whoever looks into it
          console.error("form preview: the form could not be rendered", e);
          setError(true);
        },
      }),
    [engine, latest],
  );
  useEffect(() => () => preview.dispose(), [preview]);
  useEffect(() => engine.feeds.onChange(() => preview.invalidate()), [engine, preview]);

  // Every change draws again, once the builder has been left alone for a moment.
  const signature = JSON.stringify([draft, locale, open, where, shown, scheme ?? "", untitled]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      preview.invalidate();
      return;
    }
    const timer = setTimeout(() => preview.invalidate(), PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [signature, snapshot, preview]);

  const attach = useCallback(
    (el: HTMLIFrameElement | null) => {
      if (el) preview.attach(el);
    },
    [preview],
  );
  // Another element opens: the frame goes to it, then scrolls freely again. Typing in a card
  // leaves the frame where it is.
  useEffect(() => {
    if (!open) return;
    snap.current = true;
    const timer = setTimeout(() => {
      snap.current = false;
      preview.invalidate();
    }, PREVIEW_DELAY_MS + SNAP_MS);
    return () => {
      clearTimeout(timer);
      snap.current = false;
    };
  }, [open, preview]);

  // Scale the drawing width down to the pane.
  const { box, size } = useBoxSize();
  const phone = where === "phone";
  const width = WIDTHS[where];
  const outer = phone ? width + BEZEL * 2 : width;
  const room = phone ? size.width - PHONE_GAP * 2 : size.width;
  // A phone keeps its proportions and shows whole: scaled to the pane's width or its height,
  // whichever is shorter of room, and centered. A page fills the pane.
  const phoneHeight = PHONE_HEIGHT + BEZEL * 2;
  const scale = !size.width
    ? 1
    : phone
      ? Math.max(0.1, Math.min(1, room / outer, (size.height - PHONE_GAP * 2) / phoneHeight))
      : Math.min(1, room / outer);
  const inset = size.width ? Math.max(0, (size.width - outer * scale) / 2) : 0;
  const height = phone ? phoneHeight : size.height ? size.height / scale : 640;
  const top = phone ? Math.max(PHONE_GAP, (size.height - phoneHeight * scale) / 2) : 0;

  return (
    <>
      {hint ? (
        <p className="text-[0.8125rem] text-muted-foreground" data-testid="form-preview-hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <Alert
          tone="warning"
          title={<span data-testid="form-preview-failure">{t(FP.failed)}</span>}
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setError(false);
                setFrameKey((k) => k + 1);
              }}
            >
              {t(FP.retry)}
            </Button>
          }
        />
      ) : null}
      <div
        ref={box}
        className="relative min-h-0 flex-1 overflow-hidden rounded-lg border bg-muted"
        data-where={where}
      >
        <div
          className={cn(
            "absolute origin-top-left",
            phone ? "rounded-[46px] bg-neutral-900 shadow-xl ring-1 ring-black/20" : "bg-white",
          )}
          style={{
            top: `${top}px`,
            insetInlineStart: `${inset}px`,
            width: `${outer}px`,
            height: `${height}px`,
            padding: phone ? `${BEZEL}px` : 0,
            transform: `scale(${scale})`,
          }}
        >
          {/* A served file and not `srcdoc`, and no `allow-same-origin`: as the site's preview. */}
          <iframe
            key={frameKey}
            ref={attach}
            title={t(FP.frame)}
            src={`${import.meta.env.BASE_URL}preview.html`}
            sandbox="allow-scripts"
            data-testid="form-preview-frame"
            className={cn("block h-full w-full border-0 bg-white", phone && "rounded-[36px]")}
          />
        </div>
      </div>
    </>
  );
}
