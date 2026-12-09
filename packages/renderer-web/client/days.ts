/**
 * A strip of days the server renders by (a timetable's days, `data-odeon-param`) that is wider than
 * its box scrolls sideways, and a page opens on its start. The runtime brings the picked day into
 * the middle of the strip, sideways only and once per strip, so that a phone opening the sixth day
 * of a fortnight shows that day rather than the first ones.
 */
import { all, once, type Root } from "./dom.ts";
import { SERVER_PARAM_ATTR } from "./hooks.ts";

export function enhance(root: Root): void {
  for (const strip of all(root, `[${SERVER_PARAM_ATTR}]`)) {
    const picked = strip.querySelector<HTMLElement>("[aria-current]");
    if (!picked || strip.scrollWidth <= strip.clientWidth || !once("day-scroll", strip)) continue;
    const delta =
      picked.getBoundingClientRect().left -
      strip.getBoundingClientRect().left -
      (strip.clientWidth - picked.getBoundingClientRect().width) / 2;
    if (Number.isFinite(delta)) strip.scrollLeft += delta;
  }
}
