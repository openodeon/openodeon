// The website map's uploaded icons replace the empty placeholder a feature that named one before
// it arrived was given, so the icon is drawn instead of nothing.
import { mediaIconName } from "@openodeon/map-style/runtime";
import { describe, expect, it } from "vitest";
import { addIcons } from "../client/map/icons.ts";

function fakeMap() {
  const images = new Map<string, string>();
  return {
    images,
    hasImage: (name: string) => images.has(name),
    removeImage: (name: string) => void images.delete(name),
    addImage: (name: string, image: string) => void images.set(name, image),
  };
}

describe("map icons", () => {
  it("replaces the placeholder of an icon a feature named before it was read", async () => {
    const map = fakeMap();
    const id = "6f1c0000-0000-4000-8000-000000000001";
    // What `styleimagemissing` adds while the icon is on its way.
    map.images.set(mediaIconName(id), "placeholder");
    await addIcons(map, { [id]: "/icon.png" }, async (url) => `bitmap of ${url}`);
    expect(map.images.get(mediaIconName(id))).toBe("bitmap of /icon.png");
  });

  it("leaves out an icon that cannot be read, and adds the others", async () => {
    const map = fakeMap();
    const ok = "6f1c0000-0000-4000-8000-000000000002";
    const missing = "6f1c0000-0000-4000-8000-000000000003";
    const broken = "6f1c0000-0000-4000-8000-000000000004";
    await addIcons(
      map,
      { [ok]: "/a.png", [missing]: "/b.png", [broken]: "/c.png" },
      async (url) => {
        if (url === "/c.png") throw new Error("unreadable");
        return url === "/a.png" ? "a" : undefined;
      },
    );
    expect([...map.images]).toEqual([[mediaIconName(ok), "a"]]);
  });
});
