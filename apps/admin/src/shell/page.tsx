import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Alert, Button, cn, Skeleton, useUiStrings, type ButtonProps } from "@openodeon/ui";
import { createLink, isNotFound, Link, useParams, useRouterState } from "@tanstack/react-router";
import {
  ChevronRight,
  Loader2,
  CirclePause,
  MoreHorizontal,
  SearchX,
  ShieldX,
  TriangleAlert,
} from "lucide-react";
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { errorCode } from "../api/client.ts";
import { errorMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { navItemOfPath } from "./nav.ts";

const P = {
  retry: msg("admin.page.retry", "Try again"),
  failed: msg("admin.page.failed", "This page could not be loaded."),
  notFoundTitle: msg("admin.page.not_found_title", "Not found"),
  notFoundBody: msg("admin.page.not_found_body", "The address is wrong, or the item was deleted."),
  forbiddenTitle: msg("admin.page.forbidden_title", "No access"),
  forbiddenBody: msg(
    "admin.page.forbidden_body",
    "Your role does not give access to this. Ask an owner or admin of the organization.",
  ),
  backTo: msg("admin.page.back_to", "Back to {section}"),
  home: msg("admin.notfound.home", "Go to the start page"),
  errorCode: msg("admin.page.error_code", "Error code"),
  product: msg("admin.page.product", "openodeon admin"),
  titled: msg("admin.page.title", "{title} · openodeon"),
  breadcrumb: msg("admin.page.breadcrumb", "Breadcrumb"),
  suspendedTitle: msg("admin.page.suspended_title", "This organization is suspended"),
  suspendedBody: msg(
    "admin.page.suspended_body",
    "Its website, apps and API are offline for now, and nothing can be changed. Contact the people who run this service to find out why and to bring it back.",
  ),
  yourOrgs: msg("admin.page.your_orgs", "Your organizations"),
};

/** The name of a button that holds more of the top bar's actions, on a narrow window. */
export const MORE_ACTIONS = msg("admin.page.more_actions", "More actions");

/**
 * Set by the shell: the name the address alone gives the screen (its sidebar entry, or its
 * section), for the tab title while the screen has no name of its own yet.
 */
export const RouteTitleContext = createContext<string | undefined>(undefined);

/**
 * Sets the document title, translated. While the screen has no title yet (its item is loading),
 * the tab shows the name the shell knows from the address, not the product's name alone.
 */
export function useDocumentTitle(title: string | undefined) {
  const t = useT();
  const fromRoute = useContext(RouteTitleContext);
  const shown = title || fromRoute;
  useEffect(() => {
    document.title = shown ? t(P.titled, { title: shown }) : t(P.product);
  }, [shown, t]);
}

/**
 * The shell's part of the tab title: as soon as the address names another screen, the tab shows
 * that screen's name, before its code and its data are loaded. A layout effect, so the screen's own
 * `useDocumentTitle` (an effect) has the last word when both run on the same render.
 */
export function useRouteDocumentTitle(title: string | undefined) {
  const t = useT();
  useLayoutEffect(() => {
    if (title) document.title = t(P.titled, { title });
  }, [title, t]);
}

const Anchor = forwardRef<
  HTMLAnchorElement,
  AnchorHTMLAttributes<HTMLAnchorElement> & { current?: "page" | "true" }
>(function Anchor({ current, ...props }, ref) {
  // After the router's props: it marks every link whose path starts the address as the current
  // page (the events list on every page of the organization), which only the caller can tell.
  return <a {...props} ref={ref} aria-current={current} />;
});

/**
 * A router link for the navigation and the path: `aria-current` is what `current` says, nothing
 * when it is left out.
 */
export const NavLink = createLink(Anchor);

/** Set by the shell: whether the main column drops its reading width. */
export const WideMainContext = createContext<(wide: boolean) => void>(() => {});

/**
 * Lets the main column use the window's width while the calling screen is shown: the screens
 * built around the site's live preview, which reads better the wider it is.
 */
export function useWideMain(enabled = true) {
  const setWide = useContext(WideMainContext);
  useEffect(() => {
    if (!enabled) return;
    setWide(true);
    return () => setWide(false);
  }, [setWide, enabled]);
}

/** The main column's padding under the page (`py-5`), in pixels. */
const MAIN_GAP = 20;

/**
 * Sizes an element to end at the bottom of the window, so the page does not scroll and what is
 * inside it does: the screens built around the site's live preview. The returned ref goes on the
 * element. `key` names what is rendered, for a screen that swaps the element; `min` is the height
 * (pixels) under which the page scrolls instead of squeezing the element.
 */
export function useFillViewport<T extends HTMLElement>({
  enabled = true,
  key = "",
  min = 448,
}: { enabled?: boolean; key?: string; min?: number } = {}) {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      // Hidden (an inactive tab): no position to measure.
      if (!el.isConnected || el.offsetParent === null) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const height = `${Math.max(min, Math.floor(window.innerHeight - top - MAIN_GAP))}px`;
      if (el.style.height !== height) el.style.height = height;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("resize", schedule);
    // What is above the element moves it: a notice shown, a toolbar that wraps.
    const main = el.closest("main") ?? document.body;
    const mo = new MutationObserver(schedule);
    mo.observe(main, { childList: true, subtree: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    ro?.observe(main);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      mo.disconnect();
      ro?.disconnect();
      el.style.removeProperty("height");
    };
  }, [enabled, key, min]);
  return ref;
}

