/**
 * The festival pack: participants and the lineup, places, categories, seasons, tags, partners,
 * articles, FAQs, pages and media.
 *
 * Scope. Everything here but media belongs to an event, and media to the organization. What an
 * edition holds of it follows from what the thing is:
 * - A participant, place or partner exists across editions, as an activity does (`activities.ts`).
 *   An entry (`LineupEntry`, `PlaceEntry`, `PartnerEntry`, `ActivityEntry`) puts it in one edition, with what is that year's: its order, its billing or
 *   its tier, and whether it is announced. The item has no publication state of its own: it is
 *   public in an edition exactly when its entry there is.
 * - An article or FAQ is in every edition, or in the one its `editionId` names.
 * - A tag, category or season is a label of the event, the same in every edition.
 * A session belongs to one edition (`src/entities.ts`).
 * The owning organization or event is a column of the row and not part of the document. Ids that
 * are a choice (`Article.editionId`) or a join (the entries) are fields.
 */
import { z } from "zod";
import { blockRegistry } from "./blocks/index.ts";
import {
  descriptionField,
  detailsField,
  hexColor,
  imageIdField,
  isoDate,
  linksField,
  nameField,
  optionalSlugField,
  positionField,
  publication,
  seoFields,
  slug,
  slugField,
  tagIdsField,
  text,
  titleField,
  uuid,
} from "./common.ts";
import { defineEntity } from "./entity.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import { translatable, type Flattened } from "./locale.ts";
import { THUMBHASH } from "./media.ts";

// Participants and the lineup

export const PARTICIPANT_KINDS = ["person", "group"] as const;
export type ParticipantKind = (typeof PARTICIPANT_KINDS)[number];
export const participantKindSchema = named("ParticipantKind", z.enum(PARTICIPANT_KINDS));

/**
 * An artist, speaker, athlete, band, team or company. Belongs to the event, so it is reused across
 * editions; `LineupEntry` places it in one edition. `memberOfId` points at the group a person (or
 * a group) is part of.
 */
export const Participant = defineEntity({
  name: "Participant",
  schemaVersion: 1,
  shape: {
    id: uuid,
    kind: field(participantKindSchema, {
      kind: "enum",
      label: msg("field.participant.kind.label", "Kind"),
      options: [
        { value: "person", label: msg("enum.ParticipantKind.person", "Person") },
        { value: "group", label: msg("enum.ParticipantKind.group", "Group") },
      ],
    }),
    name: nameField(),
    slug: optionalSlugField(),
    bio: field(translatable(z.string()).optional(), {
      kind: "markdown",
      label: msg("field.participant.bio.label", "Biography"),
    }),
    sortName: field(z.string().min(1).optional(), {
      kind: "text",
      label: msg("field.participant.sortName.label", "Sort as"),
      help: msg(
        "field.participant.sortName.help",
        "How the name sorts in lists, e.g. the family name first. Leave empty to sort by name.",
      ),
      searchable: true,
    }),
    memberOfId: field(uuid.optional(), {
      kind: "relation",
      ref: "participant",
      label: msg("field.participant.memberOfId.label", "Member of"),
    }),
    // A square on its page and in a list, a taller or wider crop on a lineup card.
    imageId: imageIdField({ width: 1600, height: 1600 }),
    links: linksField(),
    details: detailsField(),
    tagIds: tagIdsField(),
  },
  refine: [{ path: "memberOfId", check: (p) => p.memberOfId !== p.id }],
});
export type Participant = z.infer<typeof Participant.schema>;

