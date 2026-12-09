/**
 * The "Built with openodeon" attribution: one line of plain text that links to openodeon, in the
 * website's footer and under the checkout, order and ticket pages. An install takes it off for an
 * organization only under a commercial license (`whiteLabel` of the render inputs). Organizers
 * cannot reword it: `site.attribution` takes no string override.
 */
import { messages } from "./messages.ts";
import type { Translate } from "./context.ts";

/** Where the attribution leads. */
export const ATTRIBUTION_URL = "https://openodeon.com";

export function Attribution({ t }: { t: Translate }) {
  return (
    <p class="built-with" data-odeon-attribution="">
      <a href={ATTRIBUTION_URL} rel="noopener">
        {t(messages.attribution)}
      </a>
    </p>
  );
}
