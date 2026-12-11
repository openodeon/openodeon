/** What the router shows in place of a route: its skeleton while it loads, its error when it failed. */
import { useRouter, useRouterState, type ErrorComponentProps } from "@tanstack/react-router";
import { useContext } from "react";
import { ErrorState, HeaderSlotContext, Loading, type LoadingShape } from "../shell/page.tsx";

/**
 * The screens whose placeholder is not what their address says: named by the last part of it, with
 * the shape the screen itself loads behind, so the route's placeholder and the screen's are one.
 */
const SHAPE_OF_SCREEN: Record<string, LoadingShape> = {
  // Rows that are each a box: lists put in order by hand, versions, texts to translate.
  lineup: "rows",
  partners: "rows",
  versions: "rows",
  translations: "rows",
  $catalog: "rows",
  // Grids of cards.
  collections: "cards",
  insights: "cards",
  push: "cards",
  store: "cards",
  // A table with no bar of search and filters over it.
  members: "table",
  jobs: "table",
  usage: "table",
  "payment-accounts": "table",
  "price-lists": "table",
  pools: "table",
  reports: "table",
  report: "table",
  devices: "table",
  duplicates: "table",
  "build-agents": "table",
};

/**
 * The skeleton a route's screen loads behind, from its path: the overviews are cards, a screen of
 * one item (its id ends the path) and the settings are a form, and the other screens are lists,
 * but for the ones `SHAPE_OF_SCREEN` names. The screens built around a live preview, or a canvas,
 * get the spinner.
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
  const named = SHAPE_OF_SCREEN[last];
  if (named) return named;
  if (last === "settings" || last === "new" || segments.at(-2) === "settings") return "form";
  // A list named by its address: an entity's list.
  if (last === "$resource") return "list";
  if (last.startsWith("$")) return "form";
  return "list";
}

/**
 * The router's placeholder while a route loads (its data, or its code): the skeleton of the screen
 * it leads to, deepest route first, or a spinner while there is no shell around it yet.
 */
export function RoutePending() {
  const router = useRouter();
  // The address being loaded, matched to its deepest route (the matches in the state may still be
  // the screen being left).
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [, , found] = router.getMatchedRoutes(pathname);
  const fullPath = found?.fullPath as string | undefined;
  // Before the shell is there (the session, the organization), a skeleton would lie against the
  // window's edges: a spinner in the middle of the window.
  const inShell = useContext(HeaderSlotContext) !== undefined;
  if (!inShell) return <Loading className="grid min-h-dvh place-items-center" />;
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