/** A participant on an edition's lineup, which exists before any schedule does. */
export const LineupEntry = defineEntity({
  name: "LineupEntry",
  schemaVersion: 1,
  shape: {
    id: uuid,
    editionId: uuid,
    participantId: field(uuid, {
      kind: "relation",
      ref: "participant",
      label: msg("field.lineupEntry.participantId.label", "Participant"),
      searchable: true,
    }),
    position: positionField(),
    rank: field(z.int().min(1).optional(), {
      kind: "number",
      label: msg("field.lineupEntry.rank.label", "Billing rank"),
      help: msg(
        "field.lineupEntry.rank.help",
        "1 for the headliners, 2 for the next line, and so on.",
      ),
      min: 1,
    }),
    tagIds: tagIdsField(),
    ...publication(),
  },
});
export type LineupEntry = z.infer<typeof LineupEntry.schema>;

/**
 * A participant in the `participants` feed of an edition: the participant flattened to one locale,
 * with its lineup entry's `position` and `rank`, and `tagIds` the union of both (participant's
 * first, then the entry's, without repeats). Served while the entry is public.
 */
export const participantItemSchema = named(
  "ParticipantItem",
  Participant.itemSchema.extend({
    position: LineupEntry.schema.shape.position,
    rank: LineupEntry.schema.shape.rank,
  }),
);
export type ParticipantItem = Flattened<
  Participant,
  "name" | "slug" | "bio" | "links" | "details"
> &
  Pick<LineupEntry, "position" | "rank">;

/** Builds a feed item from a participant already flattened to one locale and its lineup entry. */
export function participantItem(
  participant: Omit<ParticipantItem, "position" | "rank">,
  entry: Pick<LineupEntry, "position" | "rank" | "tagIds">,
): ParticipantItem {
  const tagIds = [...new Set([...(participant.tagIds ?? []), ...(entry.tagIds ?? [])])];
  const { tagIds: _t, ...rest } = participant;
  return {
    ...rest,
    ...(tagIds.length ? { tagIds } : {}),
    position: entry.position,
    ...(entry.rank !== undefined ? { rank: entry.rank } : {}),
  };
}

// Places and categories

export const PLACE_KINDS = ["venue", "stage", "room", "pitch", "poi"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];
export const placeKindSchema = named("PlaceKind", z.enum(PLACE_KINDS));

/**
 * A venue, stage, room, pitch or point of interest. Belongs to the event, so the main stage is the
 * same place every year; `PlaceEntry` puts it in one edition. `parentId` nests a stage in a venue.
 */
/** The largest capacity of a place, and of a ticket allocation. */
export const PLACE_CAPACITY_MAX = 10_000_000;

export const Place = defineEntity({
  name: "Place",
  schemaVersion: 1,
  shape: {
    id: uuid,
    kind: field(placeKindSchema, {
      kind: "enum",
      label: msg("field.place.kind.label", "Kind"),
      options: [
        { value: "venue", label: msg("enum.PlaceKind.venue", "Venue") },
        { value: "stage", label: msg("enum.PlaceKind.stage", "Stage") },
        { value: "room", label: msg("enum.PlaceKind.room", "Room") },
        { value: "pitch", label: msg("enum.PlaceKind.pitch", "Pitch") },
        { value: "poi", label: msg("enum.PlaceKind.poi", "Point of interest") },
      ],
    }),
    parentId: field(uuid.optional(), {
      kind: "relation",
      ref: "place",
      label: msg("field.place.parentId.label", "Inside"),
    }),
    name: nameField(),
    slug: optionalSlugField(),
    description: descriptionField(),
    imageId: imageIdField({ width: 1600, height: 1200 }),
    latitude: field(z.number().min(-90).max(90).optional(), {
      kind: "number",
      label: msg("field.place.latitude.label", "Latitude"),
      min: -90,
      max: 90,
    }),
    longitude: field(z.number().min(-180).max(180).optional(), {
      kind: "number",
      label: msg("field.place.longitude.label", "Longitude"),
      min: -180,
      max: 180,
    }),
    floorPlanId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.place.floorPlanId.label", "Floor plan"),
      image: { width: 2048 },
    }),
    links: linksField(),
    tagIds: tagIdsField(),
    // How many people the place holds: the size a session there sells by default.
    capacity: field(z.int().min(0).max(PLACE_CAPACITY_MAX).optional(), {
      kind: "number",
      label: msg("field.place.capacity.label", "Capacity"),
      help: msg(
        "field.place.capacity.help",
        "How many people it holds. Sessions here sell this many tickets unless they say otherwise.",
      ),
      min: 0,
      max: PLACE_CAPACITY_MAX,
    }),
  },
  refine: [
    { path: "parentId", check: (p) => p.parentId !== p.id },
    // Coordinates come as a pair or not at all.
    { path: "longitude", check: (p) => (p.latitude === undefined) === (p.longitude === undefined) },
  ],
});
export type Place = z.infer<typeof Place.schema>;

