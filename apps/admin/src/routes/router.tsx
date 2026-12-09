/**
 * The route tree, one route per area. Organization, event and edition are in the URL
 * (`/o/<org slug>/e/<event slug>/ed/<edition id>/...`), so a link always opens the same context. An
 * area's routes are in its module (`<area>-routes.tsx`), under the layouts of `root-routes.tsx`. A
 * second-pass area adds its route under `editionRoute` (or `orgRoute`) there and in the tree here,
 * and its entry with `registerNav` (shell/nav.ts), which names the section of the sidebar it shows in.
 */
import type { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { appRoutes, appSideRoutes } from "./app-routes.tsx";
import { audienceRoutes } from "./audience-routes.tsx";
import { collectionRoutes, contentRoutes, importRoute, importsRoute } from "./content-routes.tsx";
import { editionRoutes } from "./edition-routes.tsx";
import { eventRoutes } from "./event-routes.tsx";
import { mapRoutes } from "./map-routes.tsx";
import { orgRoutes } from "./org-routes.tsx";
import {
  editionRoute,
  eventRoute,
  indexRoute,
  orgRoute,
  orgShellRoute,
  orgsRoute,
  rootRoute,
  signInRoute,
} from "./root-routes.tsx";
import { RouteError, RoutePending } from "./route-states.tsx";
import { siteRoutes } from "./site-routes.tsx";
import { ticketsRoutes } from "./tickets-routes.tsx";
import { translationsRoutes } from "./translations-routes.tsx";
// The second pass's areas in the sidebar (registerNav).
import "../shell/areas.ts";

export { loadingShapeOf } from "./route-states.tsx";

const routeTree = rootRoute.addChildren([
  signInRoute,
  indexRoute,
  orgsRoute,
  orgRoute.addChildren([
    orgShellRoute.addChildren([...orgRoutes]),
    eventRoute.addChildren([
      ...eventRoutes,
      editionRoute.addChildren([
        ...editionRoutes,
        ...audienceRoutes,
        ...contentRoutes,
        importsRoute,
        ...ticketsRoutes,
        importRoute,
        ...translationsRoutes,
        ...mapRoutes,
        ...collectionRoutes,
        siteRoutes,
        appRoutes,
        ...appSideRoutes,
      ]),
    ]),
  ]),
]);

export function createAdminRouter(queryClient: QueryClient, basepath = "/admin") {
  return createRouter({
    routeTree,
    basepath,
    context: { queryClient },
    defaultPreload: "intent",
    defaultPendingComponent: RoutePending,
    // A load shows its skeleton only once it is slow enough to notice, and then long enough not to
    // flash (the router's own defaults are a full second and half of one).
    defaultPendingMs: 250,
    defaultPendingMinMs: 400,
    defaultErrorComponent: RouteError,
    scrollRestoration: true,
  });
}
