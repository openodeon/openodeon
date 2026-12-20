import { msg, type MessageDescriptor } from "@openodeon/i18n";
import {
  Badge,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Tooltip,
  useToast,
} from "@openodeon/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Building2,
  CalendarDays,
  Check,
  ChevronsUpDown,
  Code,
  Languages,
  Lock,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  SunMoon,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { auth } from "../api/auth.ts";
import { submissionCountsQuery, waitingOf } from "../audience/forms/counts.ts";
import { useInstanceAdmin } from "../auth/instance.ts";
import { invitationsQuery, organizationsQuery } from "../auth/queries.ts";
import { useOrg } from "../auth/session.tsx";
import { currentEdition, editionDays, isVenue, useOptionalEventCtx } from "../content/context.tsx";
import { editionsQuery, eventsQuery } from "../content/queries.ts";
import { useFormat } from "../i18n/format.ts";
import { forgetListViews } from "../lists/data-list.tsx";
import {
  Breadcrumb,
  CrumbSeparator,
  HeaderActionsSlotContext,
  HeaderEndSlotContext,
  HeaderSlotContext,
  NavLink,
  RouteTitleContext,
  TopBarEnd,
  useRouteDocumentTitle,
  WideMainContext,
  Loading,
} from "./page.tsx";
import { useMediaQuery, useSidebarCollapsed } from "./sidebar.ts";
import { ADMIN_LOCALES, nativeLanguageName, useI18n, useT } from "../i18n/i18n.tsx";
import { useQuery } from "@tanstack/react-query";
import {
  areaOfPath,
  areaPermitted,
  NAV_AREA_META,
  NAV_AREAS,
  NAV_GROUP_LABELS,
  NAV_GROUPS,
  navAvailable,
  navItemOfPath,
  navItems,
  navPermitted,
  type NavArea,
} from "./nav.ts";
import { CommandMenu, CommandTrigger, useCommandShortcut } from "./command-menu.tsx";
import { useAdminLanguage } from "./language.ts";
import { OfflineNotice } from "./offline.tsx";
import { PO, useProductsOn } from "./product-setup.ts";
import { ProductStart } from "./product-start.tsx";
import { hasProduct, PR, ProductLocked, productOfArea, sells, type Product } from "./products.tsx";
import { usePublishedStates, type PublishedState } from "./published.ts";
import { editionName, editionTarget, eventName, eventTarget } from "./scope.ts";
import { useTheme, type ThemeChoice } from "./theme.tsx";

export const L = {
  skip: msg("admin.shell.skip", "Skip to content"),
  openMenu: msg("admin.shell.open_menu", "Open the menu"),
  closeMenu: msg("admin.shell.close_menu", "Close the menu"),
  menu: msg("admin.shell.menu", "Menu"),
  hideNav: msg("admin.shell.hide_nav", "Hide the navigation"),
  showNav: msg("admin.shell.show_nav", "Show the navigation"),
  needEvent: msg("admin.shell.need_event", "Choose an event first"),
  needFirstEvent: msg("admin.shell.need_first_event", "Create an event first"),
  needEdition: msg("admin.shell.need_edition", "Create an edition first"),
  sections: msg("admin.shell.sections", "Sections"),
  navigation: msg("admin.shell.navigation", "Main navigation"),
  switchOrg: msg("admin.shell.switch_org", "Switch organization"),
  allOrgs: msg("admin.shell.all_orgs", "All organizations"),
  event: msg("admin.shell.event", "Event"),
  edition: msg("admin.shell.edition", "Edition"),
  switchEvent: msg("admin.shell.switch_event", "Switch event or edition"),
  noEvent: msg("admin.shell.no_event", "Choose an event"),
  noEdition: msg("admin.shell.no_edition", "No edition yet"),
  allEvents: msg("admin.shell.all_events", "All events"),
  newEdition: msg("admin.shell.new_edition", "New edition"),
  account: msg("admin.shell.account", "Account"),
  language: msg("admin.shell.language", "Admin language"),
  theme: msg("admin.shell.theme", "Theme"),
  themeLight: msg("admin.shell.theme.light", "Light"),
  themeDark: msg("admin.shell.theme.dark", "Dark"),
  themeSystem: msg("admin.shell.theme.system", "Same as the system"),
  sourceCode: msg("admin.shell.source_code", "Source code"),
  sourceCodeDetail: msg(
    "admin.shell.source_code.detail",
    "openodeon {version}, free software under the GNU AGPL",
  ),
  signOut: msg("admin.shell.sign_out", "Sign out"),
  waiting: msg(
    "admin.nav.forms_waiting",
    "{count, plural, one {# submission to handle} other {# submissions to handle}}",
  ),
  role: msg("admin.shell.role", "Role: {role}"),
};