/** A place in an edition: where it comes in that edition's list, and whether it is shown yet. */
export const PlaceEntry = defineEntity({
  name: "PlaceEntry",
  schemaVersion: 1,
  shape: {
    id: uuid,
    editionId: uuid,
    placeId: field(uuid, {
      kind: "relation",
      ref: "place",
      label: msg("field.placeEntry.placeId.label", "Place"),
      searchable: true,
    }),
    position: positionField(),
    ...publication(),
  },
});
export type PlaceEntry = z.infer<typeof PlaceEntry.schema>;

/**
 * A place in the `places` feed of an edition: the place flattened to one locale, with its entry's
 * `position`. Served while the entry is public.
 */
export const placeItemSchema = named(
  "PlaceItem",
  Place.itemSchema.extend({ position: PlaceEntry.schema.shape.position }),
);
export type PlaceItem = Flattened<Place, "name" | "slug" | "description" | "links"> &
  Pick<PlaceEntry, "position">;

/** Builds a feed item from a place already flattened to one locale and its entry. */
export function placeItem(
  place: Omit<PlaceItem, "position">,
  entry: Pick<PlaceEntry, "position">,
): PlaceItem {
  return { ...place, position: entry.position };
}

/**
 * A thread through the programme. A session has at most one category. Belongs to the event: the
 * same categories, with the same colors, serve every edition.
 */
export const Category = defineEntity({
  name: "Category",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: nameField(),
    color: field(hexColor.optional(), {
      kind: "color",
      label: msg("field.category.color.label", "Color"),
    }),
    position: positionField(),
  },
});
export type Category = z.infer<typeof Category.schema>;
export type CategoryItem = Flattened<Category, "name">;

/**
 * A named run of days of a venue's programme ("2026/27", 1 September to 30 June). A session is in
 * a season when its festival day is from `startsOn` to `endsOn`; nothing is stored on the session.
 * Belongs to the event, which must be a venue, and two live seasons of an event never overlap.
 */
export const Season = defineEntity({
  name: "Season",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: nameField(),
    startsOn: field(isoDate, {
      kind: "date",
      label: msg("field.season.startsOn.label", "First day"),
    }),
    endsOn: field(isoDate, {
      kind: "date",
      label: msg("field.season.endsOn.label", "Last day"),
    }),
  },
  refine: [{ path: "endsOn", check: (s) => s.endsOn >= s.startsOn }],
});
export type Season = z.infer<typeof Season.schema>;
export type SeasonItem = Flattened<Season, "name">;

/** A label the organizer groups things by. `kind` is a slug they choose: `genre`, `faq-category`. */
export const Tag = defineEntity({
  name: "Tag",
  schemaVersion: 1,
  shape: {
    id: uuid,
    kind: field(slug, {
      kind: "slug",
      label: msg("field.tag.kind.label", "Group"),
      help: msg(
        "field.tag.kind.help",
        "Tags of the same group are shown together, e.g. genre or FAQ category.",
      ),
    }),
    name: nameField(),
    iconId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.tag.iconId.label", "Icon"),
      image: { width: 256, height: 256 },
    }),
    position: positionField(),
  },
});
export type Tag = z.infer<typeof Tag.schema>;
export type TagItem = Flattened<Tag, "name">;

