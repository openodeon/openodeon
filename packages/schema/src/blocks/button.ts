import { z } from "zod";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { linkField } from "./shared.ts";

/** One button. It renders nothing when its link does not resolve. */
export const buttonBlock = defineBlock({
  type: "button@1",
  label: msg("block.button.label", "Button"),
  surfaces: ["web", "app"],
  variants: ["primary", "secondary"],
  props: z.object({
    link: linkField(msg("field.button.link.label", "Link")),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "primary",
      block: {
        id: "fx-button-primary",
        type: "button@1",
        props: {
          link: {
            kind: "url",
            url: "https://tickets.example/demo-2027",
            label: { en: "Buy a pass", fr: "Acheter un pass" },
          },
        },
      },
    },
    {
      name: "secondary-page",
      block: {
        id: "fx-button-secondary",
        type: "button@1",
        variant: "secondary",
        props: { link: { kind: "page", pageId: "9a9e0000-0000-4000-8000-000000000001" } },
      },
    },
    {
      name: "email",
      block: {
        id: "fx-button-email",
        type: "button@1",
        props: {
          link: { kind: "email", email: "hello@festival.example", label: { en: "Write to us" } },
        },
      },
    },
  ],
});
