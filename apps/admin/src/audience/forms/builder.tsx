/**
 * The body of a form's editor, shown in two tabs of the form's screen (form.tsx).
 *
 * Build is what the visitor fills in and sees, beside its live preview: the fields, then the send
 * button and what shows after sending as two cards that end the list. The preview stays in view
 * while the list scrolls, sized so that all of it shows between the bars above it and the save
 * bar; it shows the sent state while the ending is open. Under 1100 pixels the preview opens over
 * the page instead, from a button in the form's top bar; the pane's "Enlarge" opens the same
 * dialog on a wide screen.
 *
 * Settings is how the form behaves and is presented, in one column: what the team calls it, the
 * texts of its own page, when it closes, consent. It has no preview beside it: most of it shows
 * nowhere in the form. The two groups that do show link to the preview on Build, in the state
 * that shows them.
 *
 * Both tabs are one draft: the editor around them (`EntityEditor`) holds the values, checks them
 * and saves them, and this draws them and hands each change back. Both stay on the page while
 * the other shows. A save the checks stop goes to the tab that holds what is wrong.
 */
import { Form } from "@openodeon/schema";
import { Button, Dialog, TabsContent, cn } from "@openodeon/ui";
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Eye,
  Info,
  Send,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import type { EditorBody } from "../../content/editor.tsx";
import { MANAGED_FIELDS, type Resource } from "../../content/resources.ts";
import { describeEntity, type FieldDesc, type Label } from "../../forms/describe.ts";
import { FieldRow } from "../../forms/schema-form.tsx";
import { useFormat } from "../../i18n/format.ts";
import { translatorFor, useT } from "../../i18n/i18n.tsx";
import { useNow } from "../../shell/now.ts";
import { useWideMain } from "../../shell/page.tsx";
import { FieldsEditor } from "./fields.tsx";
import { keyFrom, newElement, onePerEmailNeeds, withProps, type FormElement } from "./model.ts";
import { FormPreview, type PreviewShown, type PreviewView } from "./preview.tsx";
import { FB, FF, FP } from "./strings.ts";
import { useSubmissionCounts } from "./counts.ts";

/** The fields of a form its editor holds: status has its own actions. */
export const FORM_FIELDS = describeEntity(Form.schema).filter(
  (f) => !MANAGED_FIELDS.includes(f.name),
);
const DESC = Object.fromEntries(FORM_FIELDS.map((f) => [f.name, f])) as Record<string, FieldDesc>;

/** The fields the Build tab holds; the others are on Settings. */
const BUILD_FIELDS = new Set([
  "fields",
  "submitLabel",
  "successMessage",
  "successButtonLabel",
  "successButtonUrl",
  "redirectUrl",
]);
/** What shows after sending. */
const ENDING_FIELDS = ["successMessage", "successButtonLabel", "successButtonUrl", "redirectUrl"];

/** The two tabs the editor's body shows in. */
export type EditorTab = "build" | "settings";

/** The width from which the preview sits beside the form. */
const BESIDE = "(min-width: 1100px)";
/** Shown only under that width: the button that opens the preview over the page. */
export const NARROW_ONLY = "min-[1100px]:hidden";

/** Where the pane stops sticking: under the top bar and the form's bar. */
const PANE_TOP = 124;
/** What is kept free under the pane: the save bar, held at the window's edge, and some air. */
const PANE_BOTTOM = 88;
const PANE_MIN = 448;

/**
 * The height that lets the element end above the save bar wherever the page is scrolled: from its
 * real top, which is lower than where it sticks while what is above the builder (the tabs, where
 * the form is shown) is in view.
 */
function usePaneHeight(enabled: boolean) {
  const ref = useRef<HTMLElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const top = Math.max(PANE_TOP, el.getBoundingClientRect().top);
      setHeight(Math.max(PANE_MIN, Math.round(window.innerHeight - top - PANE_BOTTOM)));
    };
    const soon = () => {
      frame ||= requestAnimationFrame(measure);
    };
    measure();
    // Whatever scrolls: the window or a column of the shell.
    window.addEventListener("scroll", soon, { capture: true, passive: true });
    window.addEventListener("resize", soon);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(soon);
    ro?.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon, { capture: true });
      window.removeEventListener("resize", soon);
      ro?.disconnect();
    };
  }, [enabled]);
  return { ref, height };
}