/**
 * The bar of search, filters and bulk actions above a list. From tablet width it stays under the
 * top bar while the list scrolls (on a phone it wraps over too many lines to keep in view), for as
 * long as its parent is on screen: the parent holds the bar and the list it filters.
 *
 * It tells that parent where it ends (`--sticky-top`), so the column headers of a table in it
 * stick right under the bar and not behind it. `bleed` (the default) draws the bar across the
 * main column's padding; turn it off for a bar that is not as wide as the page.
 */
export function FilterBar({
  bleed = true,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { bleed?: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const scope = el?.parentElement;
    if (!el || !scope) return;
    const measure = () => {
      const style = getComputedStyle(el);
      if (style.position !== "sticky") return scope.style.removeProperty("--sticky-top");
      // Rounded down: a hairline of overlap hides behind the bar, a gap would show the rows.
      const end = (parseFloat(style.top) || 0) + Math.floor(el.getBoundingClientRect().height);
      scope.style.setProperty("--sticky-top", `${end}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      window.removeEventListener("resize", measure);
      ro?.disconnect();
      scope.style.removeProperty("--sticky-top");
    };
  }, []);
  return (
    <div
      ref={ref}
      className={cn(
        "z-10 border-b bg-background/95 py-2 backdrop-blur md:sticky md:top-14",
        // Across the page, and on to the window's edge where the main column stops short of it.
        bleed &&
          "relative -mx-3 px-3 after:pointer-events-none after:absolute after:top-0 after:-bottom-px after:start-full after:w-screen after:border-b after:border-inherit after:bg-inherit after:content-[''] sm:-mx-6 sm:px-6",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Set by the shell: the place in its top bar where a screen's title goes, after the section's
 * name. `null` until the bar is mounted, `undefined` outside the shell.
 */
export const HeaderSlotContext = createContext<HTMLElement | null | undefined>(undefined);

/**
 * The end of the shell's top bar, after the screen's actions: where a section puts what it shows on
 * every one of its screens, its state and its actions (the site's and the app's published state
 * and Publish), so they take no row of the page. `undefined` without a shell.
 */
export const HeaderEndSlotContext = createContext<HTMLElement | null | undefined>(undefined);

/**
 * Set by the shell: the two places of its top bar where a screen's actions go (`TopBarActions`),
 * before the section's. `undefined` without a shell.
 */
export const HeaderActionsSlotContext = createContext<
  { others: HTMLElement | null; primary: HTMLElement | null } | undefined
>(undefined);

/**
 * True under a section whose top bar holds its Publish (the site's and the app's screens that
 * publish): a screen's primary action there is an outline button (`PrimaryActionButton`), so
 * Publish is the one filled button of the bar.
 */
export const PublishBarContext = createContext(false);

/**
 * A screen's primary action, for `TopBarActions`' `primary`: a small filled button, or an outline
 * one in a bar that holds Publish (`PublishBarContext`). Its icon comes first and its label in a
 * `<span>` after it, so the bar can show the icon alone on a narrow window.
 */
export const PrimaryActionButton = forwardRef<HTMLButtonElement, ButtonProps>(
  function PrimaryActionButton(props, ref) {
    const publishBar = useContext(PublishBarContext);
    return <Button ref={ref} size="sm" variant={publishBar ? "outline" : "primary"} {...props} />;
  },
);

/**
 * Puts a screen's actions in the shell's top bar, after its title and before the section's state
 * and actions; without a shell, in a row above the page. `primary` is the screen's main action
 * (`PrimaryActionButton`), last; `children` are the others before it, small buttons (`size="sm"`)
 * whose icon comes first and whose label is an element after it.
 *
 * A screen whose title is the name of the item it edits keeps what changes that item in its own
 * bar in the page: the top bar holds what leaves the item as it is (where it is shown, a link to
 * share it).
 *
 * On a narrow window (below `sm`) the bar keeps to one line beside the title (`TopBarEnd`): a button
 * whose icon comes first shows the icon alone, its label (an element after the icon) staying its
 * accessible name, and two or more of the other actions fold behind one "More actions" button.
 */
export function TopBarActions({
  primary,
  children,
}: {
  primary?: ReactNode;
  children?: ReactNode;
}) {
  const slots = useContext(HeaderActionsSlotContext);
  if (slots === undefined)
    return (
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        {children}
        {primary}
      </div>
    );
  return (
    <>
      {slots.others && children ? createPortal(children, slots.others) : null}
      {slots.primary && primary ? createPortal(primary, slots.primary) : null}
    </>
  );
}

/**
 * The end of the shell's top bar, after the path: the screen's other actions, its primary action
 * (both from `TopBarActions`), then the section's (`HeaderEndSlotContext`), with a hairline between
 * the screen's and the section's when the bar has both. The `set…` callbacks receive the three
 * places.
 *
 * Below `sm` (the rules are in `styles.css`) a button whose icon comes first shows the icon alone,
 * and when the screen has two or more other actions they leave the bar for a list that "More
 * actions" opens under it. The list stays open while a dialog or a menu opened from it is, and
 * closes on Escape, on a click elsewhere, and when the address changes.
 */
export function TopBarEnd({
  setOthers,
  setPrimary,
  setSection,
}: {
  setOthers: (el: HTMLElement | null) => void;
  setPrimary: (el: HTMLElement | null) => void;
  setSection: (el: HTMLElement | null) => void;
}) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const toggle = useRef<HTMLButtonElement | null>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // Another screen, other actions.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    const el = box.current;
    if (!open || !el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      // A dialog, a menu or a popover opened from the list is outside it in the page, not in use.
      if (
        !target ||
        el.contains(target) ||
        target.closest('[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]')
      )
        return;
      setOpen(false);
    };
    // Escape in the bar; one pressed in a dialog opened from the list closes that dialog alone.
    el.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      el.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);
  return (
    <div
      ref={box}
      data-top-bar-end=""
      data-open={open ? "" : undefined}
      className="relative flex shrink-0 items-center gap-1 sm:gap-2"
    >
      <Button
        ref={toggle}
        variant="ghost"
        size="icon-sm"
        data-top-bar-more=""
        aria-label={t(MORE_ACTIONS)}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <MoreHorizontal aria-hidden="true" />
      </Button>
      <div
        ref={setOthers}
        id={id}
        data-top-bar-others=""
        className="flex items-center gap-2 empty:hidden"
      />
      <div
        ref={setPrimary}
        data-top-bar-primary=""
        className="flex items-center gap-2 empty:hidden"
      />
      <div
        ref={setSection}
        data-top-bar-section=""
        className="flex items-center gap-1 empty:hidden sm:gap-2"
      />
    </div>
  );
}

/**
 * The path to the screen, as a named landmark holding a list. Its steps are `role="listitem"`
 * elements (`PageHeader` adds the screen's through the shell's slot).
 */
export function Breadcrumb({ className, children }: { className?: string; children: ReactNode }) {
  const t = useT();
  return (
    <nav aria-label={t(P.breadcrumb)} className={cn("min-w-0", className)}>
      <div role="list" className="flex min-w-0 items-center text-sm">
        {children}
      </div>
    </nav>
  );
}

/** A step of the path before the screen itself: where it leads and its name. */
export interface Crumb {
  to: string;
  label: string;
}

/** The mark between two steps of the top bar's path. */
export function CrumbSeparator() {
  return (
    <ChevronRight className="mx-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  );
}

/**
 * A screen's title, the way back to its list and its badge, shown in the shell's top bar as the
 * end of a path (section, list, title) so the page starts with its content, and the screen's
 * actions, at the end of the same bar (`TopBarActions`: `primaryAction` is the main one, `actions`
 * the others). What stays in the page is the description, when there is one. `heading` is the
 * title's level: `h2` on the site screens, whose `<h1>` is the site header's.
 *
 * `back` is the step before the screen, or the steps from the section down when the screen is more
 * than one level under it (a collection's item: the collections, then the collection). Nothing is
 * cut while there is room. When the bar is short of it, the badge gives way first, then the steps
 * back (down to an ellipsis), and the title last: the name of the screen stays in the bar. The
 * floors are narrower than any label, so they never widen a short one.
 */
export function PageHeader({
  title,
  description,
  actions,
  primaryAction,
  back,
  badge,
  heading: Heading = "h1",
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  primaryAction?: ReactNode;
  back?: Crumb | readonly Crumb[];
  badge?: ReactNode;
  heading?: "h1" | "h2";
}) {
  const slot = useContext(HeaderSlotContext);
  const path = (
    <>
      {[back ?? []].flat().map((step) => (
        <span
          key={step.to}
          role="listitem"
          className="flex min-w-[2.75rem] shrink-[100] items-center"
        >
          <CrumbSeparator />
          <NavLink
            to={step.to}
            className="min-w-0 truncate text-sm text-muted-foreground hover:text-foreground"
          >
            {step.label}
          </NavLink>
        </span>
      ))}
      <span role="listitem" className="flex min-w-[3.75rem] shrink items-center">
        <CrumbSeparator />
        <Heading
          aria-current="page"
          className="min-w-0 truncate text-base font-semibold tracking-tight"
        >
          {title}
        </Heading>
        {badge ? (
          <span className="ms-2 flex min-w-0 shrink-[100] items-center overflow-hidden">
            {badge}
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <>
      {slot === undefined ? (
        <Breadcrumb className="mb-3">{path}</Breadcrumb>
      ) : slot ? (
        createPortal(path, slot)
      ) : null}
      {actions || primaryAction ? (
        <TopBarActions primary={primaryAction}>{actions}</TopBarActions>
      ) : null}
      {description ? (
        <p className="mb-5 max-w-prose text-sm text-muted-foreground">{description}</p>
      ) : null}
    </>
  );
}

/** What a loading screen looks like: the shape of what is coming, or a spinner. */
export type LoadingShape = "list" | "form" | "cards" | "spinner";

/** How long a load runs before its placeholder shows, so a fast one does not flash. */
const LOADING_DELAY_MS = 200;

/**
 * When a placeholder that was showing went away. A load is often a chain (the route's code, then
 * the layout's data, then the screen's code), each step with a placeholder of its own: one that
 * follows a shown one at once shows at once too, so the chain reads as one load, not as a
 * placeholder that blinks out between steps.
 */
let shownNow = 0;
let lastShownUntil = 0;
const CHAIN_MS = 300;
const continuesShownLoad = () => shownNow > 0 || Date.now() - lastShownUntil < CHAIN_MS;

/**
 * The placeholder of a screen or a part of one while its data loads: a skeleton shaped like what
 * is coming (`list`: a toolbar and rows; `form`: labels and fields at the editor's width; `cards`:
 * a grid of cards, for the overviews), or a spinner for anything else. Screen readers hear
 * "Loading" once; the skeleton itself is hidden from them. It stays invisible for the first moment
 * of a load, holding its place, so a fast load shows nothing at all, unless it continues a load
 * whose placeholder was showing.
 */
export function Loading({ shape = "spinner" }: { shape?: LoadingShape }) {
  const s = useUiStrings();
  const [shown, setShown] = useState(continuesShownLoad);
  useEffect(() => {
    if (shown) return;
    const timer = setTimeout(() => setShown(true), LOADING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  useEffect(() => {
    if (!shown) return;
    shownNow += 1;
    return () => {
      shownNow -= 1;
      lastShownUntil = Date.now();
    };
  }, [shown]);
  return (
    <div role="status" aria-busy="true" className={cn("w-full", shape === "spinner" && "p-10")}>
      <span className="sr-only">{s.loading}</span>
      <div className={cn(!shown && "invisible")} aria-hidden="true">
        {shape === "list" ? (
          <ListSkeleton />
        ) : shape === "form" ? (
          <FormSkeleton />
        ) : shape === "cards" ? (
          <CardsSkeleton />
        ) : (
          <div className="flex justify-center text-muted-foreground">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          </div>
        )}
      </div>
    </div>
  );
}

const ROW_WIDTHS = ["w-2/5", "w-1/3", "w-1/2", "w-1/4", "w-2/5", "w-1/3"];

function ListSkeleton() {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 py-2">
        <Skeleton className="h-9 w-full max-w-64" />
        <Skeleton className="h-9 w-24" />
        <Skeleton className="ms-auto h-9 w-28" />
      </div>
      <div className="overflow-hidden rounded-md border">
        <div className="flex items-center gap-4 border-b bg-muted/40 px-3 py-3">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="ms-auto hidden h-3 w-16 sm:block" />
          <Skeleton className="hidden h-3 w-20 sm:block" />
        </div>
        {ROW_WIDTHS.map((width, i) => (
          <div key={i} className="flex items-center gap-4 border-b px-3 py-3.5 last:border-b-0">
            <Skeleton className="size-4 shrink-0 rounded-sm" />
            <Skeleton className={cn("h-4", width)} />
            <Skeleton className="ms-auto hidden h-5 w-16 rounded-full sm:block" />
            <Skeleton className="hidden h-4 w-20 sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}

function FormSkeleton() {
  return (
    <div className="max-w-3xl space-y-6">
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-9 w-full" />
        </div>
      ))}
      <div className="space-y-2">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-28 w-full" />
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

function CardsSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="space-y-3 rounded-lg border bg-surface p-4">
          <div className="flex items-center gap-3">
            <Skeleton className="size-8 shrink-0" />
            <Skeleton className="h-4 w-1/2" />
          </div>
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ))}
    </div>
  );
}

/** What went wrong, as the person can act on it: a wrong address, a missing right, or the rest. */
export type ErrorKind = "not_found" | "forbidden" | "other";

const NOT_FOUND_CODES = new Set([
  "not_found",
  "http_404",
  "invalid_param",
  "event_not_found",
  "edition_not_found",
  "collection_not_found",
  "version_not_found",
  "partner_not_found",
]);
const FORBIDDEN_CODES = new Set(["forbidden", "not_a_member", "http_403"]);

/** Sorts an error by the API's code (never by its message). */
export function errorKind(error: unknown): ErrorKind {
  if (isNotFound(error)) return "not_found";
  const code = errorCode(error);
  if (NOT_FOUND_CODES.has(code)) return "not_found";
  if (FORBIDDEN_CODES.has(code)) return "forbidden";
  return "other";
}

/**
 * A screen's centered state when it cannot show: an icon, a title, a sentence and what to do.
 * Inside the shell it fills the main column; without it (the organization itself failed), the
 * window.
 */
export function StatePanel({
  icon,
  title,
  description,
  children,
  tone = "muted",
  role,
}: {
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  tone?: "muted" | "danger";
  role?: "alert";
}) {
  const inShell = useContext(HeaderSlotContext) !== undefined;
  const titleId = useId();
  return (
    <section
      role={role}
      aria-labelledby={titleId}
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-4 py-12 text-center",
        inShell ? "min-h-[50vh]" : "min-h-dvh",
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          "mb-1 flex size-12 items-center justify-center rounded-full [&_svg]:size-6",
          tone === "danger"
            ? "bg-destructive/10 text-destructive"
            : "bg-muted text-muted-foreground",
        )}
      >
        {icon}
      </div>
      <h1 id={titleId} className="text-lg font-semibold tracking-tight">
        {title}
      </h1>
      {description ? (
        <p className="max-w-md text-sm text-balance text-muted-foreground">{description}</p>
      ) : null}
      {children ? (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{children}</div>
      ) : null}
    </section>
  );
}

/**
 * Where to go from a screen that cannot show: its entry in the sidebar (an item's page goes back
 * to its list) when that is another page, else the start page.
 */
function useWayOut(): { to: string; label?: MessageDescriptor } {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const params = useParams({ strict: false }) as { org?: string; event?: string; edition?: string };
  if (!params.org) return { to: "/" };
  const at = pathname.indexOf(`/o/${params.org}`);
  const path = (at < 0 ? pathname : pathname.slice(at)).replace(/\/+$/, "");
  const p = { org: params.org, event: params.event, edition: params.edition };
  const item = navItemOfPath(path, p);
  const home = `/o/${params.org}`;
  if (item) {
    const to = item.to({
      org: params.org,
      event: params.event ?? "",
      edition: params.edition ?? "",
    });
    if (to !== path) return { to, label: item.label };
  }
  return { to: path === home ? "/" : home };
}

/**
 * A screen that failed to load, centered: not found (back to its list), no access (ask an owner or
 * admin), or anything else (the message, its code and Try again). For a route's error and for a
 * layout whose own data failed; a part of a screen that failed uses `LoadError`.
 */
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const t = useT();
  const kind = errorKind(error);
  const out = useWayOut();
  const inShell = useContext(HeaderSlotContext) !== undefined;
  // The operator suspended the organization: its members still sign in, and see why.
  if (errorCode(error) === "organization_suspended") {
    return (
      <StatePanel
        role="alert"
        icon={<CirclePause />}
        title={t(P.suspendedTitle)}
        description={t(P.suspendedBody)}
      >
        <Button asChild variant="outline">
          <Link to="/orgs">{t(P.yourOrgs)}</Link>
        </Button>
      </StatePanel>
    );
  }
  if (kind === "not_found" || kind === "forbidden") {
    // Without the shell the organization itself failed: its start page would fail again.
    const to = kind === "forbidden" && !inShell ? "/" : out.to;
    const label = out.label && to === out.to ? out.label : undefined;
    return (
      <StatePanel
        icon={kind === "not_found" ? <SearchX /> : <ShieldX />}
        title={t(kind === "not_found" ? P.notFoundTitle : P.forbiddenTitle)}
        description={t(kind === "not_found" ? P.notFoundBody : P.forbiddenBody)}
      >
        <Button asChild variant="outline">
          <Link to={to}>{label ? t(P.backTo, { section: t(label) }) : t(P.home)}</Link>
        </Button>
      </StatePanel>
    );
  }
  return (
    <StatePanel
      role="alert"
      tone="danger"
      icon={<TriangleAlert />}
      title={t(P.failed)}
      description={errorMessage(t, error)}
    >
      {retry ? <Button onClick={retry}>{t(P.retry)}</Button> : null}
      <p className="basis-full pt-1 text-xs text-muted-foreground">
        {t(P.errorCode)}{" "}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
          {errorCode(error)}
        </code>
      </p>
    </StatePanel>
  );
}

/**
 * A part of a screen that failed to load, in place: the same titles as `ErrorState`, with the
 * API's own message under them.
 */
export function LoadError({ error, retry }: { error: unknown; retry?: () => void }) {
  const t = useT();
  const kind = errorKind(error);
  const title =
    kind === "not_found" ? P.notFoundTitle : kind === "forbidden" ? P.forbiddenTitle : P.failed;
  return (
    <Alert
      tone="danger"
      title={t(title)}
      action={
        retry ? (
          <Button variant="outline" size="sm" onClick={retry}>
            {t(P.retry)}
          </Button>
        ) : undefined
      }
    >
      {errorMessage(t, error)}
    </Alert>
  );
}
