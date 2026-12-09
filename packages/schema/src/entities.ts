/**
 * Core entities: `Event`, `Edition`, `Session`. The festival pack (participants, places, ...) is in
 * `festival.ts`, activities in `activities.ts`, custom collections in `collections.ts`.
 *
 * Times are UTC (`2027-07-09T21:00:00Z`). Each edition has one IANA time zone; days
 * (`YYYY-MM-DD`) of an edition and its sessions are calendar days in that zone. Server-only columns (organization, the owning event or edition,
 * timestamps) are not part of a public entity.
 */
import { z } from "zod";
import {
  ianaTimeZone,
  imageIdField,
  isoDate,
  currencyCode,
  linksField,
  localTime,
  positionField,
  publication,
  slug,
  tagIdsField,
  text,
  utcInstant,
  uuid,
} from "./common.ts";
import { defineEntity } from "./entity.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import { eventLocalesSchema, translatable, type Flattened } from "./locale.ts";

export const Event = defineEntity({
  name: "Event",
  schemaVersion: 1,
  shape: {
    id: uuid,
    // Better Auth organization id: opaque text.
    orgId: z.string().min(1),
    // The event's own name, the same every year (the brand). An edition's name is the year's.
    name: field(translatable(text), {
      kind: "text",
      label: msg("field.event.name.label", "Name"),
      searchable: true,
    }),
    slug: field(slug, {
      kind: "slug",
      label: msg("field.event.slug.label", "Slug"),
      searchable: true,
    }),
    // Whether the event runs a year-round programme (a venue) instead of dated editions. Set when
    // the event is made and never changed (`400 immutable_field`). A perpetual event has one
    // edition, without dates, made with the event; its moment is always `open` and it keeps a
    // season programme. Otherwise the event runs editions with dates.
    perpetual: field(z.boolean(), {
      kind: "boolean",
      label: msg("field.event.perpetual.label", "How it runs"),
      help: msg(
        "field.event.perpetual.help",
        "A venue runs a year-round programme with no fixed dates; otherwise the event runs editions with dates. It cannot be changed once the event is created.",
      ),
    }),
    locales: field(eventLocalesSchema, {
      kind: "object",
      label: msg("field.event.locales.label", "Languages"),
    }),
    // The edition the organizer made current. Absent: the dates pick it (`resolvedEditionId`).
    currentEditionId: field(uuid.optional(), {
      kind: "relation",
      ref: "edition",
      label: msg("field.event.currentEditionId.label", "Current edition"),
      help: msg(
        "field.event.currentEditionId.help",
        "The edition the apps and the website show. Automatic picks the next or running edition by its dates, else the one that ended last.",
      ),
    }),
    // Read-only: the current edition now, `currentEditionId` when set, else the one the dates
    // pick (`odeon_current_edition`). Absent before the event has an edition.
    resolvedEditionId: uuid.optional(),
    // What the event calls its activities, when not the interface's own words ("Activity",
    // "Activities"): "Film" and "Films" at a film festival. Both or neither.
    activityName: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.event.activityName.label", "One activity is called"),
      help: msg(
        "field.event.activityName.help",
        "What the website and the apps call one activity, e.g. Film. Leave empty for the standard word.",
      ),
    }),
    activityNamePlural: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.event.activityNamePlural.label", "Several are called"),
      help: msg(
        "field.event.activityNamePlural.help",
        "What the website and the apps call activities, e.g. Films.",
      ),
    }),
    // Read-only: whether the event has its website, its app and native ticket sales, as the
    // operator of the install set them for it, else the install's default. Only the operator changes them; a product off
    // refuses the writes and publishing of that product (`403 product_disabled`). Always present
    // when the API answers an event.
    products: z.object({ site: z.boolean(), app: z.boolean(), tickets: z.boolean() }).optional(),
  },
  refine: [
    {
      path: "activityNamePlural",
      check: (e) => (e.activityName === undefined) === (e.activityNamePlural === undefined),
    },
  ],
});
export type Event = z.infer<typeof Event.schema>;

/** Default of `Edition.dayStartsAt`: festival days start at local midnight. */
export const DAY_STARTS_AT_DEFAULT = "00:00";

