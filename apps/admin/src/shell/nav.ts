/**
 * The navigation registry. The admin is cut into seven sections (`NavArea`): the organization, the
 * event, its content (partners and banners among it), its tickets, its website, its app and its
 * forms. The sidebar shows one section at a time. Each screen
 * is one entry here and one route: an area adds its entry with `registerNav` (see `areas.ts`) next
 * to its route in `routes/router.tsx`, and appears in its section for the roles that may use it.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import {
  Boxes,
  Building2,
  CalendarCog,
  CalendarDays,
  CalendarRange,
  Globe,
  FormInput,
  Layers,
  LayoutDashboard,
  Settings,
  Smartphone,
  Ticket,
  Timer,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "../auth/permissions.ts";
import { listPath, RESOURCES, resourceTabs } from "../content/resources.ts";

/** What an entry needs in the URL: organization entries always work, edition ones need an edition. */
export type NavLevel = "organization" | "event" | "edition";

/** The sections of the admin, in the order of the sidebar. */
export const NAV_AREAS = [
  "organization",
  "event",
  "content",
  "tickets",
  "site",
  "app",
  "forms",
] as const;
export type NavArea = (typeof NAV_AREAS)[number];

export const NAV_AREA_META: Record<NavArea, { label: MessageDescriptor; icon: LucideIcon }> = {
  organization: { label: msg("admin.nav.section.organization", "Organization"), icon: Building2 },
  event: { label: msg("admin.nav.section.event", "Event"), icon: CalendarDays },
  content: { label: msg("admin.nav.section.content", "Content"), icon: Layers },
  tickets: { label: msg("admin.nav.section.tickets", "Tickets"), icon: Ticket },
  site: { label: msg("admin.nav.section.site", "Site"), icon: Globe },
  app: { label: msg("admin.nav.section.app", "App"), icon: Smartphone },
  forms: { label: msg("admin.nav.section.forms", "Forms"), icon: FormInput },
};

/** Headed groups inside a section, in order. Entries without a group come first, without a heading. */
export const NAV_GROUPS = ["program", "editorial", "promotion", "data", "translation"] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

export const NAV_GROUP_LABELS: Record<NavGroup, MessageDescriptor> = {
  program: msg("admin.nav.group.program", "Program"),
  editorial: msg("admin.nav.group.editorial", "Editorial"),
  promotion: msg("admin.nav.group.promotion", "Promotion"),
  data: msg("admin.nav.group.data", "Data"),
  translation: msg("admin.nav.section.translation", "Translation"),
};

export interface NavParams {
  org: string;
  event?: string;
  edition?: string;
}

export interface NavItem {
  id: string;
  label: MessageDescriptor;
  icon: LucideIcon;
  level: NavLevel;
  /** The section of the sidebar. */
  area: NavArea;
  /** The headed group inside the section, if any. */
  group?: NavGroup;
  /** The path under /admin. */
  to: (p: Required<NavParams>) => string;
  /** Active only on its own path, not on the paths under it. */
  exact?: boolean;
  /** Other screens the entry stands for: the tabs of its screen that have routes of their own. */
  also?: (p: Required<NavParams>) => readonly string[];
  /** Shown only to roles with this permission, or with every one of a list. */
  permission?: Permission | readonly Permission[];
  /** Shown only to the install's instance admins (`useInstanceAdmin`). */
  instanceAdmin?: boolean;
  /**
   * The emergency levers of what its product already has live: the screen opens while the event
   * does not have the section's product, which locks the section's other screens (`products.tsx`).
   */
  emergency?: boolean;
  /**
   * Not an entry of the sidebar: its section's header leads to it. It keeps its title in the top
   * bar and its place in the command menu.
   */
  hidden?: boolean;
  /**
   * The forms' inbox: the entry shows how many submissions wait to be handled, its section's icon
   * is marked while some do, and the section opens on it only then (`layout.tsx`).
   */
  waiting?: boolean;
  /** Not offered for a venue: its one edition's settings are a tab of the event's. */
  notForVenue?: boolean;
  order: number;
}

/** The path of an edition's pages, under /admin. */
export const editionPath = (p: Required<NavParams>) => `/o/${p.org}/e/${p.event}/ed/${p.edition}`;
const edition = editionPath;

/** Where each content resource sits, in sidebar order. */
const RESOURCE_PLACES: Record<string, { area: NavArea; group?: NavGroup }> = {
  sessions: { area: "content", group: "program" },
  "activity-entries": { area: "content", group: "program" },
  lineup: { area: "content", group: "program" },
  "place-entries": { area: "content", group: "program" },
  tags: { area: "content", group: "program" },
  articles: { area: "content", group: "editorial" },
  faqs: { area: "content", group: "editorial" },
  media: { area: "content", group: "editorial" },
  "partner-entries": { area: "content", group: "promotion" },
  pages: { area: "site" },
};
const RESOURCE_ORDER = Object.keys(RESOURCE_PLACES);

