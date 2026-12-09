/**
 * The map editor's library pane: places not on the map first, a mark on those that are, the
 * keyboard's way to put one on the map, and the shapes in draw order with their state.
 */
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Resource } from "../../src/content/resources.ts";
import { MapEditorContext, type MapEditor } from "../../src/map/editor-context.ts";
import { AddList, FeatureList } from "../../src/map/library.tsx";
import { siteMapColors } from "@openodeon/map-style";
import { renderInApp } from "../render.tsx";
import { fakeMap, feature } from "./fakes.ts";

const place = (id: string, name: string): Resource =>
  ({
    id,
    name: { en: name },
    kind: "stage",
    position: 0,
    updatedAt: "",
    createdAt: "",
  }) as Resource;

function editor(over: Partial<MapEditor>): MapEditor {
  return {
    access: "edit",
    canPublish: true,
    locale: "en",
    colors: siteMapColors(),
    setLocale: () => {},
    selection: null,
    select: () => {},
    tool: "select",
    drawFor: null,
    setTool: () => {},
    canvas: () => null,
    zoom: 16,
    overlay: null,
    setOverlay: () => {},
    announce: () => {},
    notify: () => {},
    places: [],
    items: {},
    collections: [],
    shown: [],
    setShown: () => {},
    library: [],
    targetLabel: () => null,
    place: () => {},
    ...over,
  };
}

describe("the map's library", () => {
  it("lists what is not on the map first and places a row at the centre from its button", async () => {
    const lake = "00000000-0000-4000-8000-000000000101";
    const forest = "00000000-0000-4000-8000-000000000102";
    const { store } = await fakeMap([feature("f1", { target: { entity: "place", id: lake } })]);
    const place_ = vi.fn();
    const library = [
      { target: { entity: "place", id: lake }, label: "Lake Stage" },
      { target: { entity: "place", id: forest }, label: "Forest Stage" },
    ];
    renderInApp(
      <MapEditorContext.Provider
        value={editor({
          library,
          places: [place(lake, "Lake Stage"), place(forest, "Forest Stage")],
          place: place_,
        })}
      >
        <AddList store={store} />
      </MapEditorContext.Provider>,
    );
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector(".truncate")?.textContent)).toEqual([
      "Forest Stage",
      "Lake Stage",
    ]);
    expect(within(rows[1]!).getByText("On the map")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Place “Forest Stage” at the map's centre" }),
    );
    expect(place_).toHaveBeenCalledWith({ entity: "place", id: forest });
  });

  it("lists the shapes in draw order with their state, and publishes the drafts", async () => {
    const { api, store } = await fakeMap([
      feature("b", {
        position: 1,
        name: { en: "Lake path" },
        geometry: {
          type: "LineString",
          coordinates: [
            [6, 45],
            [6.001, 45],
          ],
        },
      }),
      feature("a", { position: 0, name: { en: "Campsite" }, status: "published" }),
    ]);
    renderInApp(
      <MapEditorContext.Provider value={editor({})}>
        <FeatureList store={store} />
      </MapEditorContext.Provider>,
    );
    const rows = document.querySelectorAll("[data-feature-row]");
    expect([...rows].map((r) => r.getAttribute("data-feature-row"))).toEqual(["a", "b"]);
    expect(within(rows[0] as HTMLElement).getByText("Published")).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText("Draft")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Publish 1 draft" }));
    await store.flush();
    expect(api.features.get("b")!.value.status).toBe("published");
  });
});
