/** An edition's maps. */
import { createRoute } from "@tanstack/react-router";
import { page } from "./route-pages.ts";
import { editionRoute } from "./root-routes.tsx";

// The map editor: the list and the editor, under `map/`. The canvas (MapLibre and
// terra-draw) is a chunk of its own that the editor loads when it shows a map.
const MapsScreen = page(() => import("../map/list.tsx"), "MapsScreen");
const MapEditorScreen = page(() => import("../map/editor.tsx"), "MapEditorScreen");

const mapsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/maps",
  component: MapsScreen,
});
const mapRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/maps/$map",
  // `?feature=` selects a shape; `?add=place:<id>` puts a place on the map (a place's form).
  validateSearch: (s: Record<string, unknown>) => ({
    feature: typeof s.feature === "string" ? s.feature : undefined,
    add: typeof s.add === "string" ? s.add : undefined,
  }),
  component: function MapEditor() {
    const { map } = mapRoute.useParams();
    return <MapEditorScreen key={map} mapId={map} />;
  },
});

export const mapRoutes = [mapsRoute, mapRoute] as const;
