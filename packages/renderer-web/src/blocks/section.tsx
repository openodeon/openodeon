/**
 * `section@1`: groups blocks on one band, stacked (`stack`) or side by side from 720 pixels
 * (`columns`), on the page's background (`none`), the surface colour or the accent colour.
 * `anchor` is the band's `id`, so a link can jump to it. The shell renders the children and
 * leaves the section out when none of them shows.
 */
import { sectionBlock } from "@openodeon/schema";
import { defineBlockRenderer } from "./contract.ts";
import { cx } from "./helpers.tsx";
import { sectionCss } from "./section.css.ts";

export default defineBlockRenderer({
  definition: sectionBlock,
  css: sectionCss,
  render: ({ props, variant, children }) => (
    <section
      class={cx(
        "band section",
        `section-${variant}`,
        props.background && props.background !== "none" && `section-${props.background}`,
      )}
      id={props.anchor}
    >
      <div class="wrap section-inner">{children}</div>
    </section>
  ),
});
