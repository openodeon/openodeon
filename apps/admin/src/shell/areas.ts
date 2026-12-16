/**
 * The second pass's areas in the sidebar, through the navigation registry (`registerNav`): the
 * event's insights, import, banners and the translation tools with the content, the forms in a
 * section of their own, the edition's ticket catalog, codes, orders, reports and check-in in the
 * tickets section and the organization's payment accounts, the website's and the apps' own texts in
 * their sections, and the organization's audit log and agent connection state. Their routes are in
 * `routes/router.tsx`.
 */
import { msg } from "@openodeon/i18n";
import {
  BellRing,
  BookMarked,
  CreditCard,
  Ticket,
  Receipt,
  ScanLine,
  ChartColumn,
  FileUp,
  FormInput,
  GalleryThumbnails,
  Inbox,
  Gauge,
  History,
  Languages,
  Mail,
  Map as MapIcon,
  Menu,
  MessageSquareText,
  Palette,
  PlugZap,
  Rocket,
  Settings2,
  Hammer,
  Siren,
  Smartphone,
  Tags,
  TicketPercent,
  ShoppingBag,
  ChartNoAxesCombined,
} from "lucide-react";
import { editionPath, registerNav } from "./nav.ts";

// The event's insights: usage counters of its app and website, over the event's days.
registerNav({
  id: "insights",
  label: msg("admin.nav.insights", "Insights"),
  icon: ChartColumn,
  level: "event",
  area: "event",
  to: (p) => `/o/${p.org}/e/${p.event}/insights`,
  permission: "insights:read",
  order: 5,
});
// The edition's maps, with the places they draw.
registerNav({
  id: "maps",
  label: msg("admin.nav.maps", "Maps"),
  icon: MapIcon,
  level: "edition",
  area: "content",
  group: "program",
  to: (p) => `${editionPath(p)}/maps`,
  order: 14.5,
});
registerNav({
  id: "import",
  label: msg("admin.nav.import", "Import"),
  icon: FileUp,
  level: "edition",
  area: "content",
  group: "data",
  to: (p) => `${editionPath(p)}/import`,
  permission: "import:run",
  order: 110,
});
registerNav({
  id: "translations",
  label: msg("admin.nav.translations", "Translations"),
  icon: Languages,
  level: "edition",
  area: "content",
  group: "translation",
  to: (p) => `${editionPath(p)}/translations`,
  order: 150,
});
registerNav({
  id: "glossary",
  label: msg("admin.nav.glossary", "Glossary"),
  icon: BookMarked,
  level: "edition",
  area: "content",
  group: "translation",
  to: (p) => `${editionPath(p)}/glossary`,
  order: 160,
});
// The edition's banners, after partners (nav.ts) in the content, and the event's forms in their own
// section: neither belongs to a product, so both stay open whatever the event's website and app.
registerNav({
  id: "promos",
  label: msg("admin.nav.promos", "Banners"),
  icon: GalleryThumbnails,
  level: "edition",
  area: "content",
  group: "promotion",
  to: (p) => `${editionPath(p)}/promos`,
  order: 19.5,
});
// Above the forms: what they receive comes every day, and is read across them.
registerNav({
  id: "forms-inbox",
  label: msg("admin.nav.forms_inbox", "Inbox"),
  icon: Inbox,
  level: "edition",
  area: "forms",
  to: (p) => `${editionPath(p)}/forms/inbox`,
  permission: "forms:read",
  waiting: true,
  order: 18.5,
});
registerNav({
  id: "forms",
  label: msg("admin.nav.forms", "Forms"),
  icon: FormInput,
  level: "edition",
  area: "forms",
  to: (p) => `${editionPath(p)}/forms`,
  order: 18.6,
});
// The edition's ticket catalog, for those who write it (owners, admins, the sales role), while the
// event has the `tickets` product (`shell/layout.tsx` leaves the section out otherwise). The pools
// of the edition are a tab of the types, which they count.
registerNav({
  id: "tickets-types",
  label: msg("admin.nav.tickets_types", "Ticket types"),
  icon: Ticket,
  level: "edition",
  area: "tickets",
  to: (p) => `${editionPath(p)}/tickets/types`,
  also: (p) => [`${editionPath(p)}/tickets/pools`],
  permission: "tickets:write",
  order: 120,
});
registerNav({
  id: "tickets-price-lists",
  label: msg("admin.nav.tickets_price_lists", "Price lists"),
  icon: Receipt,
  level: "edition",
  area: "tickets",
  to: (p) => `${editionPath(p)}/tickets/price-lists`,
  permission: "tickets:write",
  order: 121,
});
// Codes, orders and reports, each for who holds its permission (owners, admins, the sales role).
registerNav({
  id: "tickets-codes",
  label: msg("admin.nav.tickets_codes", "Codes"),
  icon: TicketPercent,
  level: "edition",
  area: "tickets",
  to: (p) => `${editionPath(p)}/tickets/codes`,
  permission: "codes:write",
  order: 121.2,
});
registerNav({
  id: "tickets-orders",
  label: msg("admin.nav.tickets_orders", "Orders"),
  icon: ShoppingBag,
  level: "edition",
  area: "tickets",
  to: (p) => `${editionPath(p)}/tickets/orders`,
  permission: "orders:read",
  order: 121.4,
});
registerNav({
  id: "tickets-reports",
  label: msg("admin.nav.tickets_reports", "Reports"),
  icon: ChartNoAxesCombined,
  level: "edition",
  area: "tickets",
  to: (p) => `${editionPath(p)}/tickets/reports`,
  permission: "orders:read",
  order: 121.6,
});
// Check-in, for who checks tickets in (owners, admins, the sales role): its devices and duplicate
// report are tabs under the same address.
registerNav({
  id: "tickets-checkin",
  label: msg("admin.nav.tickets_checkin", "Check-in"),
  icon: ScanLine,
  level: "edition",
  area: "tickets",
  to: (p) => `${editionPath(p)}/tickets/checkin`,
  permission: "checkin:scan",
  order: 121.8,
});
registerNav({
  id: "tickets-settings",
  label: msg("admin.nav.tickets_settings", "Settings"),
  icon: Settings2,
  level: "edition",
  area: "tickets",
  to: (p) => `${editionPath(p)}/tickets/settings`,
  permission: "tickets:write",
  order: 122,
});
// The site screens. Pages is the `pages` resource's entry (nav.ts). Redirects and
// tracking are tabs of Settings, so they have no entry of their own.
registerNav({
  id: "site-navigation",
  label: msg("admin.nav.site_navigation", "Navigation"),
  icon: Menu,
  level: "edition",
  area: "site",
  to: (p) => `${editionPath(p)}/site/navigation`,
  order: 164,
});
registerNav({
  id: "site-theme",
  label: msg("admin.nav.site_theme", "Theme"),
  icon: Palette,
  level: "edition",
  area: "site",
  to: (p) => `${editionPath(p)}/site/theme`,
  order: 165,
});
registerNav({
  id: "site-versions",
  label: msg("admin.nav.site_versions", "Versions"),
  icon: Tags,
  level: "edition",
  area: "site",
  to: (p) => `${editionPath(p)}/site/versions`,
  hidden: true,
  order: 175,
});
registerNav({
  id: "site-settings",
  label: msg("admin.nav.site_settings", "Settings"),
  icon: Settings2,
  level: "edition",
  area: "site",
  to: (p) => `${editionPath(p)}/site/settings`,
  // The redirects, tracking and domains tabs of the site's settings.
  also: (p) => [
    `${editionPath(p)}/site/redirects`,
    `${editionPath(p)}/site/tracking`,
    `${editionPath(p)}/site/domains`,
  ],
  order: 176,
});
registerNav({
  id: "site-strings",
  label: msg("admin.nav.site_strings", "Site texts"),
  icon: MessageSquareText,
  level: "edition",
  area: "site",
  to: (p) => `${editionPath(p)}/strings/site`,
  order: 170,
});
registerNav({
  id: "app-strings",
  label: msg("admin.nav.app_strings", "App texts"),
  icon: MessageSquareText,
  level: "edition",
  area: "app",
  to: (p) => `${editionPath(p)}/strings/app`,
  order: 182,
});
// The app screens, the site's siblings: screens, navigation, design, the app texts above,
// the published versions (reached from the header, not an entry), and the operations for those
// who can publish the app.
registerNav({
  id: "app-screens",
  label: msg("admin.nav.app_screens", "Screens"),
  icon: Smartphone,
  level: "edition",
  area: "app",
  to: (p) => `${editionPath(p)}/app/screens`,
  order: 178,
});
registerNav({
  id: "app-navigation",
  label: msg("admin.nav.app_navigation", "Navigation"),
  icon: Menu,
  level: "edition",
  area: "app",
  to: (p) => `${editionPath(p)}/app/navigation`,
  order: 179,
});
registerNav({
  id: "app-theme",
  label: msg("admin.nav.app_theme", "Design"),
  icon: Palette,
  level: "edition",
  area: "app",
  to: (p) => `${editionPath(p)}/app/theme`,
  order: 180,
});
registerNav({
  id: "app-versions",
  label: msg("admin.nav.app_versions", "Published versions"),
  icon: Tags,
  level: "edition",
  area: "app",
  to: (p) => `${editionPath(p)}/app/versions`,
  hidden: true,
  order: 184,
});
registerNav({
  id: "app-operations",
  label: msg("admin.nav.app_operations", "Operations"),
  icon: Siren,
  level: "edition",
  area: "app",
  to: (p) => `${editionPath(p)}/app/operations`,
  permission: "app:publish",
  // Maintenance mode, the minimum builds and the kill switches still reach the phones of an app
  // already published once the event no longer has the app.
  emergency: true,
  order: 186,
});
// Notifications, builds and the app's settings, in the gaps the app screens left.
registerNav({
  id: "app-notifications",
  label: msg("admin.nav.app_notifications", "Notifications"),
  icon: BellRing,
  level: "edition",
  area: "app",
  to: (p) => `${editionPath(p)}/app/notifications`,
  order: 183,
});
registerNav({
  id: "app-builds",
  label: msg("admin.nav.app_builds", "Builds"),
  icon: Hammer,
  level: "edition",
  area: "app",
  to: (p) => `${editionPath(p)}/app/builds`,
  order: 185,
});
registerNav({
  id: "app-settings",
  label: msg("admin.nav.app_settings", "Settings"),
  icon: Settings2,
  level: "edition",
  area: "app",
  to: (p) => `${editionPath(p)}/app/settings`,
  order: 188,
});
registerNav({
  id: "app-rollouts",
  label: msg("admin.nav.app_rollouts", "App rollouts"),
  icon: Rocket,
  level: "organization",
  area: "organization",
  to: (p) => `/o/${p.org}/app-rollouts`,
  instanceAdmin: true,
  order: 45,
});
registerNav({
  id: "audit",
  label: msg("admin.nav.audit", "Audit log"),
  icon: History,
  level: "organization",
  area: "organization",
  to: (p) => `/o/${p.org}/audit`,
  permission: "audit:read",
  order: 20,
});
// The Stripe accounts the organization's events take payments into.
registerNav({
  id: "payment-accounts",
  label: msg("admin.nav.payment_accounts", "Payment accounts"),
  icon: CreditCard,
  level: "organization",
  area: "organization",
  to: (p) => `/o/${p.org}/payment-accounts`,
  permission: "tickets:write",
  order: 15,
});
registerNav({
  id: "usage",
  label: msg("admin.nav.usage", "Usage and limits"),
  icon: Gauge,
  level: "organization",
  area: "organization",
  to: (p) => `/o/${p.org}/usage`,
  order: 42,
});
registerNav({
  id: "mail",
  label: msg("admin.nav.mail", "Mail"),
  icon: Mail,
  level: "organization",
  area: "organization",
  to: (p) => `/o/${p.org}/mail`,
  order: 41,
});
registerNav({
  id: "mcp",
  label: msg("admin.nav.mcp", "AI agents and API"),
  icon: PlugZap,
  level: "organization",
  area: "organization",
  to: (p) => `/o/${p.org}/mcp`,
  order: 40,
});