export const Edition = defineEntity({
  name: "Edition",
  schemaVersion: 1,
  shape: {
    id: uuid,
    eventId: uuid,
    name: field(translatable(text), {
      kind: "text",
      label: msg("field.edition.name.label", "Name"),
      searchable: true,
    }),
    // Both or neither: a perpetual event's (a venue's) edition has neither, a dated event's has
    // both (the server checks it against the event's `perpetual`).
    startsOn: field(isoDate.optional(), {
      kind: "date",
      label: msg("field.edition.startsOn.label", "First day"),
    }),
    endsOn: field(isoDate.optional(), {
      kind: "date",
      label: msg("field.edition.endsOn.label", "Last day"),
    }),
    timeZone: field(ianaTimeZone, {
      kind: "timezone",
      label: msg("field.edition.timeZone.label", "Time zone"),
      help: msg(
        "field.edition.timeZone.help",
        "Days and local times of this edition follow this time zone.",
      ),
    }),
    // Absent means `DAY_STARTS_AT_DEFAULT`. Added in place (optional, so additive).
    dayStartsAt: field(localTime.optional(), {
      kind: "time",
      label: msg("field.edition.dayStartsAt.label", "Day starts at"),
      help: msg(
        "field.edition.dayStartsAt.help",
        "Sessions that start before this local time belong to the previous day, so a 02:00 set stays on the night it is part of.",
      ),
    }),
  },
  refine: [
    {
      path: "endsOn",
      check: (e) =>
        e.startsOn === undefined || e.endsOn === undefined
          ? e.startsOn === e.endsOn
          : e.endsOn >= e.startsOn,
    },
  ],
});
export type Edition = z.infer<typeof Edition.schema>;

/**
 * How a participant is billed in a session: `headliner` (who the session is named after) or
 * `support` (an opening act, a guest).
 */
export const SESSION_BILLINGS = ["headliner", "support"] as const;
export type SessionBilling = (typeof SESSION_BILLINGS)[number];

export const sessionBillingSchema = named("SessionBilling", z.enum(SESSION_BILLINGS));

/** A participant of a session, in the session's order. */
export const sessionParticipantSchema = named(
  "SessionParticipant",
  z.object({
    participantId: field(uuid, {
      kind: "relation",
      ref: "participant",
      label: msg("field.sessionParticipant.participantId.label", "Participant"),
    }),
    billing: field(sessionBillingSchema, {
      kind: "enum",
      label: msg("field.sessionParticipant.billing.label", "Billing"),
      options: [
        { value: "headliner", label: msg("enum.SessionBilling.headliner", "Headliner") },
        { value: "support", label: msg("enum.SessionBilling.support", "Support") },
      ],
    }),
  }),
);
export type SessionParticipant = z.infer<typeof sessionParticipantSchema>;

const sessionTitleLabel = msg("field.session.title.label", "Title");

/**
 * Where a session's tickets stand. `comingSoon` is shown with `onSaleAt` when the session has one;
 * `soldOut` replaces the ticket button. `inCheckout`: every ticket left is held by a buyer who has
 * not paid yet, so some may come back within minutes. `ended`: sales are over. The vocabulary of
 * native ticket sales (`tickets.ts`), which a session that sells natively has derived.
 */
export const SESSION_AVAILABILITIES = [
  "onSale",
  "comingSoon",
  "fewLeft",
  "inCheckout",
  "soldOut",
  "ended",
] as const;
export type SessionAvailability = (typeof SESSION_AVAILABILITIES)[number];

export const sessionAvailabilitySchema = named(
  "SessionAvailability",
  z.enum(SESSION_AVAILABILITIES),
);

/** The largest `Session.shortId`: four bytes in a ticket's signed secret. */
export const SESSION_SHORT_ID_MAX = 4_294_967_295;

/** The oldest minimum age a session or an activity can ask for: `18+`, `21+`. */
export const MINIMUM_AGE_MAX = 21;

