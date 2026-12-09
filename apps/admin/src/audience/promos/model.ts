/**
 * What the banners screens share: the words of the slots, the fields of a promo and of its entry,
 * the creative's recommended size and safe zone, and the days the list counts views over. The
 * admin calls a promo a banner; nothing that reaches a browser's address or markup does.
 */
import { msg } from "@openodeon/i18n";
import {
  Promo,
  PROMO_SLOT_TARGETS,
  PROMO_SLOTS,
  PromoEntry,
  promoPlacementSchema,
  type PromoPlacement,
  type PromoSlot,
} from "@openodeon/schema";
import type { EditionResource } from "@openodeon/sdk";
import type { z } from "zod";
import { MANAGED_FIELDS } from "../../content/resources.ts";
import { describeEntity, describeZodField, type FieldDesc } from "../../forms/describe.ts";
import { useLabel } from "../../forms/widget.ts";

export { PROMO_SLOT_TARGETS, PROMO_SLOTS, type PromoPlacement, type PromoSlot };

/** The size the admin recommends for a creative, in pixels: one file serves every slot. */
export const RECOMMENDED = { width: 1200, height: 360 };
/**
 * The part of a 1200×360 creative that shows whatever crops a sponsor's logo or text could suffer
 * elsewhere: the middle 1000×280. Over an image of another size, the same share of it.
 */
export const SAFE_ZONE = { width: 1000, height: 280 };

/** The safe zone's insets, as shares of the image's width and height. */
export const SAFE_INSET = {
  x: (RECOMMENDED.width - SAFE_ZONE.width) / 2 / RECOMMENDED.width,
  y: (RECOMMENDED.height - SAFE_ZONE.height) / 2 / RECOMMENDED.height,
};

/** The fields of a promo the editor shows, in its order. */
export const PROMO_FIELDS: FieldDesc[] = (() => {
  const order = ["name", "partnerId", "imageId", "link"];
  return describeEntity(Promo.schema)
    .filter((f) => order.includes(f.name))
    .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
})();

/** The fields of an entry the editor shows: status and its time have their own actions. */
export const ENTRY_FIELDS: FieldDesc[] = describeEntity(PromoEntry.schema).filter(
  (f) => !MANAGED_FIELDS.includes(f.name) && ["placements", "startsAt", "endsAt"].includes(f.name),
);

export const PROMO_KEYS = PROMO_FIELDS.map((f) => f.name);
export const ENTRY_KEYS = ENTRY_FIELDS.map((f) => f.name);

const placementShape = (promoPlacementSchema as unknown as { shape: Record<string, z.ZodType> })
  .shape;
/** A placement's fields: where, its weight, the items it is limited to. */
export const SLOT_FIELD = describeZodField("slot", placementShape.slot!)!;
export const WEIGHT_FIELD = describeZodField("weight", placementShape.weight!)!;
export const TARGETS_FIELD = describeZodField("targetIds", placementShape.targetIds!)!;

/** The words of a slot, from the schema. */
export function useSlotLabel() {
  const label = useLabel();
  return (slot: string) => {
    const o = SLOT_FIELD.options?.find((x) => x.value === slot);
    return o ? label(o.label) : slot;
  };
}

/**
 * The slots as the admin shows them, in groups: those that show one banner in one place (a block,
 * the More screen), those that run through a list, and an item's page. A slot of the app alone
 * says so in its label. Saved placements keep the schema's order (`PROMO_SLOTS`).
 */
export const SLOT_GROUPS: readonly {
  id: string;
  label: ReturnType<typeof msg>;
  help: ReturnType<typeof msg>;
  slots: readonly PromoSlot[];
}[] = [
  {
    id: "single",
    label: msg("admin.promos.placements.group.single", "In one place"),
    help: msg(
      "admin.promos.placements.group.single_help",
      "One banner where a Banner block is placed, or at the top of the More screen.",
    ),
    slots: ["block", "more"],
  },
  {
    id: "lists",
    label: msg("admin.promos.placements.group.lists", "Through a list"),
    help: msg(
      "admin.promos.placements.group.lists_help",
      "One banner above the first row, then about one every 12 rows, six at most.",
    ),
    slots: ["lineup", "schedule", "places", "favorites", "search"],
  },
  {
    id: "items",
    label: msg("admin.promos.placements.group.items", "On an item's page"),
    help: msg(
      "admin.promos.placements.group.items_help",
      "One banner on the page of every item of its kind, or only on the items you choose.",
    ),
    slots: ["participant", "activity", "session", "place"],
  },
];

/** Every slot in the order the admin shows them. */
export const SLOT_ORDER: readonly PromoSlot[] = SLOT_GROUPS.flatMap((g) => g.slots);

/** The slots a value places, once each, in the order the admin shows them. */
export function placementsOf(value: unknown): PromoPlacement[] {
  const list = Array.isArray(value) ? (value as PromoPlacement[]) : [];
  return SLOT_ORDER.flatMap((slot) => list.filter((p) => p?.slot === slot).slice(0, 1));
}

/**
 * The days the list counts an edition's views and clicks over: the year up to the edition's last
 * day, or up to today while the edition is not over or has no dates (a venue's). A banner runs
 * before its edition as well as during it.
 */
export function promoRange(
  edition: Pick<EditionResource, "endsOn">,
  today: string,
): { from: string; to: string } {
  const to = edition.endsOn && edition.endsOn < today ? edition.endsOn : today;
  const from = new Date(`${to}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 364);
  return { from: from.toISOString().slice(0, 10), to };
}
