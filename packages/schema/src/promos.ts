/**
 * Promos: a sponsor's image with a link, shown on the website and in the apps. The admin calls
 * them banners; no name that reaches a browser does, because filter lists hide what they name.
 *
 * - `Promo` belongs to the event, so a promo that comes back next year is the same one: its
 *   staff label, its partner, its image and its link, the image and the link per locale.
 * - `PromoEntry` puts it in one edition: where it runs (`placements`), between which dates, and
 *   whether it is public.
 *
 * The `promos` feed of an edition serves each promo whose entry there is public, flattened to one
 * locale, with its entry's placements and dates and what a client needs to draw it without
 * another request (`PromoItem`). Dates are applied by clients when they render, so an app that is
 * offline starts and stops a promo on time; the feed serves an entry outside its dates.
 *
 * The rules that pick a promo for a slot (candidates, the weighted draw, list spacing) live in the
 * Rust core.
 */
import { z } from "zod";
import { publication, utcInstant, uuid } from "./common.ts";
import { defineEntity } from "./entity.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import { linkTargetItemSchema, type LinkTargetKind } from "./link.ts";
import { translatable } from "./locale.ts";

/**
 * Where a promo runs:
 *
 * - `block`: where an editor puts a `promo@1` block;
 * - `lineup`, `schedule`, `places`: through the list of that block;
 * - `participant`, `place`: a participant's or a place's detail page or screen;
 * - `session`: a session's detail screen, in the apps (the website has no page for a session);
 * - `search`, `favorites`: through the results of the apps' search screen and through the
 *   person's saved items ("My schedule"), in the apps (the website has neither);
 * - `more`: the apps' More screen, the list behind the last tab, once;
 * - `activity`: an activity's detail page or screen.
 *
 * New slots go at the end: the core derives each slot's random stream from its position here, so
 * the order of the slots before it decides what they draw.
 */
export const PROMO_SLOTS = [
  "block",
  "lineup",
  "schedule",
  "places",
  "participant",
  "session",
  "place",
  "search",
  "favorites",
  "more",
  "activity",
] as const;
export type PromoSlot = (typeof PROMO_SLOTS)[number];
export const promoSlotSchema = named("PromoSlot", z.enum(PROMO_SLOTS));

/** The kind of item a slot's `targetIds` name, or null for a slot that takes none. */
export const PROMO_SLOT_TARGETS = {
  block: null,
  lineup: null,
  schedule: null,
  places: null,
  participant: "participant",
  session: "session",
  place: "place",
  search: null,
  favorites: null,
  more: null,
  activity: "activity",
} as const satisfies Record<PromoSlot, "participant" | "session" | "place" | "activity" | null>;

/** The kinds of link a promo takes: one promo serves the website and the app, so no `page` or `screen`. */
export const PROMO_LINK_KINDS = [
  "url",
  "entity",
  "form",
] as const satisfies readonly LinkTargetKind[];

/** The width to height ratio a promo's image may have. The admin recommends 1200×360. */
export const PROMO_RATIO_MIN = 2;
export const PROMO_RATIO_MAX = 5;

/** The items a placement's `targetIds` may name. */
export const PROMO_TARGETS_MAX = 100;

/** A placement's weight: a whole number, 1 when absent. */
export const PROMO_WEIGHT_MIN = 1;
export const PROMO_WEIGHT_MAX = 100;
export const PROMO_WEIGHT_DEFAULT = 1;

/**
 * Whether a lineup's, schedule's or places block's query lists a few items of a list rather than
 * the list: it keeps its first few (`limit`), or the sessions on now or next (`when`). Such a
 * block, a home's "Up next" or its preview of the lineup, holds no promo slot; the block that
 * shows the whole list holds its slot.
 */
export function isPreviewQuery(
  query: { limit?: number | null; filter?: { when?: string | null } | null } | null | undefined,
): boolean {
  if (!query) return false;
  if (typeof query.limit === "number") return true;
  const when = query.filter?.when;
  return when === "now" || when === "next";
}

