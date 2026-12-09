import { z } from "zod";
import { uuid } from "../common.ts";
import { field } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField, textField } from "./shared.ts";

/**
 * A form of the event, by id, on a page of the website or a screen of the app. A form that is not
 * public renders nothing. The block
 * holds no copy of the form: the server validates a post against the form as it is now, and a
 * definition frozen in a site version would disagree with it after the form's next edit.
 */
export const formBlock = defineBlock({
  type: "form@1",
  label: msg("block.form.label", "Form"),
  surfaces: ["web", "app"],
  variants: ["card", "inline"],
  props: z.object({
    heading: headingField(),
    intro: textField(msg("field.form.intro.label", "Introduction")),
    formId: field(uuid, { kind: "id", label: msg("field.form.formId.label", "Form") }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "card",
      block: {
        id: "fx-form-card",
        type: "form@1",
        props: {
          heading: { en: "Contact us", fr: "Nous écrire" },
          intro: { en: "We answer within two days.", fr: "Nous répondons sous deux jours." },
          formId: "f0a00000-0000-4000-8000-000000000001",
        },
      },
    },
    {
      name: "inline",
      block: {
        id: "fx-form-inline",
        type: "form@1",
        variant: "inline",
        props: { formId: "f0a00000-0000-4000-8000-000000000001" },
      },
    },
  ],
});
