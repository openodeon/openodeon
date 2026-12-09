/** What the router shows in place of a route: its skeleton while it loads, its error when it failed. */
import { useRouter, useRouterState, type ErrorComponentProps } from "@tanstack/react-router";
import { ErrorState, Loading, type LoadingShape } from "../shell/page.tsx";

/**
 * The skeleton a route's screen loads behind, from its path: the overviews are cards, a screen of
 * one item (its id ends the path) and the settings are a form, and the other screens are lists. The
 * screens built around a live preview, or a canvas, get the spinner.
 */
export function loadingShapeOf(fullPath: string | undefined): LoadingShape {
  // Signing in, the list of organizations: nothing worth a shape.
  if (!fullPath?.startsWith("/o/")) return "spinner";
  const path = fullPath.replace(/\/+$/, "");
  const segments = path.split("/").filter(Boolean);
  const last = segments.at(-1) ?? "";
  // The organization's events, an event's home, an edition's overview.
  if (/^\/o\/\$org(\/e\/\$event(\/ed\/\$edition)?)?$/.test(path)) return "cards";
  const under = path.replace(/^\/o\/\$org(\/e\/\$event(\/ed\/\$edition)?)?/, "");
  // The site's and the app's editors, the map editor, a link of the audit log.
  if (/^\/(site|app)(\/(pages\/\$page|screens|navigation|theme|operations))?$/.test(under)) {
    return "spinner";
  }
  if (/^\/(maps\/\$map|go\/)/.test(under)) return "spinner";
  if (last === "settings" || last === "new" || segments.at(-2) === "settings") return "form";
  // A list named by its address: an entity's list, the strings of a catalog.
  if (last === "$resource" || last === "$catalog") return "list";
  if (last.startsWith("$")) return "form";
  return "list";
}

/**
 * The router's placeholder while a route loads (its data, or its code): the skeleton of the screen
 * it leads to, deepest route first.
 */
export function RoutePending() {
  const router = useRouter();
  // The address being loaded, matched to its deepest route (the matches in the state may still be
  // the screen being left).
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [, , found] = router.getMatchedRoutes(pathname);
  const fullPath = found?.fullPath as string | undefined;
  return <Loading shape={loadingShapeOf(fullPath)} />;
}

/**
 * A route that failed: centered, in the shell when the route is under it. Try again resets the
 * error and loads the route again.
 */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <ErrorState
      error={error}
      retry={() => {
        reset();
        void router.invalidate();
      }}
    />
  );
}
