/** An edition's app. */
import { createRoute, redirect } from "@tanstack/react-router";
import { page } from "./route-pages.ts";
import { editionRoute } from "./root-routes.tsx";

// The app screens: one layout with the app draft and the preview engine, under `app/`.
const AppLayout = page(() => import("../app/shell/layout.tsx"), "AppLayout");
const ScreensScreen = page(() => import("../app/screens/screens.tsx"), "ScreensScreen");
const AppNavigationScreen = page(
  () => import("../app/navigation/navigation.tsx"),
  "AppNavigationScreen",
);
const AppThemeScreen = page(() => import("../app/theme/theme.tsx"), "AppThemeScreen");
const AppVersionsScreen = page(() => import("../app/publish/versions.tsx"), "AppVersionsScreen");
const AppMeasurementScreen = page(
  () => import("../app/settings/measurement.tsx"),
  "AppMeasurementScreen",
);
const AppOperationsScreen = page(
  () => import("../app/operations/operations.tsx"),
  "AppOperationsScreen",
);
// The app's notifications, builds and settings: pages of their own, outside the
// app document's layout, since they edit no part of its draft.
const NotificationsScreen = page(
  () => import("../app/notifications/list.tsx"),
  "NotificationsScreen",
);
const NotificationScreen = page(
  () => import("../app/notifications/editor.tsx"),
  "NotificationScreen",
);
const BuildsScreen = page(() => import("../app/builds/list.tsx"), "BuildsScreen");
const BuildLaneScreen = page(() => import("../app/builds/lanes.tsx"), "BuildLaneScreen");
const BuildScreen = page(() => import("../app/builds/build.tsx"), "BuildScreen");
const AppIdentityScreen = page(() => import("../app/settings/identity.tsx"), "AppIdentityScreen");
const StoreCredentialsScreen = page(
  () => import("../app/settings/store.tsx"),
  "StoreCredentialsScreen",
);
const PushCredentialsScreen = page(
  () => import("../app/settings/push.tsx"),
  "PushCredentialsScreen",
);

/** The app screens, under one layout. */
const appRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/app",
  component: AppLayout,
});
const appIndexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/o/$org/e/$event/ed/$edition/app/screens", params, replace: true });
  },
});
const appScreensRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/screens",
  // `?screen=`, `?block=` and `?locale=` select a screen, a block and the content locale.
  validateSearch: (s: Record<string, unknown>) => ({
    screen: typeof s.screen === "string" ? s.screen : undefined,
    block: typeof s.block === "string" ? s.block : undefined,
    locale: typeof s.locale === "string" ? s.locale : undefined,
  }),
  component: ScreensScreen,
});
const appNavigationRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/navigation",
  component: AppNavigationScreen,
});
const appThemeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/theme",
  component: AppThemeScreen,
});
const appVersionsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/versions",
  component: AppVersionsScreen,
});
// The app document's `measurement`: a tab of the app's settings, in the app's layout
// because it edits the document.
const appStatisticsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings/statistics",
  component: AppMeasurementScreen,
});
const appOperationsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/operations",
  component: AppOperationsScreen,
});

/** The app's notifications, builds and settings, beside the app document's layout. */
const appNotificationsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/app/notifications",
  component: NotificationsScreen,
});
const appNotificationRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/app/notifications/$id",
  component: function AppNotification() {
    const { id } = appNotificationRoute.useParams();
    return <NotificationScreen key={id} id={id} />;
  },
});
const appBuildsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/app/builds",
  component: BuildsScreen,
});
const appBuildRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/app/builds/$id",
  component: function AppBuild() {
    const { id } = appBuildRoute.useParams();
    return <BuildScreen key={id} id={id} />;
  },
});
const appBuildLaneRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/app/builds/setup/$platform",
  component: function AppBuildLane() {
    const { platform } = appBuildLaneRoute.useParams();
    const p = platform === "android" ? "android" : "ios";
    return <BuildLaneScreen key={p} platform={p} />;
  },
});
const appSettingsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/app/settings",
  component: AppIdentityScreen,
});
const appStoreSettingsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/app/settings/store",
  component: StoreCredentialsScreen,
});
const appPushSettingsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/app/settings/push",
  component: PushCredentialsScreen,
});

export const appRoutes = appRoute.addChildren([
  appIndexRoute,
  appScreensRoute,
  appNavigationRoute,
  appThemeRoute,
  appVersionsRoute,
  appOperationsRoute,
  appStatisticsRoute,
]);

export const appSideRoutes = [
  appNotificationsRoute,
  appNotificationRoute,
  appBuildsRoute,
  appBuildRoute,
  appBuildLaneRoute,
  appSettingsRoute,
  appStoreSettingsRoute,
  appPushSettingsRoute,
] as const;