/** Whether a width and a height make an image a promo may show. */
export function promoRatioFits(width: number | undefined, height: number | undefined): boolean {
  if (!width || !height) return false;
  const ratio = width / height;
  return ratio >= PROMO_RATIO_MIN && ratio <= PROMO_RATIO_MAX;
}

/**
 * A promo's link: a `LinkTarget` of one of `PROMO_LINK_KINDS`, without a label (the image is what
 * a person taps). Per locale, so the link is the flattened shape in both forms.
 */
const promoLinkSchema = named(
  "LinkTarget",
  linkTargetItemSchema
    .refine((l) => (PROMO_LINK_KINDS as readonly string[]).includes(l.kind), {
      path: ["kind"],
      message: "link_target_kind",
    })
    .refine((l) => l.label === undefined, { path: ["label"], message: "link_target_label" }),
);

/**
 * A sponsor's image with a link. `name` is for the staff. `imageId` and `link` are per locale: the
 * image needs one in the event's default locale, and a locale without its own shows the default
 * locale's. Every image has a width to height ratio from `PROMO_RATIO_MIN` to `PROMO_RATIO_MAX`.
 * A promo without a link is not tappable.
 */
export const Promo = defineEntity({
  name: "Promo",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: field(z.string().trim().min(1).max(120), {
      kind: "text",
      label: msg("field.promo.name.label", "Name"),
      help: msg("field.promo.name.help", "For your team. Visitors do not see it."),
      searchable: true,
    }),
    partnerId: field(uuid.optional(), {
      kind: "relation",
      ref: "partner",
      label: msg("field.promo.partnerId.label", "Partner"),
      help: msg("field.promo.partnerId.help", "Its numbers show in the partner's report."),
    }),
    imageId: field(translatable(uuid), {
      kind: "media",
      label: msg("field.promo.imageId.label", "Image"),
      help: msg(
        "field.promo.imageId.help",
        "1200 × 360 pixels. Keep text and logos inside the middle 1000 × 280. Any image from twice to five times as wide as it is high is taken.",
      ),
    }),
    link: field(translatable(promoLinkSchema).optional(), {
      kind: "link",
      linkKinds: PROMO_LINK_KINDS,
      label: msg("field.promo.link.label", "Opens"),
      help: msg(
        "field.promo.link.help",
        "A web address, an item or a form. Leave empty for an image that does not open anything.",
      ),
    }),
  },
});
export type Promo = z.infer<typeof Promo.schema>;

/**
 * Where an entry runs a promo: one slot, its weight against the other promos of the slot, and for
 * a detail slot the items it is limited to. `slot` identifies the placement in its entry.
 */
export const promoPlacementSchema = named(
  "PromoPlacement",
  z
    .object({
      slot: field(promoSlotSchema, {
        kind: "enum",
        label: msg("field.promoPlacement.slot.label", "Where"),
        options: [
          { value: "block", label: msg("enum.PromoSlot.block", "Where a block is placed") },
          { value: "lineup", label: msg("enum.PromoSlot.lineup", "In the lineup") },
          { value: "schedule", label: msg("enum.PromoSlot.schedule", "In the schedule") },
          { value: "places", label: msg("enum.PromoSlot.places", "In the list of places") },
          { value: "participant", label: msg("enum.PromoSlot.participant", "On a participant") },
          { value: "session", label: msg("enum.PromoSlot.session", "On a session, in the app") },
          { value: "place", label: msg("enum.PromoSlot.place", "On a place") },
          {
            value: "search",
            label: msg("enum.PromoSlot.search", "In search results, in the app"),
          },
          {
            value: "favorites",
            label: msg("enum.PromoSlot.favorites", "In My schedule, in the app"),
          },
          { value: "more", label: msg("enum.PromoSlot.more", "On the More screen, in the app") },
          { value: "activity", label: msg("enum.PromoSlot.activity", "On an activity") },
        ],
      }),
      weight: field(z.int().min(PROMO_WEIGHT_MIN).max(PROMO_WEIGHT_MAX).optional(), {
        kind: "number",
        label: msg("field.promoPlacement.weight.label", "Weight"),
        help: msg(
          "field.promoPlacement.weight.help",
          "From 1 to 100. A banner of weight 2 shows twice as often as one of weight 1 in the same place.",
        ),
        min: PROMO_WEIGHT_MIN,
        max: PROMO_WEIGHT_MAX,
      }),
      targetIds: field(
        z
          .array(uuid)
          .max(PROMO_TARGETS_MAX)
          .refine((ids) => new Set(ids).size === ids.length, { message: "duplicate_target" })
          .optional(),
        {
          kind: "list",
          itemKind: "id",
          label: msg("field.promoPlacement.targetIds.label", "Only on"),
          help: msg(
            "field.promoPlacement.targetIds.help",
            "Leave empty to show it on every participant, activity, session or place.",
          ),
        },
      ),
    })
    .refine((p) => !p.targetIds?.length || PROMO_SLOT_TARGETS[p.slot] !== null, {
      path: ["targetIds"],
      message: "promo_targets_not_allowed",
    }),
);
export type PromoPlacement = z.infer<typeof promoPlacementSchema>;

