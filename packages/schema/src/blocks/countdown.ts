import { z } from "zod";
import { utcInstant } from "../common.ts";
import { field, named } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField, textField } from "./shared.ts";

export const COUNTDOWN_TARGETS = ["editionStart", "custom"] as const;
export type CountdownTarget = (typeof COUNTDOWN_TARGETS)[number];

/**
 * Counts down to the start of the edition window (the window block moments use) or to an instant of
 * the organizer's choice. `at` is set exactly when `to` is `custom`.
 */
export const countdownBlock = defineBlock({
  type: "countdown@1",
  label: msg("block.countdown.label", "Countdown"),
  surfaces: ["web", "app"],
  variants: ["blocks", "inline"],
  props: z
    .object({
      heading: headingField(),
      text: textField(msg("field.countdown.text.label", "Text")),
      to: field(named("CountdownTarget", z.enum(COUNTDOWN_TARGETS)), {
        kind: "enum",
        label: msg("field.countdown.to.label", "Counts down to"),
        options: [
          {
            value: "editionStart",
            label: msg("enum.CountdownTarget.editionStart", "Start of the edition"),
          },
          { value: "custom", label: msg("enum.CountdownTarget.custom", "A date of my choice") },
        ],
      }),
      at: field(utcInstant.optional(), {
        kind: "datetime",
        label: msg("field.countdown.at.label", "Date and time"),
      }),
    })
    .refine((p) => (p.to === "custom") === (p.at !== undefined), { path: ["at"] }),
  fallback: "hide",
  fixtures: [
    {
      name: "edition-start",
      block: {
        id: "fx-countdown-edition",
        type: "countdown@1",
        props: {
          heading: { en: "It starts in", fr: "Ça commence dans" },
          text: { en: "Doors open at noon.", fr: "Ouverture des portes à midi." },
          to: "editionStart",
        },
        moments: ["before"],
      },
    },
    {
      name: "custom-inline",
      block: {
        id: "fx-countdown-custom",
        type: "countdown@1",
        variant: "inline",
        props: {
          heading: { en: "Line-up announcement" },
          to: "custom",
          at: "2027-03-01T17:00:00Z",
        },
      },
    },
  ],
});
