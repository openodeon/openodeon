/**
 * The definitions of the entities `entity-list.ts` names. A name of the list without a definition
 * here, or a definition under a name the list does not hold, does not compile.
 */
import type { z } from "zod";
import { Activity, ActivityEntry, activityItemSchema, ActivityType } from "./activities.ts";
import { App } from "./app.ts";
import { Collection, CollectionItem } from "./collections.ts";
import { Edition, Event, Session } from "./entities.ts";
import type { EntityDefinition } from "./entity.ts";
import {
  ENTITY_LIST,
  type EntityName,
  type EntityServedAs,
  type ServedEntityName,
} from "./entity-list.ts";
import {
  Article,
  Category,
  Faq,
  LineupEntry,
  Media,
  Page,
  Participant,
  participantItemSchema,
  Partner,
  PartnerEntry,
  partnerItemSchema,
  Place,
  PlaceEntry,
  placeItemSchema,
  Season,
  Tag,
} from "./festival.ts";
import { Form } from "./forms.ts";
import { EventMap, MapFeature } from "./map.ts";
import { Promo, PromoEntry, promoItemSchema } from "./promos.ts";
import { Site } from "./site.ts";
import { TicketType } from "./tickets.ts";

/** What every entity definition has, whatever its shape. */
type AnyEntity = Pick<EntityDefinition<string, number, z.ZodRawShape>, "name" | "itemSchema"> & {
  schema: z.ZodObject;
};

const ENTITY_DEFS = {
  Event,
  Edition,
  Session,
  Participant,
  LineupEntry,
  ActivityType,
  Activity,
  ActivityEntry,
  Place,
  PlaceEntry,
  Category,
  Season,
  Tag,
  Partner,
  PartnerEntry,
  Promo,
  PromoEntry,
  Article,
  Faq,
  Page,
  Media,
  Form,
  EventMap,
  MapFeature,
  Site,
  App,
  CustomCollection: Collection,
  TicketType,
  CollectionItem,
} satisfies { [N in EntityName]: AnyEntity & { name: N } };

/**
 * The items of the entities served with their entry in the edition: the entity flattened, with
 * the entry's `position` (and `rank`, `tagIds`, a promo's placements and dates).
 */
export const ENTRY_ITEMS = {
  Participant: participantItemSchema,
  Activity: activityItemSchema,
  Place: placeItemSchema,
  Partner: partnerItemSchema,
  Promo: promoItemSchema,
} satisfies Record<EntityServedAs<"entry">, z.ZodObject>;

export const entityDef = (name: EntityName): AnyEntity => ENTITY_DEFS[name];

/** Every stored entity, in the list's order. */
export const entities: readonly AnyEntity[] = ENTITY_LIST.map((e) => ENTITY_DEFS[e.name]);

/** The schema of the item a served entity's feed serves. */
export function itemSchemaOf(name: ServedEntityName): z.ZodObject {
  return name in ENTRY_ITEMS
    ? ENTRY_ITEMS[name as EntityServedAs<"entry">]
    : ENTITY_DEFS[name].itemSchema;
}
