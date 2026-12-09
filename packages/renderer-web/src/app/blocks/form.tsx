/**
 * `form@1` in the app: a form of the `forms` feed by id, as the card that opens it. A form that
 * is not in the feed (a draft, a deleted one) renders nothing, the heading included.
 *
 * - `card`: the heading, the intro and the button on one card.
 * - `inline`: the same column without the card.
 *
 * The button is titled by the form's `submitLabel`, else "Open the form". In the app it opens the
 * form's own web page in a sheet; here it is drawn only and leads nowhere.
 */
import { formBlock, msg } from "@openodeon/schema";
import { defineAppBlock } from "../contract.ts";
import { TEXT_STYLES, type TextStyle } from "../tokens.ts";
import { ActionLabel, Card, Heading, sp, text } from "../ui.tsx";

const messages = {
  open: msg("app.form.open", "Open the form"),
};

/**
 * What a text style's box is trimmed by, above and below, to be as tall as the app's: SwiftUI
 * gives a line of text the font's own height (1.1934 of its size) and keeps the style's leading
 * between lines only.
 */
function trim(style: TextStyle): number {
  const [size, line] = TEXT_STYLES[style];
  return Math.round(((size * 1.1934 - line) / 2) * 100) / 100;
}

const nonEmpty = (s: string | undefined) => (s?.trim() ? s : undefined);

const css = `
/* A text reads in its own direction, aligned as the screen is (as a SwiftUI Text). */
.oa-form .oa-form-intro{unicode-bidi:plaintext;text-align:match-parent}
.oa-form{padding-inline:var(--inset)}
.oa-form-card{padding:${sp(14)}}
.oa-form-column{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-form-column>.oa-heading{padding-inline:0;line-height:${TEXT_STYLES.title2[1]}px;margin-block:${trim("title2")}px}
.oa-form-intro{${text("body")};margin-block:${trim("body")}px;color:var(--muted)}
`;

export default defineAppBlock({
  definition: formBlock,
  css,
  reads: ["forms"],
  render: ({ ctx, props, variant }) => {
    const form = ctx.data.get("forms", props.formId);
    if (!form) return null;
    const column = (
      <div class="oa-form-column">
        <Heading text={props.heading} />
        {nonEmpty(props.intro) ? <p class="oa-form-intro">{props.intro}</p> : null}
        <ActionLabel title={nonEmpty(form.submitLabel) ?? ctx.t(messages.open)} />
      </div>
    );
    return (
      <div class="oa-form">
        {variant === "inline" ? column : <Card class="oa-form-card">{column}</Card>}
      </div>
    );
  },
});
