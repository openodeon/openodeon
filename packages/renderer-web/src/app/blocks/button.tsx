/**
 * `button@1` in the app (`ButtonBlockView`, `ContentBlocks.swift`): one button as wide as the
 * screen, filled (`primary`) or tinted (`secondary`). Nothing when its link does not resolve.
 */
import { buttonBlock } from "@openodeon/schema";
import { defineAppBlock } from "../contract.ts";
import { ActionLabel, resolveAppLink } from "../ui.tsx";

export default defineAppBlock({
  definition: buttonBlock,
  css: `.oa-button{padding-inline:var(--inset)}`,
  render: ({ ctx, props, variant }) => {
    const link = resolveAppLink(ctx, props.link);
    if (!link) return null;
    return (
      <div class="oa-button">
        <ActionLabel
          title={link.label}
          secondary={variant === "secondary"}
          opensPage={link.kind === "browser"}
          href={link.href}
        />
      </div>
    );
  },
});
