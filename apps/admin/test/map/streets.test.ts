/**
 * When a canvas says why it shows no streets: the install has no source, and
 * the map has neither built streets nor a plan.
 */
import { describe, expect, it } from "vitest";
import { lacksStreets } from "../../src/map/data.ts";

describe("a canvas without streets", () => {
  it("says so when the install has no source", () => {
    expect(lacksStreets({ basemap: "streets" }, false)).toBe(true);
    expect(lacksStreets(null, false)).toBe(true);
  });

  it("says nothing when the install has a source", () => {
    expect(lacksStreets({ basemap: "streets" }, true)).toBe(false);
    expect(lacksStreets(null, true)).toBe(false);
  });

  it("says nothing when the map has streets built, a plan, or asks for none", () => {
    expect(lacksStreets({ basemap: "streets", tiles: { name: "t1" } }, false)).toBe(false);
    expect(lacksStreets({ basemap: "streets", overlays: [{ id: "o1" }] }, false)).toBe(false);
    expect(lacksStreets({ basemap: "none" }, false)).toBe(false);
  });
});
