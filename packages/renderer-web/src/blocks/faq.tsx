/**
 * `faq@1`: the questions of the block's data query, each with its answer (markdown) and its own
 * links.
 *
 * - `accordion`: a `<details>` per question, closed until opened. It needs no script.
 * - `list`: every answer in view, as a description list.
 *
 * `groupByTagKind` puts them under a heading per tag of that kind, in the tags' order. A question
 * goes under the first of its tags, and those with none under "Other".
 *
 * A query that resolves to nothing renders nothing, the heading included.
 */
import { faqBlock, msg, type FaqItem, type Link } from "@openodeon/schema";
import { LinkLogo } from "../link-logo.tsx";
import { messages as shared } from "../messages.ts";
import type { RenderContext } from "../types.ts";
import { defineBlockRenderer } from "./contract.ts";
import { faqCss } from "./faq.css.ts";
import { BlockHeading, cx, Markdown, queryItems, tagGroups } from "./helpers.tsx";

const messages = {
  other: msg("site.block.faq.other", "Other"),
};

const LINK_LABELS = {
  website: shared.linkWebsite,
  tickets: shared.linkTickets,
  social: shared.linkSocial,
  video: shared.linkVideo,
  music: shared.linkMusic,
  other: shared.linkOther,
} as const;

function host(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The answer, then the question's links. A link without a label is named by its kind, `other` by its host. */
function Answer({ ctx, item }: { ctx: RenderContext; item: FaqItem }) {
  const links: Link[] = item.links ?? [];
  return (
    <>
      {/* Under a question, itself under the block's heading and maybe a group's. */}
      <Markdown ctx={ctx} text={item.answer} headingShift={3} />
      {links.length > 0 ? (
        <ul class="links">
          {links.map((link) => (
            <li>
              <a href={link.url} rel="noopener">
                <LinkLogo ctx={ctx} url={link.url} />
                {link.label ||
                  (link.kind === "other"
                    ? host(link.url)
                    : ctx.t(LINK_LABELS[link.kind] ?? shared.linkOther))}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

export default defineBlockRenderer({
  definition: faqBlock,
  css: faqCss,
  reads: ["tags"],
  render: ({ ctx, props, variant }) => {
    const items = queryItems(ctx, "faqs", props.query, { sort: "position" });
    if (items.length === 0) return null;
    return (
      <section class={cx("band faq", `faq-${variant}`)}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          {tagGroups(ctx, items, props.groupByTagKind, ctx.t(messages.other)).map((group) => (
            <div class="faq-group">
              {group.label ? <h3 class="faq-category">{group.label}</h3> : null}
              {variant === "list" ? (
                <dl class="faq-items">
                  {group.items.map((item) => (
                    <div class="faq-item">
                      <dt class="faq-question">{item.question}</dt>
                      <dd class="faq-answer">
                        <Answer ctx={ctx} item={item} />
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div class="faq-items">
                  {group.items.map((item) => (
                    <details class="faq-item">
                      <summary class="faq-question">{item.question}</summary>
                      <div class="faq-answer">
                        <Answer ctx={ctx} item={item} />
                      </div>
                    </details>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    );
  },
});