// Partners, articles, FAQs and pages

/**
 * A sponsor, a funder, a media partner. Belongs to the event, so a partner that comes back is the
 * same one; `PartnerEntry` puts it in one edition.
 */
export const Partner = defineEntity({
  name: "Partner",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: nameField(),
    logoId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.partner.logoId.label", "Logo"),
      image: { width: 800 },
    }),
    links: linksField(),
    tagIds: tagIdsField(),
  },
});
export type Partner = z.infer<typeof Partner.schema>;

/**
 * A partner in an edition: where it comes in that edition's list, the tags that are that year's
 * (its tier), and whether it is shown yet.
 */
export const PartnerEntry = defineEntity({
  name: "PartnerEntry",
  schemaVersion: 1,
  shape: {
    id: uuid,
    editionId: uuid,
    partnerId: field(uuid, {
      kind: "relation",
      ref: "partner",
      label: msg("field.partnerEntry.partnerId.label", "Partner"),
      searchable: true,
    }),
    position: positionField(),
    tagIds: tagIdsField(),
    ...publication(),
  },
});
export type PartnerEntry = z.infer<typeof PartnerEntry.schema>;

/**
 * A partner in the `partners` feed of an edition: the partner flattened to one locale, with its
 * entry's `position`, and `tagIds` the union of both (the partner's first, then the entry's,
 * without repeats). Served while the entry is public.
 */
export const partnerItemSchema = named(
  "PartnerItem",
  Partner.itemSchema.extend({ position: PartnerEntry.schema.shape.position }),
);
export type PartnerItem = Flattened<Partner, "name" | "links"> & Pick<PartnerEntry, "position">;

/** Builds a feed item from a partner already flattened to one locale and its entry. */
export function partnerItem(
  partner: Omit<PartnerItem, "position">,
  entry: Pick<PartnerEntry, "position" | "tagIds">,
): PartnerItem {
  const tagIds = [...new Set([...(partner.tagIds ?? []), ...(entry.tagIds ?? [])])];
  const { tagIds: _t, ...rest } = partner;
  return { ...rest, ...(tagIds.length ? { tagIds } : {}), position: entry.position };
}

/** News. Belongs to the event; `editionId` ties it to one edition. Newest first, pinned on top. */
export const Article = defineEntity({
  name: "Article",
  schemaVersion: 1,
  shape: {
    id: uuid,
    editionId: field(uuid.optional(), {
      kind: "relation",
      ref: "edition",
      label: msg("field.article.editionId.label", "Edition"),
    }),
    slug: slugField(),
    title: titleField(),
    body: field(translatable(z.string()).optional(), {
      kind: "markdown",
      label: msg("field.article.body.label", "Text"),
    }),
    coverId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.article.coverId.label", "Cover image"),
      image: { width: 1920, height: 1080 },
    }),
    pinned: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.article.pinned.label", "Pinned"),
      help: msg("field.article.pinned.help", "Pinned articles come before the others."),
    }),
    ...seoFields(),
    links: linksField(),
    tagIds: tagIdsField(),
    ...publication(),
  },
});
export type Article = z.infer<typeof Article.schema>;
export type ArticleItem = Flattened<
  Article,
  "slug" | "title" | "body" | "seoTitle" | "seoDescription" | "links"
>;

/** A question and its answer. Belongs to the event; `editionId` ties it to one edition. */
export const Faq = defineEntity({
  name: "Faq",
  schemaVersion: 1,
  shape: {
    id: uuid,
    editionId: field(uuid.optional(), {
      kind: "relation",
      ref: "edition",
      label: msg("field.faq.editionId.label", "Edition"),
      help: msg("field.faq.editionId.help", "Leave empty for a question of every edition."),
    }),
    question: field(translatable(text), {
      kind: "text",
      label: msg("field.faq.question.label", "Question"),
      searchable: true,
    }),
    answer: field(translatable(text), {
      kind: "markdown",
      label: msg("field.faq.answer.label", "Answer"),
    }),
    links: linksField(),
    tagIds: tagIdsField(),
    position: positionField(),
    ...publication(),
  },
});
export type Faq = z.infer<typeof Faq.schema>;
export type FaqItem = Flattened<Faq, "question" | "answer" | "links">;

