/**
 * The uploaded icons of a map's features, added to the MapLibre map as they arrive. A feature can
 * name its icon before it is read: `styleimagemissing` then gave the map an empty placeholder
 * under the icon's name, which the icon replaces.
 */
import { mediaIconName } from "@openodeon/map-style/runtime";

/** What of a MapLibre map the icons need. */
export interface IconMap<I> {
  hasImage(name: string): boolean;
  removeImage(name: string): void;
  addImage(name: string, image: I, options: { pixelRatio: number }): void;
}

/**
 * Adds each icon, 64 × 64 at pixel ratio 2, read from its URL by `read`. One that cannot be read
 * is left out: its feature keeps its label.
 */
export async function addIcons<I>(
  map: IconMap<I>,
  icons: Record<string, string>,
  read: (url: string) => Promise<I | undefined>,
): Promise<void> {
  await Promise.all(
    Object.entries(icons).map(async ([id, url]) => {
      let image: I | undefined;
      try {
        image = await read(url);
      } catch {
        return;
      }
      if (image === undefined) return;
      const name = mediaIconName(id);
      if (map.hasImage(name)) map.removeImage(name);
      map.addImage(name, image, { pixelRatio: 2 });
    }),
  );
}
