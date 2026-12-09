/** An edition's overview and settings, and what it holds: its lineup, activities, places and partners. */
import { createRoute } from "@tanstack/react-router";
import { EditionFormPage, page } from "./route-pages.ts";
import { editionRoute } from "./root-routes.tsx";

const EditionOverviewPage = page(() => import("./edition.tsx"), "EditionOverviewPage");
const EntriesPage = page(() => import("./edition.tsx"), "EntriesPage");
const ActivitiesPage = page(() => import("../activities/list.tsx"), "ActivitiesPage");

const editionIndexRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/",
  component: EditionOverviewPage,
});
const editionSettingsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/settings",
  component: function EditionSettings() {
    const { edition } = editionSettingsRoute.useParams();
    return <EditionFormPage editionId={edition} />;
  },
});
// What the edition holds of the event's participants, places and partners.
const lineupRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/lineup",
  component: () => <EntriesPage resourceKey="lineup" />,
});
// The edition's activities: its entries, with their sessions.
const activitiesRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/activities",
  component: ActivitiesPage,
});
const placeEntriesRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/places",
  component: () => <EntriesPage resourceKey="place-entries" />,
});
const partnerEntriesRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/partners",
  component: () => <EntriesPage resourceKey="partner-entries" />,
});

export const editionRoutes = [
  editionIndexRoute,
  editionSettingsRoute,
  lineupRoute,
  activitiesRoute,
  placeEntriesRoute,
  partnerEntriesRoute,
] as const;