/**
 * Page slugs the website keeps for itself: `app` is where an event's hostnames
 * answer app links, `form` where they serve a form's own page, `tickets` the checkout, `order` and
 * `ticket` a buyer's order and ticket pages. A page slug can also not be one of the event's enabled locale tags,
 * compared in lowercase; the server checks both on a write. `_` and a slug holding a dot are
 * refused by `slug` itself.
 */
export const RESERVED_PAGE_SLUGS = [
  "healthz",
  "app",
  "form",
  "tickets",
  "order",
  "ticket",
] as const;

/**
 * A website page: a slug, SEO fields and its blocks. `status` means "part of the next
 * publish of the site". Absent `blocks` means none. Items (the `pages` feed) carry no blocks.
 */
export const Page = defineEntity({
  name: "Page",
  schemaVersion: 1,
  shape: {
    id: uuid,
    slug: slugField(),
    title: titleField(),
    ...seoFields(),
    noindex: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.page.noindex.label", "Hide from search engines"),
    }),
    blocks: field(blockRegistry.pageBlocksSchema().optional(), {
      kind: "blocks",
      label: msg("field.page.blocks.label", "Blocks"),
    }),
    position: positionField(),
    ...publication(),
  },
  itemOmit: ["blocks"],
});
export type Page = z.infer<typeof Page.schema>;
export type PageItem = Flattened<
  Omit<Page, "blocks">,
  "slug" | "title" | "seoTitle" | "seoDescription"
>;

// Media

/** An uploaded image or document in the organization's library. `fileId` is the stored file. */
export const Media = defineEntity({
  name: "Media",
  schemaVersion: 1,
  shape: {
    id: uuid,
    // Set from the file when the item is created, never changed after.
    fileId: field(uuid, {
      kind: "id",
      readOnly: true,
      label: msg("field.media.fileId.label", "File"),
    }),
    contentType: field(z.string().regex(/^[a-z]+\/[a-z0-9.+-]+$/), {
      kind: "text",
      readOnly: true,
      label: msg("field.media.contentType.label", "File type"),
    }),
    size: field(z.int().min(0), {
      kind: "number",
      readOnly: true,
      label: msg("field.media.size.label", "Size in bytes"),
    }),
    width: field(z.int().min(1).optional(), {
      kind: "number",
      readOnly: true,
      label: msg("field.media.width.label", "Width in pixels"),
    }),
    height: field(z.int().min(1).optional(), {
      kind: "number",
      readOnly: true,
      label: msg("field.media.height.label", "Height in pixels"),
    }),
    // Made by the server from the file's pixels: what stands in for an image while it loads.
    thumbhash: field(z.string().regex(THUMBHASH).optional(), {
      kind: "text",
      readOnly: true,
      label: msg("field.media.thumbhash.label", "Loading preview"),
    }),
    alt: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.media.alt.label", "Alternative text"),
      help: msg(
        "field.media.alt.help",
        "Describes the image for people who cannot see it. Leave empty for a decorative image.",
      ),
      searchable: true,
    }),
    credit: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.media.credit.label", "Credit"),
      searchable: true,
    }),
  },
  // Served items (feeds and the management API) carry the media's public address. Variants are
  // `<url>/<variant>` (CONTRACT.md, Media). Absent when the server has no public URL.
  itemShape: { url: z.url({ protocol: /^https?$/ }).optional() },
});
export type Media = z.infer<typeof Media.schema>;
export type MediaItem = Flattened<Media, "alt" | "credit"> & { url?: string };