/**
 * A promo in an edition: its placements (at most one per slot), the dates it runs between, and
 * whether it is public. Publishing needs the alt text of the image in the event's default locale.
 */
export const PromoEntry = defineEntity({
  name: "PromoEntry",
  schemaVersion: 1,
  shape: {
    id: uuid,
    editionId: uuid,
    promoId: field(uuid, {
      kind: "relation",
      ref: "promo",
      label: msg("field.promoEntry.promoId.label", "Banner"),
      searchable: true,
    }),
    placements: field(
      z
        .array(promoPlacementSchema)
        .max(PROMO_SLOTS.length)
        .refine((ps) => new Set(ps.map((p) => p.slot)).size === ps.length, {
          message: "duplicate_slot",
        }),
      {
        kind: "list",
        itemKind: "object",
        label: msg("field.promoEntry.placements.label", "Placements"),
      },
    ),
    startsAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.promoEntry.startsAt.label", "Shows from"),
      help: msg(
        "field.promoEntry.startsAt.help",
        "Leave empty to show it as soon as it is published.",
      ),
    }),
    endsAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.promoEntry.endsAt.label", "Shows until"),
      help: msg("field.promoEntry.endsAt.help", "Leave empty to show it until it is unpublished."),
    }),
    ...publication(),
  },
  refine: [
    {
      path: "endsAt",
      check: (e) =>
        e.endsAt === undefined ||
        e.startsAt === undefined ||
        Date.parse(e.endsAt) > Date.parse(e.startsAt),
    },
  ],
});
export type PromoEntry = z.infer<typeof PromoEntry.schema>;

/**
 * A promo's image as the feed serves it: the media item's id and, when the server has a public
 * URL, its `url` (variants are `<url>/<variant>`, as for any media item), its size in pixels, for
 * the space a client reserves before the image loads, and its alt text in the item's locale.
 */
export const promoImageSchema = named(
  "PromoImage",
  z.object({
    id: uuid,
    url: z.url({ protocol: /^https?$/ }).optional(),
    width: z.int().min(1),
    height: z.int().min(1),
    alt: z.string().min(1).optional(),
  }),
);
export type PromoImage = z.infer<typeof promoImageSchema>;

/**
 * A promo in the `promos` feed of an edition, flattened to one locale: its `image` and its `link`
 * (each the locale's, else the default locale's), and its entry's `placements` (every `weight`
 * filled), `startsAt` and `endsAt`. Its id is the promo's. Served while the entry is public,
 * whatever its dates. The staff's `name` and the partner stay on the management API: a client
 * draws and counts a promo by its id.
 */
export const promoItemSchema = named(
  "PromoItem",
  z.object({
    id: uuid,
    image: promoImageSchema,
    link: promoLinkSchema.optional(),
    placements: z.array(promoPlacementSchema),
    startsAt: PromoEntry.schema.shape.startsAt,
    endsAt: PromoEntry.schema.shape.endsAt,
  }),
);
export type PromoItem = z.infer<typeof promoItemSchema>;
