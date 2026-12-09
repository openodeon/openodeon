/**
 * `button@1`: one link as a button, filled (`primary`) or outlined (`secondary`). It renders
 * nothing when its link does not resolve.
 */
import { buttonBlock } from "@openodeon/schema";
import { buttonCss } from "./button.css.ts";
import { defineBlockRenderer } from "./contract.ts";
import { LinkButton, resolveLink } from "./helpers.tsx";

export default defineBlockRenderer({
  definition: buttonBlock,
  css: buttonCss,
  render: ({ ctx, props, variant }) =>
    resolveLink(ctx, props.link) ? (
      <div class="band block-button">
        <div class="wrap">
          <LinkButton
            ctx={ctx}
            link={props.link}
            variant={variant === "secondary" ? "secondary" : "primary"}
          />
        </div>
      </div>
    ) : null,
});
