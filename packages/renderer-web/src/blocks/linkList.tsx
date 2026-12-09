/**
 * `linkList@1`: links as lines (`list`) or as buttons (`buttons`). A link shows its own label,
 * else its target's title. One that does not resolve is left out, and a list with no
 * link left renders nothing, the heading included. A line to a web address starts with the logo of
 * its site.
 */
import { linkListBlock } from "@openodeon/schema";
import { defineBlockRenderer } from "./contract.ts";
import { BlockHeading, cx, LinkAnchor, resolveLink } from "./helpers.tsx";
import { linkListCss } from "./linkList.css.ts";

export default defineBlockRenderer({
  definition: linkListBlock,
  css: linkListCss,
  render: ({ ctx, props, variant }) => {
    const items = (props.items ?? []).filter((item) => resolveLink(ctx, item.link) !== null);
    if (items.length === 0) return null;
    const buttons = variant === "buttons";
    return (
      <section class={cx("band linklist", `linklist-${variant}`)}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          <ul class="linklist-items">
            {items.map((item) => (
              <li>
                <LinkAnchor
                  ctx={ctx}
                  link={item.link}
                  class={buttons ? "cta cta-secondary" : undefined}
                  logo={!buttons}
                />
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  },
});
