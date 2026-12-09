/** The demo's festivals, by slug, in the order they are seeded. All content is made up. */
import type { Dataset } from "../types.ts";
import { city } from "./city.ts";
import { film } from "./film.ts";
import { seaside } from "./seaside.ts";

const all = [seaside, city, film];

export const DATASETS: Record<string, () => Dataset> = Object.fromEntries(
  all.map((dataset) => [dataset().event.slug, dataset]),
);
