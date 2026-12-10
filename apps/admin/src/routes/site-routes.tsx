/** An edition's website. */
import { createRoute, redirect } from "@tanstack/react-router";
import { page } from "./route-pages.ts";
import { editionRoute } from "./root-routes.tsx";

// The site screens: one layout with the draft and the preview engine, a file per screen
// under `site/` (site/README.md).
const SiteLayout = page(() => import("../site/shell/layout.tsx"), "SiteLayout");
const PagesScreen = page(() => import("../site/editor/pages.tsx"), "PagesScreen");
const PageEditorScreen = page(() => import("../site/editor/page-editor.tsx"), "PageEditorScreen");
const NavigationScreen = page(() => import("../site/settings/navigation.tsx"), "NavigationScreen");
const ThemeScreen = page(() => import("../site/settings/theme.tsx"), "ThemeScreen");
const SiteSettingsScreen = page(
  () => import("../site/settings/settings.tsx"),
  "SiteSettingsScreen",
);
const RedirectsScreen = page(() => import("../site/settings/redirects.tsx"), "RedirectsScreen");
const DomainsScreen = page(() => import("../site/settings/domains.tsx"), "DomainsScreen");
const TrackingScreen = page(() => import("../site/settings/tracking.tsx"), "TrackingScreen");
const VersionsScreen = page(() => import("../site/publish/versions.tsx"), "VersionsScreen");

/** The site screens, under one layout. */
const siteRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/site",
  component: SiteLayout,
});
const siteIndexRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/",
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/o/$org/e/$event/ed/$edition/site/pages", params, replace: true });
  },
});
const sitePagesRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/pages",
  component: PagesScreen,
});
const sitePageRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/pages/$page",
  // `?block=` and `?locale=` select a block and the content locale for the page editor.
  validateSearch: (s: Record<string, unknown>) => ({
    block: typeof s.block === "string" ? s.block : undefined,
    locale: typeof s.locale === "string" ? s.locale : undefined,
  }),
  component: function SitePage() {
    const { page } = sitePageRoute.useParams();
    return <PageEditorScreen key={page} pageId={page} />;
  },
});
const siteNavigationRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/navigation",
  component: NavigationScreen,
});
const siteThemeRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/theme",
  component: ThemeScreen,
});
const siteVersionsRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/versions",
  component: VersionsScreen,
});
const siteSettingsRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/settings",
  component: SiteSettingsScreen,
});
const siteRedirectsRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/redirects",
  component: RedirectsScreen,
});
const siteDomainsRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/domains",
  component: DomainsScreen,
});
const siteTrackingRoute = createRoute({
  getParentRoute: () => siteRoute,
  path: "/tracking",
  component: TrackingScreen,
});

export const siteRoutes = siteRoute.addChildren([
  siteIndexRoute,
  sitePagesRoute,
  sitePageRoute,
  siteNavigationRoute,
  siteThemeRoute,
  siteVersionsRoute,
  siteSettingsRoute,
  siteRedirectsRoute,
  siteTrackingRoute,
  siteDomainsRoute,
]);