const items: NavItem[] = [
  {
    id: "events",
    label: msg("admin.nav.events", "Events"),
    icon: CalendarRange,
    level: "organization",
    area: "organization",
    to: (p) => `/o/${p.org}`,
    exact: true,
    order: 0,
  },
  {
    id: "members",
    label: msg("admin.nav.members", "Members"),
    icon: Users,
    level: "organization",
    area: "organization",
    to: (p) => `/o/${p.org}/members`,
    order: 10,
  },
  {
    id: "jobs",
    label: msg("admin.nav.jobs", "Background jobs"),
    icon: Timer,
    level: "organization",
    area: "organization",
    to: (p) => `/o/${p.org}/jobs`,
    // A diagnostic view: an import shows its own progress, so this is reached by the command menu.
    hidden: true,
    order: 30,
  },
  {
    id: "overview",
    label: msg("admin.nav.overview", "Overview"),
    icon: LayoutDashboard,
    level: "edition",
    area: "event",
    to: (p) => edition(p),
    exact: true,
    order: 0,
  },
  {
    id: "edition-settings",
    label: msg("admin.nav.edition_settings", "Edition settings"),
    icon: CalendarCog,
    level: "edition",
    area: "event",
    to: (p) => `${edition(p)}/settings`,
    notForVenue: true,
    order: 10,
  },
  {
    id: "event-settings",
    label: msg("admin.nav.event_settings", "Event settings"),
    icon: Settings,
    level: "event",
    area: "event",
    to: (p) => `/o/${p.org}/e/${p.event}/settings`,
    order: 20,
  },
  // A resource shown as a tab of another's screen (`tabOf`) has no entry: its paths are the other's.
  ...RESOURCES.filter((r) => !r.tabOf).map<NavItem>((r) => ({
    id: `content:${r.key}`,
    label: r.many,
    icon: r.icon,
    level: "edition",
    ...(RESOURCE_PLACES[r.key] ?? { area: "content", group: "editorial" }),
    // The media library has a screen of its own, pages the site editor's, and what an edition
    // holds of the event's items its list of entries.
    to: (p) =>
      r.key === "media"
        ? `${edition(p)}/media`
        : r.key === "pages"
          ? `${edition(p)}/site/pages`
          : listPath(edition(p), r),
    also: (p) =>
      resourceTabs(r)
        .slice(1)
        // An entry's own editor is under the generic path too.
        .map((tab) => listPath(edition(p), tab))
        .concat(r.entryOf ? [`${edition(p)}/c/${r.key}`] : []),
    order: 10 + (RESOURCE_ORDER.indexOf(r.key) + 1 || RESOURCE_ORDER.length + 1),
  })),
  {
    id: "collections",
    label: msg("admin.nav.collections", "Custom collections"),
    icon: Boxes,
    level: "edition",
    area: "content",
    group: "data",
    to: (p) => `${edition(p)}/collections`,
    order: 100,
  },
];

/**
 * Adds a screen to a section of the sidebar: the extension point of later areas.
 *
 * @public
 */
export function registerNav(item: NavItem) {
  if (items.some((i) => i.id === item.id)) throw new Error(`nav item ${item.id} registered twice`);
  items.push(item);
}

export function navItems(): readonly NavItem[] {
  return [...items].sort((a, b) => a.order - b.order);
}

/**
 * Whether a section has an entry the caller may use. A section whose every entry needs a
 * permission the caller lacks is not shown at all.
 */
export function areaPermitted(area: NavArea, can: (p: Permission) => boolean): boolean {
  return items.some((i) => i.area === area && navPermitted(i, can));
}

/** Whether the caller holds what an entry needs. */
export function navPermitted(item: NavItem, can: (p: Permission) => boolean): boolean {
  return [item.permission ?? []].flat().every((p) => can(p));
}

export function navAvailable(item: NavItem, p: NavParams): boolean {
  if (item.level === "organization") return true;
  if (item.level === "event") return Boolean(p.event);
  return Boolean(p.event && p.edition);
}

/**
 * The entry a path belongs to: the one whose path is the longest prefix of it, so an item's page
 * belongs to the entry of its list. `path` starts at `/o/<org>`.
 */
export function navItemOfPath(path: string, p: NavParams): NavItem | undefined {
  const clean = path.replace(/\/+$/, "");
  const full = { org: p.org, event: p.event ?? "", edition: p.edition ?? "" };
  let best: { item: NavItem; length: number } | undefined;
  for (const item of items) {
    if (!navAvailable(item, p)) continue;
    for (const to of [item.to(full), ...(item.also?.(full) ?? [])]) {
      const hit = clean === to || (!item.exact && clean.startsWith(`${to}/`));
      if (hit && (!best || to.length > best.length)) best = { item, length: to.length };
    }
  }
  return best?.item;
}

/**
 * The section a path belongs to: the one of its entry. Other pages under an edition's `/site` are
 * the site's, other pages under an event are the event's, the rest the organization's.
 */
export function areaOfPath(path: string, p: NavParams): NavArea {
  const item = navItemOfPath(path, p);
  if (item) return item.area;
  if (/^\/o\/[^/]+\/e\/[^/]+\/ed\/[^/]+\/site(\/|$)/.test(path)) return "site";
  if (/^\/o\/[^/]+\/e\/[^/]+\/ed\/[^/]+\/app(\/|$)/.test(path)) return "app";
  return path.startsWith(`/o/${p.org}/e/`) ? "event" : "organization";
}
