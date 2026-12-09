import { z } from "zod";
import { field } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { textField } from "./shared.ts";

/** A sandboxed iframe of an https address. No raw HTML and no script. */
export const embedBlock = defineBlock({
  type: "embed@1",
  label: msg("block.embed.label", "Embed"),
  surfaces: ["web"],
  variants: ["frame"],
  props: z.object({
    title: textField(
      msg("field.embed.title.label", "Title"),
      msg("field.embed.title.help", "Read by screen readers to say what the frame holds."),
    ),
    url: field(z.url({ protocol: /^https$/ }), {
      kind: "text",
      label: msg("field.embed.url.label", "Address"),
    }),
    height: field(z.int().min(1).optional(), {
      kind: "number",
      label: msg("field.embed.height.label", "Height in pixels"),
      min: 1,
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "shop",
      block: {
        id: "fx-embed-shop",
        type: "embed@1",
        props: {
          title: { en: "Ticket shop", fr: "Billetterie" },
          url: "https://shop.example/embed/demo-2027",
          height: 640,
        },
      },
    },
    {
      name: "bare",
      block: {
        id: "fx-embed-bare",
        type: "embed@1",
        variant: "frame",
        props: { url: "https://maps.example/embed?site=demo" },
      },
    },
  ],
});