/**
 * One occurrence: when and where something is on, and how to get in. One session per time slot: a
 * film screened three times is three sessions naming the same activity. Times are optional (`day`
 * alone, or nothing).
 *
 * What is on is `activityIds` (an ordered list of the event's activities: a short before a
 * feature, a block of shorts, a double bill), `participants` (each with a billing) and `label` (a
 * few words of its own: "After dark" beside a title, or "Doors open" alone). They combine, and at
 * least one is given. A session has no title, description, picture or page of its own:
 * `presentSession` derives its title and picture, and `sessionItem` its feed item.
 *
 * What a visitor needs to go: the doors time, a price range (`priceMin` 0 and no `priceMax` is
 * free), how tickets sell and from when, and a minimum age (the session's own, beside its
 * activities'). The ticket button leads to the first `tickets` link. `tagIds` are what applies to
 * this occurrence only (a language version, a relaxed performance).
 */
export const Session = defineEntity({
  name: "Session",
  schemaVersion: 1,
  shape: {
    id: uuid,
    activityIds: field(z.array(uuid).optional(), {
      kind: "relation",
      ref: "activity",
      label: msg("field.session.activityIds.label", "Activities"),
      help: msg("field.session.activityIds.help", "What is on, in the order it is on."),
      searchable: true,
    }),
    participants: field(z.array(sessionParticipantSchema).optional(), {
      kind: "list",
      itemKind: "object",
      label: msg("field.session.participants.label", "Participants"),
      searchable: true,
    }),
    label: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.session.label.label", "Label"),
      help: msg(
        "field.session.label.help",
        "A few words of its own, e.g. After dark, shown beside the session's title. With nothing else on, e.g. Doors open, it is the title.",
      ),
      searchable: true,
    }),
    startsAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.session.startsAt.label", "Starts"),
    }),
    endsAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.session.endsAt.label", "Ends"),
    }),
    day: field(isoDate.optional(), {
      kind: "date",
      label: msg("field.session.day.label", "Day"),
      help: msg(
        "field.session.day.help",
        "For a session whose day is known but not its time. Leave empty when it has a start time.",
      ),
    }),
    placeId: field(uuid.optional(), {
      kind: "relation",
      ref: "place",
      label: msg("field.session.placeId.label", "Place"),
    }),
    categoryId: field(uuid.optional(), {
      kind: "relation",
      ref: "category",
      label: msg("field.session.categoryId.label", "Category"),
    }),
    links: linksField(),
    tagIds: tagIdsField(),
    position: positionField(),
    ...publication(),
    // A cancelled session stays public: clients show it marked as cancelled. It is an
    // instant, not a status: a status would take the session out of the feed as a tombstone, and
    // the people who planned to go would see it vanish instead of learning it was called off.
    cancelledAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.session.cancelledAt.label", "Cancelled at"),
      help: msg(
        "field.session.cancelledAt.help",
        "Set when the session is cancelled. It stays in the programme, marked as cancelled, and favorites get no reminder for it.",
      ),
    }),
    // Like `cancelledAt`: a postponed session stays public, marked as postponed, until it is given
    // its new date (a new session, or this one moved and the mark cleared).
    postponedAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.session.postponedAt.label", "Postponed at"),
      help: msg(
        "field.session.postponedAt.help",
        "Set when the session is postponed. It stays in the programme, marked as postponed, and favorites get no reminder for it.",
      ),
    }),
    doorsAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.session.doorsAt.label", "Doors"),
      help: msg("field.session.doorsAt.help", "When the doors open: at the start or before it."),
    }),
    priceMin: field(z.number().min(0).optional(), {
      kind: "number",
      label: msg("field.session.priceMin.label", "Price"),
      help: msg(
        "field.session.priceMin.help",
        "The lowest price. 0 with no highest price means free.",
      ),
      min: 0,
    }),
    priceMax: field(z.number().min(0).optional(), {
      kind: "number",
      label: msg("field.session.priceMax.label", "Highest price"),
      help: msg("field.session.priceMax.help", "For a range of prices. Leave empty for one price."),
      min: 0,
    }),
    currency: field(currencyCode.optional(), {
      kind: "text",
      label: msg("field.session.currency.label", "Currency"),
      help: msg("field.session.currency.help", "Three-letter currency code, such as EUR."),
    }),
    availability: field(sessionAvailabilitySchema.optional(), {
      kind: "enum",
      label: msg("field.session.availability.label", "Availability"),
      options: [
        { value: "onSale", label: msg("enum.SessionAvailability.onSale", "On sale") },
        { value: "comingSoon", label: msg("enum.SessionAvailability.comingSoon", "Coming soon") },
        { value: "fewLeft", label: msg("enum.SessionAvailability.fewLeft", "Few tickets left") },
        {
          value: "inCheckout",
          label: msg("enum.SessionAvailability.inCheckout", "Remaining tickets in checkouts"),
        },
        { value: "soldOut", label: msg("enum.SessionAvailability.soldOut", "Sold out") },
        { value: "ended", label: msg("enum.SessionAvailability.ended", "Sales ended") },
      ],
    }),
    onSaleAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.session.onSaleAt.label", "On sale from"),
      help: msg("field.session.onSaleAt.help", "When ticket sales open. Shown while coming soon."),
    }),
    minimumAge: field(z.int().min(0).max(MINIMUM_AGE_MAX).optional(), {
      kind: "number",
      label: msg("field.session.minimumAge.label", "Minimum age"),
      help: msg("field.session.minimumAge.help", "Shown as 18+. Leave empty for all ages."),
      min: 0,
      max: MINIMUM_AGE_MAX,
    }),
    // The server's: the session's number, unique in its edition and never reused there, which a
    // ticket's signed secret names. Not in feed items.
    shortId: field(z.int().min(1).max(SESSION_SHORT_ID_MAX).optional(), {
      kind: "number",
      readOnly: true,
      label: msg("field.session.shortId.label", "Number"),
    }),
  },
  refine: [
    // Something is on: an activity, a participant or a label.
    {
      path: "activityIds",
      check: (s) =>
        (s.activityIds?.length ?? 0) > 0 ||
        (s.participants?.length ?? 0) > 0 ||
        s.label !== undefined,
    },
    {
      path: "activityIds",
      check: (s) => new Set(s.activityIds ?? []).size === (s.activityIds?.length ?? 0),
    },
    {
      path: "participants",
      check: (s) =>
        new Set((s.participants ?? []).map((p) => p.participantId)).size ===
        (s.participants?.length ?? 0),
    },
    { path: "endsAt", check: (s) => s.endsAt === undefined || s.startsAt !== undefined },
    {
      path: "endsAt",
      check: (s) =>
        s.endsAt === undefined ||
        s.startsAt === undefined ||
        Date.parse(s.endsAt) >= Date.parse(s.startsAt),
    },
    { path: "day", check: (s) => s.day === undefined || s.startsAt === undefined },
    {
      path: "doorsAt",
      check: (s) =>
        s.doorsAt === undefined ||
        (s.startsAt !== undefined && Date.parse(s.doorsAt) <= Date.parse(s.startsAt)),
    },
    {
      path: "priceMax",
      check: (s) =>
        s.priceMax === undefined || (s.priceMin !== undefined && s.priceMax >= s.priceMin),
    },
    // A currency goes with a price, and a price needs one unless it is free.
    {
      path: "currency",
      check: (s) =>
        s.currency === undefined
          ? s.priceMin === undefined || (s.priceMin === 0 && s.priceMax === undefined)
          : s.priceMin !== undefined,
    },
    {
      path: "postponedAt",
      check: (s) => s.postponedAt === undefined || s.cancelledAt === undefined,
    },
  ],
  // Derived when served (`sessionItem`): the title and picture, and the tags of what is on.
  // `sellsNatively` says whether the session sells its tickets here (the feed serves it on every
  // session item); one that does also has its price range, `onSaleAt`, `availability` and
  // `saleUntil` derived from its tickets (`tickets.ts`).
  itemShape: {
    title: field(text, { kind: "text", label: sessionTitleLabel }),
    imageId: imageIdField({ width: 800, height: 800 }),
    saleUntil: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.session.saleUntil.label", "On sale until"),
    }),
    sellsNatively: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.session.sellsNatively.label", "Sells tickets here"),
    }),
  },
  itemOmit: ["shortId"],
});
export type Session = z.infer<typeof Session.schema>;
export type SessionItem = Omit<Flattened<Session, "label" | "links">, "shortId"> & {
  title: string;
  imageId?: string;
  saleUntil?: string;
  sellsNatively?: boolean;
};

