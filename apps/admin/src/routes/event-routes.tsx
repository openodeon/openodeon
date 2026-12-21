/** An event's pages: its home, its settings and its types of activity, its insights, a new edition. */
import { createRoute } from "@tanstack/react-router";
import { EditionFormPage, page } from "./route-pages.ts";
import { eventRoute } from "./root-routes.tsx";

const EventSettingsScreen = page(
  () => import("../event-settings/settings.tsx"),
  "EventSettingsScreen",
);
const ActivityTypeScreen = page(() => import("../activities/types.tsx"), "ActivityTypeScreen");
const EventHomePage = page(() => import("./events.tsx"), "EventHomePage");
// An event's insights and a partner's printable report, under `insights/`.
const InsightsScreen = page(() => import("../insights/insights.tsx"), "InsightsScreen");
const PartnerReportScreen = page(
  () => import("../insights/partner-report.tsx"),
  "PartnerReportScreen",
);

const eventIndexRoute = createRoute({
  getParentRoute: () => eventRoute,
  path: "/",
  component: EventHomePage,
});
const eventSettingsRoute = createRoute({
  getParentRoute: () => eventRoute,
  path: "/settings",
  component: EventSettingsScreen,
});
const activityTypeRoute = createRoute({
  getParentRoute: () => eventRoute,
  path: "/settings/activities/$type",
  component: function ActivityType() {
    const { type } = activityTypeRoute.useParams();
    return <ActivityTypeScreen key={type} id={type} />;
  },
});
const insightsRoute = createRoute({
  getParentRoute: () => eventRoute,
  path: "/insights",
  // `?tab=` and the days `?from=&to=` (`insights/model.ts`).
  validateSearch: (s: Record<string, unknown>) => ({
    tab: typeof s.tab === "string" ? s.tab : undefined,
    from: typeof s.from === "string" ? s.from : undefined,
    to: typeof s.to === "string" ? s.to : undefined,
  }),
  component: InsightsScreen,
});
const partnerReportRoute = createRoute({
  getParentRoute: () => eventRoute,
  path: "/insights/partners/$partner",
  validateSearch: (s: Record<string, unknown>) => ({
    from: typeof s.from === "string" ? s.from : undefined,
    to: typeof s.to === "string" ? s.to : undefined,
  }),
  component: function PartnerReport() {
    const { partner } = partnerReportRoute.useParams();
    return <PartnerReportScreen key={partner} partnerId={partner} />;
  },
});
const newEditionRoute = createRoute({
  getParentRoute: () => eventRoute,
  path: "/editions/new",
  component: () => <EditionFormPage />,
});

export const eventRoutes = [
  eventIndexRoute,
  eventSettingsRoute,
  activityTypeRoute,
  insightsRoute,
  partnerReportRoute,
  newEditionRoute,
] as const;
