/**
 * `embed@1`: another site in a sandboxed iframe, https only. No raw HTML and no script
 * of the organizer ever reaches the page. The sandbox lets the framed site run its own scripts,
 * post its forms and open links in a new tab; it cannot navigate this page. `title` names the
 * frame for screen readers, `height` is in CSS pixels (480 without one).
 *
 * A framed address of the site's own origin loses `allow-same-origin`: with scripts allowed it
 * could otherwise lift its own sandbox. With `frames: "placeholder"` (the editor's preview) a box
 * stands where the frame would be.
 */
import { embedBlock, msg } from "@openodeon/schema";
import { defineBlockRenderer } from "./contract.ts";
import { embedCss } from "./embed.css.ts";
import { FramePlaceholder } from "./helpers.tsx";

const messages = {
  title: msg("site.block.embed.title", "Embedded content"),
} as const;

const DEFAULT_HEIGHT = 480;
const SANDBOX = "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox";

export default defineBlockRenderer({
  definition: embedBlock,
  css: embedCss,
  render: ({ ctx, props }) => {
    let url: URL;
    try {
      url = new URL(props.url);
    } catch {
      return null;
    }
    if (url.protocol !== "https:") return null;
    const height =
      typeof props.height === "number" && props.height >= 1
        ? Math.round(props.height)
        : DEFAULT_HEIGHT;
    return (
      <section class="band embed">
        <div class="wrap">
          {ctx.frames === "placeholder" ? (
            <FramePlaceholder ctx={ctx} url={url.href} />
          ) : (
            <iframe
              class="embed-frame"
              src={url.href}
              title={props.title || ctx.t(messages.title)}
              style={`block-size:${height}px`}
              sandbox={url.origin === ctx.origin ? SANDBOX : `${SANDBOX} allow-same-origin`}
              loading="lazy"
              referrerpolicy="strict-origin-when-cross-origin"
            />
          )}
        </div>
      </section>
    );
  },
});