/**
 * The participants a session is named and pictured after: those billed `headliner`, in order;
 * when none is, every one of them.
 */
export function sessionHeadliners<P extends { billing: SessionBilling }>(
  participants: readonly P[],
): P[] {
  const headliners = participants.filter((p) => p.billing === "headliner");
  return headliners.length ? headliners : [...participants];
}

/** What `presentSession` reads: what a served session names, flattened to one locale. */
export interface SessionPresentationInput {
  /** The session's own label. */
  label?: string | undefined;
  /** Its activities public in its edition, in `activityIds` order. */
  activities: readonly { title: string; imageId?: string | undefined }[];
  /** Its participants public in its edition, in order, with their billing in the session. */
  participants: readonly { name: string; imageId?: string | undefined; billing: SessionBilling }[];
}

/**
 * A session's title and picture, derived since it has neither of its own:
 *
 * - `title`: its first activity's title; else its headliners' names (`sessionHeadliners`),
 *   joined as `locale` lists things (`Intl.ListFormat`, conjunction: "A, B and C" in English,
 *   "A, B et C" in French; a tag it does not know lists as English); else its `label`; else `""`,
 *   and a session with an empty title is not served. A label that is not the title is shown
 *   beside it.
 * - `imageId`: its first activity's `imageId`; else, when that is absent or the session has no
 *   activity, its first headliner's; else none.
 */
