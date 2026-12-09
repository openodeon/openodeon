import { z } from "zod";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField, itemsField, linkField } from "./shared.ts";

/** A list of links, as lines or as buttons. A link that does not resolve is left out. */
export const linkListBlock = defineBlock({
  type: "linkList@1",
  label: msg("block.linkList.label", "Links"),
  surfaces: ["web", "app"],
  variants: ["list", "buttons"],
  props: z.object({
    heading: headingField(),
    items: itemsField("LinkListBlockItem", msg("field.linkList.items.label", "Links"), {
      link: linkField(msg("field.linkListItem.link.label", "Link")),
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "list",
      block: {
        id: "fx-linklist-list",
        type: "linkList@1",
        props: {
          heading: { en: "Practical", fr: "Pratique" },
          items: [
            { id: "a", link: { kind: "page", pageId: "9a9e0000-0000-4000-8000-000000000001" } },
            {
              id: "b",
              link: {
                kind: "entity",
                entity: "place",
                id: "91ace000-0000-4000-8000-000000000001",
                label: { en: "The main stage", fr: "La grande scène" },
              },
            },
            { id: "c", link: { kind: "phone", phone: "+33 1 23 45 67 89" } },
          ],
        },
      },
    },
    {
      name: "buttons",
      block: {
        id: "fx-linklist-buttons",
        type: "linkList@1",
        variant: "buttons",
        props: {
          items: [
            {
              id: "tickets",
              link: {
                kind: "url",
                url: "https://tickets.example/demo-2027",
                label: { en: "Tickets", fr: "Billets" },
              },
            },
          ],
        },
      },
    },
  ],
});
