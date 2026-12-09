import { z } from "zod";
import { field, named } from "../fields.ts";
import { msg } from "../i18n.ts";
import { isTicketShop } from "../ticket-shop.ts";
import { defineBlock } from "./define.ts";
import { booleanField, headingField, itemsField, optionalLinkField, textField } from "./shared.ts";

export const TICKET_AVAILABILITIES = ["onSale", "comingSoon", "soldOut"] as const;
export type TicketAvailability = (typeof TICKET_AVAILABILITIES)[number];

/**
 * Ticket types as cards, one button, the ticket shop itself, or the event's own sale. A ticket type
 * without a link of its own leads to the block's. Prices are informative: sales happen at the
 * link, or in the `shop` variant's frame, the checkout of a provider `ticket-shop.ts` knows.
 *
 * `sale` is for an event that sells its tickets itself: it lists the edition's passes and day
 * tickets (the `ticket-types` feed, `edition` and `days` scopes) with a quantity each, as a plain
 * form that leads to the checkout page with the quantities in its address. It uses `heading` and
 * `text` only. The apps draw it as their default variant until they know it.
 */
export const ticketsBlock = defineBlock({
  type: "tickets@1",
  label: msg("block.tickets.label", "Tickets"),
  surfaces: ["web", "app"],
  variants: ["cards", "button", "shop", "sale"],
  props: z.object({
    heading: headingField(),
    text: textField(msg("field.tickets.text.label", "Text")),
    items: itemsField("TicketsBlockItem", msg("field.tickets.items.label", "Ticket types"), {
      name: textField(msg("field.ticketsItem.name.label", "Name")),
      description: textField(msg("field.ticketsItem.description.label", "Details")),
      price: field(z.number().min(0).optional(), {
        kind: "number",
        label: msg("field.ticketsItem.price.label", "Price"),
        help: msg("field.ticketsItem.price.help", "Leave empty to show no price."),
        min: 0,
      }),
      priceNote: textField(
        msg("field.ticketsItem.priceNote.label", "Price note"),
        msg("field.ticketsItem.priceNote.help", "Shown with the price: from, plus fees."),
      ),
      availability: field(named("TicketAvailability", z.enum(TICKET_AVAILABILITIES)).optional(), {
        kind: "enum",
        label: msg("field.ticketsItem.availability.label", "Availability"),
        options: [
          { value: "onSale", label: msg("enum.TicketAvailability.onSale", "On sale") },
          {
            value: "comingSoon",
            label: msg("enum.TicketAvailability.comingSoon", "Coming soon"),
          },
          { value: "soldOut", label: msg("enum.TicketAvailability.soldOut", "Sold out") },
        ],
      }),
      link: optionalLinkField(
        msg("field.ticketsItem.link.label", "Buy link"),
        msg("field.ticketsItem.link.help", "Leave empty for the block's ticket link."),
      ),
      highlight: booleanField(msg("field.ticketsItem.highlight.label", "Highlight")),
    }),
    currency: field(
      z
        .string()
        .regex(/^[A-Z]{3}$/)
        .optional(),
      {
        kind: "text",
        label: msg("field.tickets.currency.label", "Currency"),
        help: msg("field.tickets.currency.help", "Three-letter currency code, such as EUR."),
      },
    ),
    link: optionalLinkField(msg("field.tickets.link.label", "Ticket link")),
    shop: field(z.string().max(2048).refine(isTicketShop).optional(), {
      kind: "text",
      label: msg("field.tickets.shop.label", "Ticket shop"),
      help: msg(
        "field.tickets.shop.help",
        "For the shop style: paste the widget code or the address Weezevent or Notikumi gives you.",
      ),
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "cards",
      block: {
        id: "fx-tickets-cards",
        type: "tickets@1",
        props: {
          heading: { en: "Tickets", fr: "Billetterie" },
          text: { en: "Children under 12 come free.", fr: "Gratuit pour les moins de 12 ans." },
          items: [
            {
              id: "pass",
              name: { en: "3-day pass", fr: "Pass 3 jours" },
              description: {
                en: "All three days, camping included.",
                fr: "Les trois jours, camping compris.",
              },
              price: 129.5,
              priceNote: { en: "plus fees", fr: "hors frais" },
              availability: "onSale",
              link: {
                kind: "url",
                url: "https://tickets.example/demo-2027/pass",
                label: { en: "Buy", fr: "Acheter" },
              },
              highlight: true,
            },
            {
              id: "day",
              name: { en: "Day ticket", fr: "Billet jour" },
              price: 55.5,
              availability: "comingSoon",
            },
            { id: "vip", name: { en: "VIP" }, availability: "soldOut" },
          ],
          currency: "EUR",
        },
      },
    },
    {
      name: "button",
      block: {
        id: "fx-tickets-button",
        type: "tickets@1",
        variant: "button",
        props: {
          items: [],
          link: {
            kind: "url",
            url: "https://tickets.example/demo-2027",
            label: { en: "Get your tickets", fr: "Prenez vos billets" },
          },
        },
        moments: ["before", "during"],
      },
    },
    {
      name: "shop",
      block: {
        id: "fx-tickets-shop",
        type: "tickets@1",
        variant: "shop",
        props: {
          heading: { en: "Tickets", fr: "Billetterie" },
          items: [],
          shop: "https://widget.weezevent.com/ticket/E123456",
        },
      },
    },
    {
      name: "sale",
      block: {
        id: "fx-tickets-sale",
        type: "tickets@1",
        variant: "sale",
        props: {
          heading: { en: "Passes", fr: "Pass" },
          text: { en: "Choose your passes, then pay on the next page." },
          items: [],
        },
      },
    },
  ],
});
