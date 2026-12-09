/**
 * `sponsors@1`: the partners of the block's data query, as logos.
 *
 * - `tiers`: under a heading per tag of `tierKind`, in the tags' order, the first tier largest. A
 *   partner goes under the first of its tiers, and those with none under "Other partners".
 *   Without `tierKind`, or when no partner holds a tag of it, one group without a heading.
 * - `strip`: one row of small logos, without tiers.
 *
 * A partner shows its logo, else its name. The logo's text alternative is the media item's own, else
 * the partner's name. It links to the partner's website (its first `website` link, else its
 * first link). The item carries the partner's id as `data-odeon-partner`, which the site's own page
 * counters count impressions and clicks by.
 *
 * A query that resolves to nothing renders nothing, the heading included.
 */
import { msg, sponsorsBlock, type PartnerItem } from "@openodeon/schema";
import { Picture } from "../picture.tsx";
import type { RenderContext } from "../types.ts";
import { defineBlockRenderer } from "./contract.ts";
import { BlockHeading, cx, mediaImage, queryItems, tagGroups, type TagGroup } from "./helpers.tsx";
import { sponsorsCss } from "./sponsors.css.ts";

const messages = {
  other: msg("site.block.sponsors.other", "Other partners"),
};

function Logo({ ctx, item }: { ctx: RenderContext; item: PartnerItem }) {
  const options = { width: 320, widths: [160, 320, 480], sizes: "10rem" };
  const image = mediaImage(ctx, item.logoId, options);
  const to = (item.links?.find((link) => link.kind === "website") ?? item.links?.[0])?.url;
  const inner = image ? (
    <Picture image={image}>
      <img
        src={image.src}
        srcset={image.srcset}
        sizes={image.sizes}
        width={image.width}
        height={image.height}
        alt={image.alt || item.name}
        loading="lazy"
        decoding="async"
      />
    </Picture>
  ) : (
    <span class="sponsors-name">{item.name}</span>
  );
  return (
    <li class="sponsors-logo" data-odeon-partner={item.id}>
      {to ? (
        <a href={to} rel="noopener">
          {inner}
        </a>
      ) : (
        inner
      )}
    </li>
  );
}

export default defineBlockRenderer({
  definition: sponsorsBlock,
  css: sponsorsCss,
  reads: ["tags"],
  render: ({ ctx, props, variant }) => {
    const items = queryItems(ctx, "partners", props.query, { sort: "position" });
    if (items.length === 0) return null;
    const groups: TagGroup<PartnerItem>[] =
      variant === "strip"
        ? [{ key: "", label: "", items }]
        : tagGroups(ctx, items, props.tierKind, ctx.t(messages.other));
    return (
      <section class={cx("band sponsors", `sponsors-${variant}`)}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          {groups.map((group, i) => (
            <div class={cx("sponsors-tier", groups.length > 1 && i === 0 && "sponsors-tier-first")}>
              {group.label ? <h3 class="sponsors-tier-name">{group.label}</h3> : null}
              <ul class="sponsors-logos">
                {group.items.map((item) => (
                  <Logo ctx={ctx} item={item} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    );
  },
});
