/**
 * `linkList@1` in the app (`LinkListBlockView`, `ContentBlocks.swift`): links as rows of one card,
 * each with the icon of where it leads and, for a web address, the logo of its site before the
 * label (`list`), or as tinted buttons (`buttons`). A link that
 * does not resolve is left out, and the block with it when none does.
 */
import { linkListBlock } from "@openodeon/schema";
import { defineAppBlock } from "../contract.ts";
import { alpha } from "../css.ts";
import {
  ActionLabel,
  Card,
  Heading,
  Icon,
  resolveAppLink,
  sp,
  text,
  type AppLink,
} from "../ui.tsx";

const css = `
.oa-linklist{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-linklist-buttons{display:flex;flex-direction:column;gap:10px;padding-inline:var(--inset)}
.oa-linklist-card{margin-inline:var(--inset)}
.oa-linklist-row{position:relative;display:flex;align-items:center;justify-content:space-between;gap:20px;min-block-size:50px;padding-inline:16px}
.oa-linklist-row+.oa-linklist-row{margin-block-start:1px}
.oa-linklist-row+.oa-linklist-row::before{content:"";position:absolute;inset-block-start:-1px;inset-inline:16px 0;block-size:1px;background:${alpha("var(--border)", 80)}}
.oa-linklist-title{${text("body", "medium")};flex:1;color:var(--text);min-inline-size:0;unicode-bidi:plaintext;text-align:match-parent}
.oa-linklist-logo{inline-size:24px;block-size:24px;margin-inline-end:-8px;border-radius:5px;object-fit:contain}
.oa-linklist-row>.oa-icon{font-size:15px;color:var(--muted)}
.oa-linklist-row>.oa-linklist-chevron{font-size:22px;margin-inline:-7px;stroke-width:1.8}
`;

function Row({ link }: { link: AppLink }) {
  const body = (
    <>
      {link.logo ? (
        <img class="oa-linklist-logo" src={link.logo} alt="" referrerpolicy="no-referrer" />
      ) : null}
      <span class="oa-linklist-title">{link.label}</span>
      <Icon
        name={link.icon}
        {...(link.icon === "chevronForward" ? { class: "oa-linklist-chevron" } : {})}
      />
    </>
  );
  return link.href ? (
    <a class="oa-linklist-row" href={link.href}>
      {body}
    </a>
  ) : (
    <div class="oa-linklist-row" role="button">
      {body}
    </div>
  );
}

export default defineAppBlock({
  definition: linkListBlock,
  css,
  render: ({ ctx, props, variant }) => {
    const links = props.items.flatMap((item) => {
      const link = resolveAppLink(ctx, item.link);
      return link ? [link] : [];
    });
    if (links.length === 0) return null;
    return (
      <div class="oa-linklist">
        <Heading text={props.heading} />
        {variant === "buttons" ? (
          <div class="oa-linklist-buttons">
            {links.map((link) => (
              <ActionLabel
                title={link.label}
                secondary
                opensPage={link.kind === "browser"}
                href={link.href}
              />
            ))}
          </div>
        ) : (
          <Card class="oa-linklist-card">
            {links.map((link) => (
              <Row link={link} />
            ))}
          </Card>
        )}
      </div>
    );
  },
});