export function presentSession(
  input: SessionPresentationInput,
  locale: string,
): { title: string; imageId?: string } {
  const headliners = sessionHeadliners(input.participants);
  const first = input.activities[0];
  let title = first?.title || "";
  if (!title) {
    const names = headliners.map((p) => p.name).filter((n) => n !== "");
    title = names.length ? listFormat(locale).format(names) : "";
  }
  if (!title) title = input.label || "";
  const imageId = first?.imageId ?? headliners[0]?.imageId;
  return imageId === undefined ? { title } : { title, imageId };
}

/** What a session names: a list, or the same by id. */
type Named<T extends { id: string }> = readonly T[] | ReadonlyMap<string, T>;

function byId<T extends { id: string }>(named: Named<T>): ReadonlyMap<string, T> {
  return named instanceof Map ? named : new Map((named as readonly T[]).map((n) => [n.id, n]));
}

function listFormat(locale: string): Intl.ListFormat {
  try {
    return new Intl.ListFormat(locale, { type: "conjunction" });
  } catch {
    return new Intl.ListFormat("en", { type: "conjunction" });
  }
}

/**
 * A session's feed item, from the session flattened to one locale and the activities and
 * participants public in its edition (as their feeds serve them, any order; others are ignored):
 *
 * - `activityIds` and `participants` keep only those public, in the session's order, and are left
 *   out when none is.
 * - `title` and `imageId` are `presentSession`'s.
 * - `tagIds` are the session's own, then each listed activity's, then each listed participant's,
 *   without repeats, so a tag filter finds a session by what is on.
 *
 * `null` when the session names nothing public and has no label: it is not served.
 *
 * A caller with many sessions passes the activities and participants as maps by id, built once.
 */
export function sessionItem(
  session: Omit<SessionItem, "title" | "imageId">,
  activities: Named<{ id: string; title: string; imageId?: string; tagIds?: string[] }>,
  participants: Named<{ id: string; name: string; imageId?: string; tagIds?: string[] }>,
  locale: string,
): SessionItem | null {
  const activityById = byId(activities);
  const participantById = byId(participants);
  const acts = (session.activityIds ?? []).flatMap((id) => activityById.get(id) ?? []);
  const parts = (session.participants ?? []).flatMap((sp) => {
    const p = participantById.get(sp.participantId);
    return p ? [{ ...p, billing: sp.billing, entry: sp }] : [];
  });
  const { title, imageId } = presentSession(
    { label: session.label, activities: acts, participants: parts },
    locale,
  );
  if (!title) return null;
  const tagIds = [
    ...new Set([
      ...(session.tagIds ?? []),
      ...acts.flatMap((a) => a.tagIds ?? []),
      ...parts.flatMap((p) => p.tagIds ?? []),
    ]),
  ];
  const { activityIds: _a, participants: _p, tagIds: _t, ...rest } = session;
  return {
    ...rest,
    ...(acts.length ? { activityIds: acts.map((a) => a.id) } : {}),
    ...(parts.length ? { participants: parts.map((p) => p.entry) } : {}),
    ...(tagIds.length ? { tagIds } : {}),
    title,
    ...(imageId === undefined ? {} : { imageId }),
  };
}