/** The last event and edition opened in an organization, kept in this browser. */
const lastKey = (orgId: string) => `odeon.admin.last.${orgId}`;
function readLast(orgId: string): { event?: string; edition?: string } {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(lastKey(orgId)) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/**
 * The event and edition the sidebar works on: the ones in the URL, or, on a page that names none
 * (the organization's pages, an event's settings), the last ones opened, so every section stays
 * one click away.
 */
function useScope() {
  const { org } = useOrg();
  const ctx = useOptionalEventCtx();
  const last = useMemo(() => readLast(org.id), [org.id]);
  const events = useQuery(eventsQuery(org.id)).data ?? [];
  const event =
    ctx?.event ??
    events.find((e) => e.slug === last.event) ??
    (events.length === 1 ? events[0] : undefined);
  const listed = useQuery({
    ...editionsQuery(org.id, event?.id ?? ""),
    enabled: !ctx && Boolean(event),
  }).data;
  const editions = ctx?.editions ?? listed ?? [];
  const edition =
    ctx?.edition ??
    editions.find((e) => e.id === last.edition) ??
    (event && currentEdition(event, editions)) ??
    editions[0];
  const urlEvent = ctx?.event.slug;
  const urlEdition = ctx?.edition?.id;
  useEffect(() => {
    if (!urlEvent || !urlEdition) return;
    try {
      localStorage.setItem(
        lastKey(org.id),
        JSON.stringify({ event: urlEvent, edition: urlEdition }),
      );
    } catch {
      // Without storage the sidebar only forgets the last event.
    }
  }, [org.id, urlEvent, urlEdition]);
  return { events, event, editions, edition, defaultLocale: event?.locales.defaultLocale };
}

/** What the sidebar shows for the current page: the sections, the open one and its entries. */
function useNav() {
  const { org, can } = useOrg();
  const scope = useScope();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // The path from the organization on, whatever the app is mounted under.
  const at = pathname.indexOf(`/o/${org.slug}`);
  const path = at < 0 ? pathname : pathname.slice(at);
  const p = { org: org.slug, event: scope.event?.slug ?? "", edition: scope.edition?.id ?? "" };
  const instanceAdmin = useInstanceAdmin();
  const active = areaOfPath(path, p);
  const current = navItemOfPath(path, p);
  // An instance admin's entry also shows to someone who opened its screen by its address, so the
  // sidebar marks the screen they are on (it tells them it is not theirs to use).
  const usable = navItems().filter(
    (i) =>
      navAvailable(i, p) &&
      navPermitted(i, can) &&
      !(i.area === "tickets" && scope.event && !sells(scope.event)) &&
      !(i.notForVenue && isVenue(scope.event)) &&
      (!i.instanceAdmin || instanceAdmin || i.id === current?.id),
  );
  // How many submissions wait across the event's forms, for the forms' section in the rail and the
  // inbox's entry: asked in every section of the event, by those who read submissions.
  const readsForms = Boolean(scope.event) && can("forms:read");
  const waiting = waitingOf(
    useQuery({
      ...submissionCountsQuery(org.id, scope.event?.id ?? ""),
      enabled: readsForms,
    }).data,
  );
  /**
   * The page a section opens on: its first entry. The forms' inbox is passed over unless
   * submissions are known to wait, so the section never opens on an empty inbox.
   */
  const home = (area: NavArea): string | undefined => {
    if (area === "event" && p.event && !p.edition) return `/o/${p.org}/e/${p.event}`;
    const inArea = usable.filter(
      (i) => i.area === area && !i.hidden && (!i.waiting || waiting > 0),
    );
    const first = [undefined, ...NAV_GROUPS]
      .flatMap((g) => inArea.filter((i) => i.group === g))
      .at(0);
    return first?.to(p);
  };
  /** The event's sections the caller has an entry in. */
  const areas = NAV_AREAS.filter(
    (a) =>
      a !== "organization" &&
      areaPermitted(a, can) &&
      !(a === "tickets" && scope.event && !sells(scope.event)),
  );
  /**
   * Whether a section is a product the event does not have: it stays, locked, but for its
   * emergency entries (`products.tsx`).
   */
  const locked = (area: NavArea) => {
    const product = productOfArea(area);
    return Boolean(product && scope.event && !hasProduct(scope.event, product));
  };
  // Whether the website and the app are on: asked where a section can be opened, for an edition,
  // and not for a product the event does not have.
  const asks = (a: Product) => Boolean(scope.edition) && areas.includes(a) && !locked(a);
  const on = useProductsOn(scope.event?.id, { site: asks("site"), app: asks("app") });
  /**
   * Whether a section is a product the event has that nobody turned on yet: it stays, and its
   * screens are the one that turns it on (`product-start.tsx`).
   */
  const off = (area: NavArea) => {
    const product = productOfArea(area);
    return Boolean(product && on[product] === false);
  };
  /** Whether a section's product is still being asked about. */
  const asking = (area: NavArea) => {
    const product = productOfArea(area);
    return Boolean(product && on.pending[product]);
  };
  return { scope, p, usable, active, current, home, areas, locked, off, asking, waiting };
}
export type Nav = ReturnType<typeof useNav>;

/** From this width the sidebar is beside the page; below, it is a drawer over it. */
const DESKTOP = "(min-width: 1024px)";

/**
 * The organization console's frame. The sidebar has two columns: a rail with the organization and,
 * under it, the sections of the event, and the open one's context and entries. The page is beside
 * it. At desktop width the second column can be collapsed (`useSidebarCollapsed`); below, the
 * sidebar is a modal drawer: focus moves into it, the page behind is inert, Escape, the backdrop
 * and choosing a destination close it, and focus goes back to the button that opened it.
 */
export function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  const nav = useNav();
  const desktop = useMediaQuery(DESKTOP, true);
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const [opened, setOpen] = useState(false);
  const open = opened && !desktop;
  const [wide, setWide] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [endSlot, setEndSlot] = useState<HTMLElement | null>(null);
  const [othersSlot, setOthersSlot] = useState<HTMLElement | null>(null);
  const [primarySlot, setPrimarySlot] = useState<HTMLElement | null>(null);
  const actionSlots = useMemo(
    () => ({ others: othersSlot, primary: primarySlot }),
    [othersSlot, primarySlot],
  );
  const sidebar = useRef<HTMLDivElement | null>(null);
  const toggle = useRef<HTMLButtonElement | null>(null);
  const [searching, setSearching] = useState(false);
  useCommandShortcut(searching, setSearching);
  const openSearch = () => setSearching(true);
  const path = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => setOpen(false), [path, desktop]);
  useEffect(() => {
    if (!open) return;
    const drawer = sidebar.current;
    const button = toggle.current;
    drawer?.focus();
    // Not the Escape that closed a menu opened from the drawer, nor one pressed in a layer over it
    // (the command menu, a menu's content), which are outside it.
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as Node | null;
      const inDrawer = !at || at === document.body || Boolean(drawer?.contains(at));
      if (e.key === "Escape" && !e.defaultPrevented && inDrawer) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      // Back to the button, unless what closed the drawer already put focus in the page.
      const at = document.activeElement;
      if (!at || at === document.body || drawer?.contains(at)) button?.focus();
    };
  }, [open]);
  const area = NAV_AREA_META[nav.active];
  const AreaIcon = area.icon;
  // A screen of a product the event lacks is the one page that says so, in place of the screen,
  // whose code then does not load, except the section's emergency entries the caller may use
  // (`NavItem.emergency`). Only once the event of the address is known.
  const ctx = useOptionalEventCtx();
  const lockedProduct = productOfArea(nav.active);
  const lever = nav.usable.find((i) => i.area === nav.active && i.emergency);
  const onLever = Boolean(nav.current?.emergency && nav.usable.includes(nav.current));
  const page =
    ctx && nav.active === "tickets" && !sells(ctx.event) ? (
      <ProductLocked key="tickets" product="tickets" eventId={ctx.event.id} />
    ) : ctx && lockedProduct && !hasProduct(ctx.event, lockedProduct) && !onLever ? (
      <ProductLocked
        key={lockedProduct}
        product={lockedProduct}
        eventId={ctx.event.id}
        lever={lever?.to(nav.p)}
      />
    ) : ctx && nav.off(nav.active) && !onLever ? (
      // A product that is off: the screen that turns it on, in place of every screen of it.
      <ProductStart key={nav.active} product={lockedProduct!} />
    ) : ctx && nav.asking(nav.active) && !onLever ? (
      // Not its screens for a moment and then the screen that turns it on.
      <Loading />
    ) : (
      children
    );
  const areaHome = nav.home(nav.active);
  const areaEntries = nav.usable.filter((i) => i.area === nav.active && !i.hidden);
  // The screen's entry is called as its section is (the forms' list, in Forms).
  const sameName = areaEntries.some(
    (i) => i.id === nav.current?.id && t(i.label) === t(area.label),
  );
  // What the address alone says of the screen, for the tab's title until the screen names itself.
  const routeTitle = t((nav.current ?? area).label);
  useRouteDocumentTitle(routeTitle);
  const toggleLabel = desktop
    ? t(collapsed ? L.showNav : L.hideNav)
    : t(open ? L.closeMenu : L.openMenu);
  const toggleButton = (
    <Button
      ref={toggle}
      variant="ghost"
      size="icon-sm"
      onClick={() => (desktop ? setCollapsed(!collapsed) : setOpen(!open))}
      aria-label={toggleLabel}
      aria-expanded={desktop ? !collapsed : open}
      aria-controls={desktop ? "shell-section" : "shell-sidebar"}
    >
      {!desktop ? (
        <Menu aria-hidden="true" />
      ) : collapsed ? (
        <PanelLeftOpen aria-hidden="true" />
      ) : (
        <PanelLeftClose aria-hidden="true" />
      )}
    </Button>
  );
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        inert={open}
        className="sr-only z-50 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:start-2 focus:top-2"
      >
        {t(L.skip)}
      </a>
      {open ? (
        <div
          className="fixed inset-0 z-30 bg-overlay lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      ) : null}
      {/* One element for both forms, so a menu opened in it survives a resize: a dialog while it
          is the drawer, a plain container of the two navigations beside the page. */}
      <div
        ref={sidebar}
        id="shell-sidebar"
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        aria-label={open ? t(L.menu) : undefined}
        tabIndex={-1}
        // A destination was chosen (the page it leads to may be the one already shown).
        onClick={(e) => {
          if ((e.target as Element).closest("a[href], [data-closes-menu]")) setOpen(false);
        }}
        className={cn(
          // A printed page (a partner's report) is the screen alone.
          "fixed inset-y-0 start-0 z-40 flex w-[21.5rem] max-w-full border-e bg-sidebar outline-none transition-transform print:hidden lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:shrink-0",
          collapsed && "lg:w-auto",
          !open && "max-lg:invisible max-lg:-translate-x-full",
        )}
      >
        <SectionRail nav={nav} compact={collapsed && desktop} onSearch={openSearch} />
        <div
          id="shell-section"
          className={cn("flex min-w-0 flex-1 flex-col", collapsed && "lg:hidden")}
        >
          <SectionHeader nav={nav} onClose={() => setOpen(false)} />
          <div className="px-3">
            <CommandTrigger onOpen={openSearch} />
          </div>
          <SectionNav nav={nav} />
        </div>
      </div>
      <CommandMenu
        nav={nav}
        open={searching}
        onOpenChange={setSearching}
        onChosen={() => setOpen(false)}
      />
      {/* `overflow-x-clip`: the bars of a page run on past the main column to the window's edge. */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-clip" inert={open}>
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur-md print:hidden sm:px-4">
          {/* One button where the sidebar meets the page: it opens the drawer below desktop width
              and collapses the section's navigation from it. */}
          {desktop ? <Tooltip content={toggleLabel}>{toggleButton}</Tooltip> : toggleButton}
          {/* The path to the screen: the section, then the title the screen puts in the slot
              (`PageHeader`). A screen that puts none gets the name of its sidebar entry. */}
          {/* Clipped where the bar is short of room, so nothing at its end ever covers it. */}
          <Breadcrumb className="flex-1 overflow-clip [overflow-clip-margin:0.25rem]">
            <span role={sameName ? undefined : "listitem"} className="flex shrink-0 items-center">
              {sameName ? (
                // A screen called as its section is: the path says the name once.
                <AreaIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              ) : areaHome ? (
                <NavLink
                  to={areaHome}
                  className="flex items-center gap-2 rounded-sm text-muted-foreground hover:text-foreground"
                >
                  <AreaIcon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="max-sm:sr-only">{t(area.label)}</span>
                </NavLink>
              ) : (
                <span className="flex items-center gap-2 text-muted-foreground">
                  <AreaIcon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="max-sm:sr-only">{t(area.label)}</span>
                </span>
              )}
            </span>
            {/* `contents`: the steps the screen adds are items of the same row and list. */}
            <div ref={setSlot} className="peer contents" />
            {nav.current ? (
              <span role="listitem" className="hidden min-w-0 items-center peer-empty:flex">
                <CrumbSeparator />
                <span aria-current="page" className="truncate font-medium">
                  {t(nav.current.label)}
                </span>
              </span>
            ) : null}
          </Breadcrumb>
          {/* The screen's actions (`TopBarActions`), then what its section shows on every one of
              its screens (`HeaderEndSlotContext`). */}
          <TopBarEnd
            setOthers={setOthersSlot}
            setPrimary={setPrimarySlot}
            setSection={setEndSlot}
          />
        </header>
        <OfflineNotice />
        <main
          id="main"
          tabIndex={-1}
          className={cn(
            // `--sticky-top`: where the top bar ends, for what sticks under it (table headers).
            // At the start of the window, under the path in the top bar, at every width.
            "w-full flex-1 px-3 py-5 outline-none [--sticky-top:3.5rem] print:max-w-none print:p-0 sm:px-6",
            wide ? "max-w-[120rem]" : "max-w-6xl",
          )}
        >
          <RouteTitleContext.Provider value={routeTitle}>
            <HeaderSlotContext.Provider value={slot}>
              <HeaderEndSlotContext.Provider value={endSlot}>
                <HeaderActionsSlotContext.Provider value={actionSlots}>
                  <WideMainContext.Provider value={setWide}>{page}</WideMainContext.Provider>
                </HeaderActionsSlotContext.Provider>
              </HeaderEndSlotContext.Provider>
            </HeaderSlotContext.Provider>
          </RouteTitleContext.Provider>
        </main>
      </div>
    </div>
  );
}

/**
 * The rail: the organization on top, then one button per section of the event. It never changes
 * with the page. `compact`: the section's column is collapsed, so the rail also says which event
 * and edition the sections work on, with the way to another one.
 *
 * A section that needs an event or an edition there is none of yet is not a link: its button says
 * what is missing (to everyone: a description, a tooltip and, when pressed, a message) and opens
 * the page where the event is chosen or the edition made.
 */
function SectionRail({
  nav,
  compact,
  onSearch,
}: {
  nav: Nav;
  compact: boolean;
  onSearch: () => void;
}) {
  const t = useT();
  const { org } = useOrg();
  const toast = useToast();
  const navigate = useNavigate();
  const hint = useId();
  const { p, active, home, scope } = nav;
  // Whether the site and the app are live: only said where they can be opened, for an edition,
  // and not for a product the event does not have.
  const shows = (a: "site" | "app") =>
    Boolean(scope.edition) && nav.areas.includes(a) && !nav.locked(a) && !nav.off(a);
  const published = usePublishedStates(scope.event?.id, { site: shows("site"), app: shows("app") });
  const item =
    "group flex w-full flex-col items-center gap-1 rounded-md px-0.5 py-2 text-center text-[0.6875rem] leading-tight font-medium text-rail-muted transition-colors hover:text-rail-foreground data-[open=true]:text-rail-foreground";
  const explain = async (message: string) => {
    toast({ title: message });
    await navigate({ to: scope.event ? `/o/${p.org}/e/${p.event}` : `/o/${p.org}` });
    // After the drawer, if this was pressed in it, has closed and freed the page.
    requestAnimationFrame(() => document.getElementById("main")?.focus());
  };
  return (
    // A dark island whatever the theme: what is drawn on it takes the dark theme's tones.
    <div className="dark flex w-[5.5rem] shrink-0 flex-col bg-rail pt-4 pb-3 text-rail-foreground [--border:rgb(255_255_255/0.12)]">
      <nav
        aria-label={t(L.sections)}
        className="min-h-0 w-full flex-1 overflow-y-auto px-1.5 [scrollbar-width:none]"
      >
        {/* The organization holds the events: it sits above the event's sections, apart. Its name
            is as long as it likes, so it is said in a tooltip and the label is the section's. */}
        <Tooltip content={org.name}>
          <NavLink
            to={home("organization") ?? `/o/${p.org}`}
            data-open={active === "organization"}
            current={active === "organization" ? "true" : undefined}
            aria-label={t(NAV_AREA_META.organization.label)}
            className="group flex flex-col items-center gap-1.5 rounded-md px-0.5 py-2 text-center text-[0.6875rem] leading-tight font-medium text-rail-muted transition-colors hover:text-rail-foreground data-[open=true]:text-rail-foreground"
          >
            <span
              className="flex size-10 items-center justify-center rounded-md bg-rail-foreground text-base font-semibold text-rail ring-offset-2 ring-offset-rail transition-shadow group-hover:ring-2 group-hover:ring-rail-muted group-data-[open=true]:ring-2 group-data-[open=true]:ring-rail-foreground"
              aria-hidden="true"
            >
              {org.name.slice(0, 1).toLocaleUpperCase()}
            </span>
            <span className="w-full hyphens-auto break-words" aria-hidden="true">
              {t(NAV_AREA_META.organization.label)}
            </span>
          </NavLink>
        </Tooltip>
        <hr className="mx-3 my-2" />
        {compact && scope.event ? (
          <>
            <EventSwitcher nav={nav} compact />
            <hr className="mx-3 my-2" />
          </>
        ) : null}
        {/* The column with the search box is collapsed: the search is one button here. */}
        {compact ? (
          <>
            <CommandTrigger onOpen={onSearch} compact />
            <hr className="mx-3 my-2" />
          </>
        ) : null}
        <ul className="flex flex-col gap-1">
          {nav.areas.map((a) => {
            const { icon: Icon, label } = NAV_AREA_META[a];
            const to = home(a);
            const locked = nav.locked(a);
            const off = nav.off(a);
            const state = to && (a === "site" || a === "app") ? published[a] : undefined;
            const waits = Boolean(to) && a === "forms" && nav.waiting > 0;
            const body = (
              <>
                <span className="relative flex h-8 w-12 items-center justify-center rounded-full transition-colors group-hover:bg-rail-hover group-data-[open=true]:bg-rail-active">
                  <Icon className={cn("size-5", off && "opacity-50")} aria-hidden="true" />
                  {locked ? (
                    <LockedMark />
                  ) : off ? (
                    <OffMark />
                  ) : state ? (
                    <PublishedDot state={state} />
                  ) : waits ? (
                    <WaitingCount count={nav.waiting} />
                  ) : null}
                </span>
                <span className="w-full hyphens-auto break-words">{t(label)}</span>
              </>
            );
            if (!to) {
              const missing = scope.event
                ? t(L.needEdition)
                : scope.events.length
                  ? t(L.needEvent)
                  : t(L.needFirstEvent);
              return (
                <li key={a}>
                  <Tooltip content={missing}>
                    <button
                      type="button"
                      data-closes-menu
                      aria-describedby={`${hint}-${a}`}
                      onClick={() => void explain(missing)}
                      className={cn(item, "opacity-60")}
                    >
                      {body}
                    </button>
                  </Tooltip>
                  <span id={`${hint}-${a}`} className="sr-only">
                    {missing}
                  </span>
                </li>
              );
            }
            const described = locked
              ? t(PR.locked)
              : off
                ? t(PO.off)
                : state
                  ? t(PUBLISHED_TEXT[state])
                  : waits
                    ? t(L.waiting, { count: nav.waiting })
                    : null;
            return (
              <li key={a}>
                {/* The open section is marked here: a section's first page is not a prefix of its
                    other pages, so the address of the link does not tell. */}
                <NavLink
                  to={to}
                  data-open={a === active}
                  data-locked={locked || undefined}
                  data-off={off || undefined}
                  current={a === active ? "true" : undefined}
                  // The state is the link's description, not part of its name ("Site").
                  aria-describedby={described ? `${hint}-${a}-state` : undefined}
                  className={item}
                >
                  {body}
                </NavLink>
                {described ? (
                  <span id={`${hint}-${a}-state`} className="sr-only">
                    {described}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </nav>
      <UserMenu />
    </div>
  );
}

const PUBLISHED_TEXT: Record<PublishedState, MessageDescriptor> = {
  live: msg("admin.shell.published.live", "Published"),
  changed: msg("admin.shell.published.changed", "Published, with changes not published yet"),
  never: msg("admin.shell.published.never", "Not published yet"),
};

/**
 * The dot on the site's or the app's icon: green when it is live as it is, amber when the draft
 * holds changes the live version does not, an amber ring when nothing was ever published. The
 * words are the link's description.
 */
function PublishedDot({ state }: { state: PublishedState }) {
  return (
    <span
      aria-hidden="true"
      data-published={state}
      className={cn(
        "absolute end-1.5 top-1 size-2 rounded-full ring-2 ring-rail",
        state === "live" && "bg-success",
        state === "changed" && "bg-warning",
        state === "never" && "border-2 border-warning bg-rail",
      )}
    />
  );
}

/**
 * How many submissions wait in the inbox, on the forms' icon: a number in a pill, as an inbox
 * counts, where a product's published dot is. Past 99 it reads "99+". Its words are the link's
 * description.
 */
function WaitingCount({ count }: { count: number }) {
  const f = useFormat();
  return (
    <span
      aria-hidden="true"
      data-testid="rail-waiting"
      className="absolute start-1/2 -top-1 ms-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-warning-soft px-1 text-[0.625rem] leading-none font-semibold text-warning tabular-nums ring-2 ring-rail"
    >
      {count > 99 ? `${f.number(99)}+` : f.number(count)}
    </span>
  );
}

/**
 * The lock on the icon of a product the event does not have, where the published dot would be.
 * Its words are the link's description.
 */
function LockedMark() {
  return (
    <span
      aria-hidden="true"
      className="absolute end-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-rail text-rail-muted"
    >
      <Lock className="size-3" />
    </span>
  );
}

/**
 * The mark on the icon of a product that is off, where the published dot would be: a hollow grey
 * dot. Its words are the link's description.
 */
function OffMark() {
  return (
    <span
      aria-hidden="true"
      className="absolute end-1.5 top-1 size-2 rounded-full border-2 border-rail-muted bg-rail ring-2 ring-rail"
    />
  );
}

/** "All organizations", unless that page would send the person straight back (`routes/orgs.tsx`). */
function AllOrgsItem({ count }: { count: number }) {
  const t = useT();
  const navigate = useNavigate();
  // With one organization the page only has something to show for a pending invitation.
  const invitations = useQuery({ ...invitationsQuery, enabled: count <= 1 });
  if (count <= 1 && !invitations.data?.some((i) => i.status === "pending")) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => navigate({ to: "/orgs" })}>{t(L.allOrgs)}</DropdownMenuItem>
    </>
  );
}

function OrgSwitcher() {
  const t = useT();
  const { org } = useOrg();
  const { data: orgs = [] } = useQuery(organizationsQuery);
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={SCOPE_BUTTON}
          aria-label={`${t(L.switchOrg)}: ${org.name}`}
        >
          <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">
            {org.name}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>{t(L.switchOrg)}</DropdownMenuLabel>
        {orgs.map((o) => (
          <DropdownMenuItem
            key={o.id}
            onSelect={() => navigate({ to: "/o/$org", params: { org: o.slug } })}
          >
            <Building2 aria-hidden="true" />
            <span className="flex-1 truncate">{o.name}</span>
            {o.id === org.id ? <Check aria-hidden="true" /> : null}
          </DropdownMenuItem>
        ))}
        <AllOrgsItem count={orgs.length} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The control that says what the section works on, and opens the way to another one: a card. */
const SCOPE_BUTTON =
  "mt-1 flex w-full items-center gap-2 rounded-md border bg-surface px-3 py-2.5 text-start transition-colors hover:border-border-strong data-[state=open]:border-foreground";

/** The top of the open section: its name and what it works on (the organization, or the event). */
function SectionHeader({ nav, onClose }: { nav: Nav; onClose: () => void }) {
  const t = useT();
  return (
    <div className="p-3">
      <div className="flex h-8 items-center justify-between gap-2 ps-2">
        <p className="ui-label">{t(NAV_AREA_META[nav.active].label)}</p>
        <Button
          variant="ghost"
          size="icon-sm"
          className="-my-1 lg:hidden"
          onClick={onClose}
          aria-label={t(L.closeMenu)}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {nav.active === "organization" ? <OrgSwitcher /> : <EventSwitcher nav={nav} />}
    </div>
  );
}

/**
 * The event and edition the section works on, and the way to another one. `compact` is its form in
 * the rail, while the section's column is collapsed.
 */
function EventSwitcher({ nav, compact = false }: { nav: Nav; compact?: boolean }) {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const navigate = useNavigate();
  const { locale } = useI18n();
  const { scope, p, current } = nav;
  const { event, edition } = scope;
  const locales = [locale, scope.defaultLocale];
  const eventNames = scope.events.map((e) => eventName(e, locales) || undefined);
  if (!event) {
    if (compact) return null;
    return (
      <Link
        to="/o/$org"
        params={{ org: org.slug }}
        className={cn(SCOPE_BUTTON, "text-sm text-muted-foreground")}
      >
        {t(L.noEvent)}
      </Link>
    );
  }
  const name = edition ? editionName(edition, locales) : "";
  const days = edition && editionDays(edition);
  // A venue's one edition is the event itself: the menu offers no other.
  const venue = isVenue(event);
  // The edition's name first; the event's slug, an address, under it.
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {compact ? (
          <button
            type="button"
            className="flex w-full flex-col items-center gap-0.5 rounded-md px-0.5 py-2 text-center text-[0.6875rem] leading-tight transition-colors hover:bg-rail-hover data-[state=open]:bg-rail-hover"
            aria-label={[t(L.switchEvent), name || t(L.noEdition), event.slug].join(", ")}
          >
            <ChevronsUpDown className="mb-0.5 size-4 text-rail-muted" aria-hidden="true" />
            <span className={cn("w-full truncate", name ? "font-semibold" : "text-rail-muted")}>
              {name ? <bdi>{name}</bdi> : t(L.noEdition)}
            </span>
            <span className="w-full truncate font-mono text-[0.625rem] text-rail-muted">
              {event.slug}
            </span>
          </button>
        ) : (
          <button type="button" className={SCOPE_BUTTON} aria-label={t(L.switchEvent)}>
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "block truncate text-sm tracking-tight",
                  name ? "font-semibold" : "text-muted-foreground",
                )}
              >
                {name ? <bdi>{name}</bdi> : t(L.noEdition)}
              </span>
              {/* The dates say which year this is, where edition names look alike. */}
              {days ? (
                <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                  <CalendarDays
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="truncate">{f.dateRange(...days)}</span>
                </span>
              ) : null}
              <span className="mt-0.5 block truncate font-mono text-[0.6875rem] text-muted-foreground">
                {event.slug}
              </span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side={compact ? "right" : undefined} className="w-64">
        {venue ? null : (
          <>
            <DropdownMenuLabel>{t(L.edition)}</DropdownMenuLabel>
            {scope.editions.map((e) => {
              const range = editionDays(e);
              return (
                <DropdownMenuItem
                  key={e.id}
                  // The same screen of the other edition, when the screen is an edition's.
                  onSelect={() => navigate({ to: editionTarget(p, current, e.id) })}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{editionName(e, locales)}</span>
                    {range ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {f.dateRange(...range)}
                      </span>
                    ) : null}
                  </span>
                  {e.id === edition?.id ? <Check aria-hidden="true" /> : null}
                </DropdownMenuItem>
              );
            })}
            {can("settings:manage") ? (
              <DropdownMenuItem
                onSelect={() =>
                  navigate({
                    to: "/o/$org/e/$event/editions/new",
                    params: { org: org.slug, event: event.slug },
                  })
                }
              >
                <Plus aria-hidden="true" />
                {t(L.newEdition)}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel>{t(L.event)}</DropdownMenuLabel>
        {scope.events.map((e, i) => (
          <DropdownMenuItem
            key={e.id}
            onSelect={() => navigate({ to: eventTarget(org.slug, e.slug) })}
          >
            {eventNames[i] ? (
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  <bdi>{eventNames[i]}</bdi>
                </span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {e.slug}
                </span>
              </span>
            ) : (
              <span className="flex-1 truncate font-mono">{e.slug}</span>
            )}
            {e.id === event.id ? <Check aria-hidden="true" /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => navigate({ to: "/o/$org", params: { org: org.slug } })}>
          {t(L.allEvents)}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The open section's entries, in their groups. */
function SectionNav({ nav }: { nav: Nav }) {
  const t = useT();
  const f = useFormat();
  const { p, usable, active, current } = nav;
  // A product that is off has one screen, the one that turns it on: its entries come with it.
  if (nav.off(active)) {
    return (
      <nav className="flex-1 overflow-y-auto p-3" aria-label={t(L.navigation)}>
        <p className="rounded-md border border-dashed border-border-strong px-3 py-2.5 text-sm text-muted-foreground">
          {t(active === "site" ? PO.siteNote : PO.appNote)}
        </p>
      </nav>
    );
  }
  const inArea = usable.filter((i) => i.area === active && !i.hidden);
  const groups = [undefined, ...NAV_GROUPS]
    .map((g) => ({ group: g, items: inArea.filter((i) => i.group === g) }))
    .filter((g) => g.items.length);
  return (
    <nav className="flex-1 overflow-y-auto p-3" aria-label={t(L.navigation)}>
      {groups.map(({ group, items }) => (
        <div key={group ?? ""} className="mb-5">
          {group ? <p className="ui-label px-2.5 pb-2">{t(NAV_GROUP_LABELS[group])}</p> : null}
          <ul className="flex flex-col gap-0.5">
            {items.map((i) => {
              const Icon = i.icon;
              return (
                <li key={i.id}>
                  {/* The entry of the path (`navItemOfPath`): an item's page marks its list, a
                      tab with a route of its own marks the screen it is a tab of. */}
                  <NavLink
                    to={i.to(p)}
                    current={current?.id === i.id ? "page" : undefined}
                    data-current={current?.id === i.id || undefined}
                    className="group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground data-[current]:bg-surface data-[current]:font-medium data-[current]:text-foreground data-[current]:shadow-[0_0_0_1px_var(--border)]"
                  >
                    <Icon
                      className="size-4 shrink-0 group-data-[current]:text-foreground"
                      aria-hidden="true"
                    />
                    <span className="truncate">{t(i.label)}</span>
                    {i.waiting && nav.waiting > 0 ? (
                      // Read after the entry's name, as words of their own.
                      <>
                        {" "}
                        <Badge
                          tone="warning"
                          className="ms-auto shrink-0 px-1.5 tabular-nums"
                          data-testid="nav-waiting"
                          title={t(L.waiting, { count: nav.waiting })}
                        >
                          <span aria-hidden="true">{f.number(nav.waiting)}</span>
                          <span className="sr-only">{t(L.waiting, { count: nav.waiting })}</span>
                        </Badge>
                      </>
                    ) : null}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export const ROLE_LABELS = {
  owner: msg("admin.role.owner", "Owner"),
  admin: msg("admin.role.admin", "Admin"),
  editor: msg("admin.role.editor", "Editor"),
  translator: msg("admin.role.translator", "Translator"),
  viewer: msg("admin.role.viewer", "Viewer"),
  sales: msg("admin.role.sales", "Sales"),
  member: msg("admin.role.viewer", "Viewer"),
  // Time-boxed access the operator gave its staff.
  support: msg("admin.role.support", "Support access"),
} as const;

export function useRoleLabel() {
  const t = useT();
  return (role: string) =>
    role
      .split(",")
      .map((r) => r.trim())
      .map((r) => (r in ROLE_LABELS ? t(ROLE_LABELS[r as keyof typeof ROLE_LABELS]) : r))
      .join(", ");
}

/** The first letter of a name, whole (an accented or astral letter is one), in capitals. */
function initialOf(name: string): string {
  const first = name.trim().match(/^\P{M}\p{M}*/u)?.[0] ?? "";
  return first.toLocaleUpperCase();
}

/** The account, at the foot of the rail: who is signed in, the admin language, the theme, sign out. */
function UserMenu() {
  const t = useT();
  const { session, member, me } = useOrg();
  const { source } = me.instance;
  const roleLabel = useRoleLabel();
  const { locale, choose: setLocale } = useAdminLanguage(session);
  const { choice, setChoice } = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const initial = initialOf(session.user.name?.trim() || session.user.email);
  return (
    <div className="flex justify-center px-1 pt-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t(L.account)}
            className="flex size-10 items-center justify-center rounded-full border border-rail-muted/50 text-sm font-medium text-rail-foreground transition-colors hover:border-rail-foreground hover:bg-rail-hover data-[state=open]:border-rail-foreground data-[state=open]:bg-rail-hover"
          >
            {/* Who is signed in, at a glance: the first letter of their name or address. */}
            <span aria-hidden="true">{initial}</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="end" className="w-64">
          {/* Who is signed in, not a group's name: set as text, not as a label. */}
          <DropdownMenuLabel className="tracking-normal normal-case">
            <span className="block truncate text-sm font-semibold text-foreground">
              {session.user.email}
            </span>
            <span className="mt-0.5 block text-xs font-normal">
              {t(L.role, { role: roleLabel(member.role) })}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Languages aria-hidden="true" />
              <span className="flex-1">{t(L.language)}</span>
              <span className="text-xs text-muted-foreground" lang={locale}>
                {nativeLanguageName(locale)}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={locale} onValueChange={setLocale}>
                {ADMIN_LOCALES.map((l) => (
                  <DropdownMenuRadioItem key={l} value={l} lang={l}>
                    {nativeLanguageName(l)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <SunMoon aria-hidden="true" />
              {t(L.theme)}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={choice}
                onValueChange={(v) => setChoice(v as ThemeChoice)}
              >
                <DropdownMenuRadioItem value="light">{t(L.themeLight)}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark">{t(L.themeDark)}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="system">{t(L.themeSystem)}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          {/* Where the source of the code this install runs is published (AGPL section 13). */}
          <DropdownMenuItem asChild>
            <a href={source.url} target="_blank" rel="noreferrer" data-testid="source-code">
              <Code aria-hidden="true" />
              <span className="flex min-w-0 flex-col">
                <span>{t(L.sourceCode)}</span>
                <span className="text-xs text-muted-foreground">
                  {t(L.sourceCodeDetail, { version: source.release })}
                </span>
              </span>
            </a>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={async () => {
              await auth.signOut().catch(() => undefined);
              qc.clear();
              forgetListViews();
              await navigate({ to: "/sign-in" });
            }}
          >
            <LogOut aria-hidden="true" />
            {t(L.signOut)}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
