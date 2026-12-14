import { z } from "zod";
import { uuid } from "../common.ts";
import { field, named } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField, mediaField, optionalLinkField, textField } from "./shared.ts";

export const HERO_SHADES = ["none", "light", "medium", "strong"] as const;
export type HeroShade = (typeof HERO_SHADES)[number];

/**
 * The opening of a page: a heading over an image, a poster, text alone, or over a video.
 * A `logoId` is drawn in place of the heading, which stays as its text alternative: the logo is
 * the heading's content, named by the heading's text (else the event's name), aligned where the
 * heading is, at its own ratio within a box (the apps: at most 280 points wide and 140 high; the
 * website: at most 28rem wide and between 7.5rem and 12rem high as the screen widens).
 * The `video` style plays `videoId`, a silent loop, over the image, which stays what shows first,
 * what shows without a script, and what a visitor who asked for less motion sees.
 * `shade` is the black behind the texts over the picture: `medium` when it is not set, the least
 * that keeps white text readable over a white picture. `none` leaves the picture as it is, and the
 * texts then carry a soft shadow.
 */
export const heroBlock = defineBlock({
  type: "hero@1",
  label: msg("block.hero.label", "Hero"),
  surfaces: ["web", "app"],
  variants: ["image", "poster", "minimal", "video"],
  props: z.object({
    eyebrow: textField(msg("field.hero.eyebrow.label", "Eyebrow")),
    heading: headingField(),
    logoId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.hero.logoId.label", "Logo"),
      image: { width: 960 },
      help: msg(
        "field.hero.logoId.help",
        "Shown in place of the heading, which screen readers still read. Best with a transparent background.",
      ),
    }),
    text: textField(msg("field.hero.text.label", "Text")),
    imageId: mediaField(msg("field.hero.imageId.label", "Image"), {
      width: 2560,
      height: 1440,
    }),
    videoId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.hero.videoId.label", "Video"),
      image: { width: 1920, height: 1080 },
      help: msg(
        "field.hero.videoId.help",
        "For the video style: a short MP4 or WebM file. It plays without sound, in a loop, over the image.",
      ),
    }),
    shade: field(named("HeroShade", z.enum(HERO_SHADES)).optional(), {
      kind: "enum",
      label: msg("field.hero.shade.label", "Photo shade"),
      help: msg(
        "field.hero.shade.help",
        "How much the photo is darkened behind the text. Medium keeps the text readable on any photo; pick less only for a photo that is dark where the text sits.",
      ),
      options: [
        { value: "none", label: msg("enum.HeroShade.none", "None") },
        { value: "light", label: msg("enum.HeroShade.light", "Light") },
        { value: "medium", label: msg("enum.HeroShade.medium", "Medium") },
        { value: "strong", label: msg("enum.HeroShade.strong", "Strong") },
      ],
    }),
    link: optionalLinkField(msg("field.hero.link.label", "Button")),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "image",
      block: {
        id: "fx-hero-image",
        type: "hero@1",
        props: {
          eyebrow: { en: "9 to 11 July 2027", fr: "Du 9 au 11 juillet 2027" },
          heading: { en: "Demo Festival", fr: "Festival démo" },
          text: {
            en: "Three days of music by the lake.",
            fr: "Trois jours de musique au bord du lac.",
          },
          imageId: "3ed1a000-0000-4000-8000-000000000001",
          shade: "medium",
          link: {
            kind: "url",
            url: "https://tickets.example/demo-2027",
            label: { en: "Get tickets", fr: "Billetterie" },
          },
        },
      },
    },
    {
      name: "logo",
      block: {
        id: "fx-hero-logo",
        type: "hero@1",
        props: {
          eyebrow: { en: "9 to 11 July 2027", fr: "Du 9 au 11 juillet 2027" },
          heading: { en: "Demo Festival", fr: "Festival démo" },
          logoId: "3ed1a000-0000-4000-8000-000000000003",
          imageId: "3ed1a000-0000-4000-8000-000000000001",
          shade: "medium",
        },
      },
    },
    {
      name: "poster",
      block: {
        id: "fx-hero-poster",
        type: "hero@1",
        variant: "poster",
        props: {
          heading: { en: "Line-up out now" },
          imageId: "3ed1a000-0000-4000-8000-000000000002",
          link: { kind: "page", pageId: "9a9e0000-0000-4000-8000-000000000001" },
        },
        moments: ["before"],
      },
    },
    {
      name: "video",
      block: {
        id: "fx-hero-video",
        type: "hero@1",
        variant: "video",
        props: {
          heading: { en: "See you by the lake", fr: "Rendez-vous au bord du lac" },
          imageId: "3ed1a000-0000-4000-8000-000000000001",
          videoId: "3ed1a000-0000-4000-8000-000000000006",
          shade: "strong",
        },
        moments: ["before"],
      },
    },
    {
      name: "minimal",
      block: {
        id: "fx-hero-minimal",
        type: "hero@1",
        variant: "minimal",
        props: { heading: { en: "Thank you", fr: "Merci" } },
        moments: ["after"],
      },
    },
  ],
});