function useBeside(): boolean {
  const [beside, setBeside] = useState(
    () => typeof matchMedia === "function" && matchMedia(BESIDE).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(BESIDE);
    const onChange = () => setBeside(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return beside;
}

function Section({
  id,
  title,
  description,
  action,
  children,
}: {
  id: string;
  title: string;
  description?: string | undefined;
  /** Beside the title: a way to somewhere else. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`form-section-${id}`}
      className="flex min-w-0 flex-col gap-4 rounded-lg border bg-surface p-4 sm:p-5"
      data-testid={`form-section-${id}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-48 flex-1 flex-col gap-0.5">
          <h2 id={`form-section-${id}`} className="text-sm font-semibold">
            {title}
          </h2>
          {description ? (
            <p className="text-[0.8125rem] text-pretty text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * A card that ends the list of fields: closed to a line as an element's card is, with what it
 * holds said beside its name, and open on its editor. It is not an element: it has no handle.
 */
function EndCard({
  id,
  icon: Icon,
  title,
  summary,
  open,
  onToggle,
  wrong,
  indent,
  children,
}: {
  id: string;
  icon: LucideIcon;
  title: string;
  /** What it holds, in a few words; cut where the line ends. */
  summary: string;
  open: boolean;
  onToggle(): void;
  /** A save was stopped by something inside. */
  wrong: boolean;
  /** The elements above have a handle: the icon lines up with theirs. */
  indent: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const panelId = useId();
  return (
    <div
      className={cn(
        "rounded-lg border bg-surface transition-[border-color,box-shadow] duration-150",
        open && "border-border-strong shadow-sm",
        wrong && "border-destructive/50",
      )}
      data-testid={`form-end-${id}`}
      data-open={open || undefined}
    >
      <div className="flex min-h-11 items-center gap-1 ps-1.5 pe-1.5">
        {indent ? <span className="w-6 shrink-0" aria-hidden="true" /> : null}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch rounded-sm py-2 ps-1 text-start"
        >
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="shrink-0 text-sm font-medium">{title}</span>
          <span className="min-w-0 truncate text-xs text-muted-foreground">{summary}</span>
          {wrong ? (
            <span className="ms-auto shrink-0" title={t(FF.hasIssue)}>
              <CircleAlert className="size-4 text-destructive" aria-hidden="true" />
              <span className="sr-only">{t(FF.hasIssue)}</span>
            </span>
          ) : null}
        </button>
        {/* The pointer's way to the same button: the keyboard has the one before it. */}
        <span
          aria-hidden="true"
          onClick={onToggle}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ChevronDown
            className={cn("size-4 transition-transform duration-150", open && "rotate-180")}
          />
        </span>
      </div>
      {open ? (
        <div id={panelId} className="flex flex-col gap-4 border-t px-3 pt-4 pb-3 sm:px-4">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** A text written with marks (bold, links), as one plain line. */
function plain(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_#>`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function hostOf(address: unknown): string | null {
  if (typeof address !== "string" || !address) return null;
  try {
    return new URL(address).host || null;
  } catch {
    return null;
  }
}

export interface FormBuilderProps {
  body: EditorBody;
  /** The stored form; absent while a new one is being made. */
  item: Resource | undefined;
  canWrite: boolean;
  /** The role may only translate: texts outside the default language. */
  translateOnly: boolean;
  /** The form came from a template that usually closes on a date. */
  closes?: boolean;
  /** The tab on screen, or null while the screen shows something else: both stay on the page. */
  tab: EditorTab | null;
  /** Asks for the other tab: where a refused save is wrong, or where the preview is. */
  onTab(tab: EditorTab): void;
  /** Told which tabs hold edits that are not saved, each time that changes. */
  onUnsaved(tabs: { build: boolean; settings: boolean }): void;
  /** The preview is open over the page, and what opens and closes it. */
  previewing: boolean;
  onPreviewing(open: boolean): void;
}

export function FormBuilder({
  body,
  item,
  canWrite,
  translateOnly,
  closes,
  tab,
  onTab,
  onUnsaved,
  previewing,
  onPreviewing,
}: FormBuilderProps) {
  const { values, set, errors, locale, canEdit, refused, changed } = body;
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const { can } = useOrg();
  const now = useNow();
  const beside = useBeside();
  // The bars of the editor run the page's width on both tabs: they do not move between the two.
  useWideMain(tab !== null);
  const pane = usePaneHeight(beside && tab === "build");
  const [openKey, setOpenKey] = useState<string | null>(null);
  /** The open card of the two that end the list. */
  const [ending, setEnding] = useState<"send" | "after" | null>(null);
  const [view, setView] = useState<PreviewView>({ where: "phone", shown: "filling" });
  /** The preview's state before the ending opened: what it goes back to. */
  const before = useRef<PreviewShown | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const advancedId = useId();
  // A key that is wrong shows, and stays in view once it is put right.
  const keyWrong = !!errors.key;
  useEffect(() => {
    if (keyWrong) setAdvanced(true);
  }, [keyWrong]);
  const fields = useMemo(
    () => (Array.isArray(values.fields) ? (values.fields as FormElement[]) : []),
    [values.fields],
  );
  const counts = useSubmissionCounts({ enabled: !!item && can("forms:read") });

  const unsavedBuild = changed.some((n) => BUILD_FIELDS.has(n));
  const unsavedSettings = changed.some((n) => !BUILD_FIELDS.has(n));
  useEffect(
    () => onUnsaved({ build: unsavedBuild, settings: unsavedSettings }),
    [unsavedBuild, unsavedSettings, onUnsaved],
  );

  /** Opens or closes a card that ends the list; the preview follows the one about what is sent. */
  const openEnding = (next: "send" | "after" | null) => {
    setEnding(next);
    if (next === "after") {
      if (before.current === null) before.current = view.shown;
      setView((v) => ({ ...v, shown: "sent" }));
      return;
    }
    const back = before.current;
    before.current = null;
    setView((v) => {
      // Back to where it was, unless someone chose another state meanwhile.
      if (back !== null) return v.shown === "sent" ? { ...v, shown: back } : v;
      // The send button shows while the form is filled in.
      return next === "send" && (v.shown === "sent" || v.shown === "closed")
        ? { ...v, shown: "filling" }
        : v;
    });
  };
  const onOpen = useCallback((key: string | null) => {
    setOpenKey(key);
    if (!key) return;
    // An element opens: the ending closes, and the preview shows the form being filled in.
    setEnding(null);
    before.current = null;
    setView((v) => (v.shown === "sent" || v.shown === "closed" ? { ...v, shown: "filling" } : v));
  }, []);
  /** Goes to the preview, in the state that shows a group of the Settings tab. */
  const seeInPreview = (what: "closed" | "page") => {
    before.current = null;
    setEnding(null);
    setView((v) =>
      what === "closed"
        ? { ...v, shown: "closed" }
        : { where: v.where === "block" ? "phone" : v.where, shown: "filling" },
    );
    onTab("build");
    if (!beside) onPreviewing(true);
  };
  const previewLink = (what: "closed" | "page") => (
    <Button
      variant="link"
      size="sm"
      className="h-auto px-0"
      onClick={() => seeInPreview(what)}
      data-testid={`form-see-${what}`}
    >
      <Eye aria-hidden="true" />
      {t(FB.seePreview)}
    </Button>
  );

  // A save the checks stopped: the tab that holds what is wrong shows, the tab on screen first,
  // and the first field marked wrong there takes the focus.
  const buildPanel = useRef<HTMLDivElement>(null);
  const settingsPanel = useRef<HTMLDivElement>(null);
  const seenRefusal = useRef(refused);
  const [focusWrong, setFocusWrong] = useState<{ tab: EditorTab; n: number } | null>(null);
  const onRefused = useEffectEvent(() => {
    if (refused === seenRefusal.current || !tab) return;
    seenRefusal.current = refused;
    const names = Object.keys(errors);
    const inBuild = names.some((n) => BUILD_FIELDS.has(n));
    const inSettings = names.some((n) => !BUILD_FIELDS.has(n));
    // The list opens the first element that is wrong itself; else the card that ends it.
    if (!errors.fields) {
      if (errors.submitLabel) openEnding("send");
      else if (ENDING_FIELDS.some((n) => errors[n])) openEnding("after");
    }
    const other = tab === "build" ? "settings" : "build";
    const here = tab === "build" ? inBuild : inSettings;
    const there = tab === "build" ? inSettings : inBuild;
    const target = !here && there ? other : tab;
    setFocusWrong({ tab: target, n: refused });
    if (target !== tab) onTab(target);
  });
  useEffect(() => onRefused(), [refused]);
  useEffect(() => {
    if (!focusWrong || focusWrong.tab !== tab) return;
    setFocusWrong(null);
    const panel = (focusWrong.tab === "build" ? buildPanel : settingsPanel).current;
    // After the editor's and the list's own moves, which look at the whole form.
    let frames = 3;
    let frame = 0;
    const go = () => {
      if (--frames > 0) {
        frame = requestAnimationFrame(go);
        return;
      }
      const wrong = panel?.querySelector<HTMLElement>("[aria-invalid=true]");
      const active = document.activeElement;
      if (!wrong || (panel?.contains(active) && active?.getAttribute("aria-invalid") === "true"))
        return;
      wrong.focus();
    };
    frame = requestAnimationFrame(go);
    return () => cancelAnimationFrame(frame);
    // Deps left out on purpose: when the tab asked for is the one on screen.
  }, [focusWrong, tab]);

  /** A field of the form with its widget, optionally under other words than the schema's. */
  const row = (
    name: string,
    words: { label?: Label; help?: Label | null; inRow?: boolean } = {},
  ) => {
    const base = DESC[name]!;
    const { help: _help, ...bare } = base;
    const desc: FieldDesc = {
      ...(words.help === null ? bare : base),
      ...(words.label ? { label: words.label } : {}),
      ...(words.help ? { help: words.help } : {}),
    };
    return (
      <FieldRow
        key={name}
        field={desc}
        value={values[name]}
        onChange={(v) => set(name, v)}
        error={errors[name]}
        locales={ctx.locales}
        locale={locale}
        disabled={!canEdit(base, locale)}
        {...(words.inRow ? { inRow: true } : {})}
      />
    );
  };

  const published = item?.status === "published";
  const preview = (className: string, large = false) => (
    <FormPreview
      draft={values}
      formId={item?.id}
      published={published}
      locale={locale}
      open={openKey}
      view={view}
      onView={(next) => setView((v) => ({ ...v, ...next }))}
      className={className}
      {...(large ? {} : { onEnlarge: () => onPreviewing(true) })}
    />
  );

  /** A translatable text in the language being edited, else in the default one. */
  const textOf = (name: string) => {
    const map = (values[name] ?? {}) as Record<string, string>;
    return map[locale] || map[ctx.defaultLocale] || "";
  };
  const redirectHost = hostOf(values.redirectUrl);
  const thanks = plain(textOf("successMessage"));

  // "One submission per email address" needs an address in every submission: what is missing,
  // said beside the switch with the way to give it, before a save could be refused for it.
  const needs = values.onePerEmail === true ? onePerEmailNeeds(fields) : { kind: "ok" as const };
  const giveEmail = async () => {
    if (needs.kind === "make") {
      set(
        "fields",
        fields.map((x, i) =>
          i === needs.index ? withProps(x, { required: true, showIf: undefined }) : x,
        ),
      );
    } else if (needs.kind === "add") {
      // Named in the event's default language, as a template's fields are.
      const write = await translatorFor(ctx.defaultLocale);
      const el: FormElement = {
        ...newElement("email", fields),
        key: keyFrom(
          "email",
          fields.map((x) => x.key),
        ),
        label: { [ctx.defaultLocale]: write(FF.types.email) },
        required: true,
      };
      set("fields", [...fields.slice(0, needs.at), el, ...fields.slice(needs.at)]);
    }
  };

  // Where the stored form stands: closed, or how many places it has left.
  const stored = item as (Resource & { closesAt?: string; maxSubmissions?: number }) | undefined;
  const total = stored ? counts.data?.get(stored.id)?.total : undefined;
  const closedByDate = !!stored?.closesAt && Date.parse(stored.closesAt) <= now;
  const max = stored?.maxSubmissions;
  const standing = closedByDate
    ? t(FB.closedNow)
    : max !== undefined && total !== undefined
      ? total >= max
        ? t(FB.closedFull)
        : t(FB.placesLeft, { count: max - total, max: f.number(max) })
      : null;

  return (
    <div className="flex min-w-0 flex-col">
      {item ? (
        <p
          className="flex min-w-0 items-start gap-2 text-[0.8125rem] text-pretty text-muted-foreground"
          data-testid="form-status-note"
        >
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {t(published ? FB.liveAtOnce : FB.draft)}
        </p>
      ) : null}

      {/* Kept while the other tab shows: an open card and the preview are there on the way back. */}
      <TabsContent
        ref={buildPanel}
        value="build"
        forceMount
        hidden={tab !== "build"}
        className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 min-[1100px]:grid-cols-[minmax(26rem,38rem)_minmax(0,1fr)]"
      >
        <Section id="fields" title={t(FF.heading)}>
          <FieldsEditor
            value={fields}
            onChange={(next) => set("fields", next)}
            locale={locale}
            defaultLocale={ctx.defaultLocale}
            structure={canWrite}
            labels={canWrite || (translateOnly && locale !== ctx.defaultLocale)}
            refused={refused}
            emptyRefused={!!errors.fields && !fields.length}
            onOpen={onOpen}
            elsewhere={ending !== null}
            after={
              <div className="flex flex-col gap-2" data-testid="form-end">
                <div className="flex items-center gap-3 ps-1 pt-1">
                  <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    {t(FB.end)}
                  </span>
                  <span className="h-px flex-1 bg-border" aria-hidden="true" />
                </div>
                <EndCard
                  id="send"
                  icon={Send}
                  title={t(FB.send)}
                  summary={textOf("submitLabel") || t(FB.standard)}
                  open={ending === "send"}
                  onToggle={() => openEnding(ending === "send" ? null : "send")}
                  wrong={!!errors.submitLabel}
                  indent={canWrite}
                >
                  {row("submitLabel", { help: FB.sendHelp })}
                </EndCard>
                <EndCard
                  id="after"
                  icon={CircleCheck}
                  title={redirectHost ? t(FB.goesTo, { host: redirectHost }) : t(FB.thanks)}
                  summary={redirectHost ? "" : thanks || t(FB.standard)}
                  open={ending === "after"}
                  onToggle={() => openEnding(ending === "after" ? null : "after")}
                  wrong={ENDING_FIELDS.some((n) => errors[n])}
                  indent={canWrite}
                >
                  <p className="text-[0.8125rem] text-pretty text-muted-foreground">
                    {t(FB.afterHelp)}
                  </p>
                  {row("successMessage")}
                  <fieldset className="flex flex-col gap-3">
                    <legend className="float-start mb-1 flex w-full flex-col gap-0.5">
                      <span className="text-sm font-medium">{t(FB.button)}</span>
                      <span className="text-[0.8125rem] text-muted-foreground">
                        {t(FB.buttonHelp)}
                      </span>
                    </legend>
                    <div className="grid items-start gap-4 sm:grid-cols-2">
                      {row("successButtonLabel", { label: FB.buttonLabel, help: null })}
                      {row("successButtonUrl", { label: FB.buttonUrl, help: FB.buttonUrlHelp })}
                    </div>
                  </fieldset>
                  {row("redirectUrl", { label: FB.redirect, help: FB.redirectHelp })}
                </EndCard>
              </div>
            }
          />
        </Section>

        {beside ? (
          <aside
            ref={pane.ref}
            className="sticky top-[7.75rem] min-w-0"
            style={{ height: pane.height ?? undefined }}
            data-testid="form-preview-pane"
          >
            {preview("h-full min-h-[28rem]")}
          </aside>
        ) : null}
      </TabsContent>

      <TabsContent
        ref={settingsPanel}
        value="settings"
        forceMount
        hidden={tab !== "settings"}
        className="flex w-full max-w-3xl flex-col gap-4"
      >
        <Section id="about" title={t(FB.about)}>
          {row("name")}
          <div className="flex flex-col gap-3">
            <button
              type="button"
              aria-expanded={advanced || keyWrong}
              aria-controls={advancedId}
              onClick={() => setAdvanced((v) => !v)}
              className="flex items-center gap-1 self-start rounded-sm text-[0.8125rem] font-medium text-muted-foreground hover:text-foreground"
            >
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  "size-4 transition-transform duration-150",
                  (advanced || keyWrong) && "rotate-90",
                )}
              />
              {t(FF.advanced)}
            </button>
            {advanced || keyWrong ? (
              <div id={advancedId} className="flex flex-col gap-2">
                {row("key")}
                {item ? (
                  <p
                    className="text-[0.8125rem] text-pretty text-muted-foreground"
                    data-testid="form-key-warning"
                  >
                    {t(FB.keyWarning)}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </Section>

        <Section
          id="page"
          title={t(FB.page)}
          description={t(FB.pageHelp)}
          action={previewLink("page")}
        >
          {row("title", { help: FB.titleHelp })}
          {row("intro", { help: null })}
        </Section>

        <Section
          id="closing"
          title={t(FB.closing)}
          description={t(FB.closingHelp)}
          action={previewLink("closed")}
        >
          {standing ? (
            <p
              className="rounded-md bg-muted px-3 py-2 text-[0.8125rem] font-medium"
              data-testid="form-standing"
            >
              {standing}
            </p>
          ) : null}
          {closes && !values.closesAt ? (
            <p className="text-[0.8125rem] text-muted-foreground">{t(FB.hintClosing)}</p>
          ) : null}
          <div className="grid items-start gap-4 sm:grid-cols-2">
            {row("closesAt", { help: null, inRow: true })}
            {row("maxSubmissions", { label: FB.limit, help: FB.limitHelp, inRow: true })}
          </div>
          {row("onePerEmail")}
          {needs.kind !== "ok" ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-destructive/40 px-3 py-2"
              data-testid="form-email-needed"
            >
              <p className="min-w-48 flex-1 text-[0.8125rem] font-medium text-pretty text-destructive">
                {needs.kind === "make"
                  ? t(FB.emailMake, {
                      name:
                        fields[needs.index]!.label[locale] ||
                        fields[needs.index]!.label[ctx.defaultLocale] ||
                        t(FF.untitled),
                    })
                  : t(FB.emailMissing)}
              </p>
              {canWrite ? (
                <Button variant="outline" size="sm" onClick={() => void giveEmail()}>
                  {t(needs.kind === "make" ? FB.emailMakeGo : FB.emailAdd)}
                </Button>
              ) : null}
            </div>
          ) : null}
          {row("closedMessage")}
        </Section>

        <Section id="consent" title={t(FB.consent)}>
          {row("consentText")}
        </Section>
      </TabsContent>

      <Dialog open={previewing} onOpenChange={onPreviewing} title={t(FP.region)} size="xl">
        {previewing ? preview("h-[76dvh] min-h-[24rem]", true) : null}
      </Dialog>
    </div>
  );
}
