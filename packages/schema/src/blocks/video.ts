import { z } from "zod";
import { field } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField } from "./shared.ts";

/** A YouTube or Vimeo video, embedded. Any other https address renders as a link. */
export const videoBlock = defineBlock({
  type: "video@1",
  label: msg("block.video.label", "Video"),
  surfaces: ["web", "app"],
  variants: ["embed"],
  props: z.object({
    heading: headingField(),
    url: field(z.url({ protocol: /^https$/ }), {
      kind: "text",
      label: msg("field.video.url.label", "Video address"),
      help: msg("field.video.url.help", "A YouTube or Vimeo link."),
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "youtube",
      block: {
        id: "fx-video-youtube",
        type: "video@1",
        props: {
          heading: { en: "Aftermovie", fr: "Le film" },
          url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        },
      },
    },
    {
      name: "vimeo",
      block: {
        id: "fx-video-vimeo",
        type: "video@1",
        variant: "embed",
        props: { url: "https://vimeo.com/76979871" },
      },
    },
  ],
});
