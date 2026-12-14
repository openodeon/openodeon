/**
 * Value types and fields shared by every entity.
 *
 * Common fields:
 * - `position`: an integer giving the organizer's manual order among siblings, ascending.
 * - `status`: `draft` or `published`.
 * - `publishedAt`: optional UTC instant, possibly in the future (a scheduled item).
 * - An item is public when its status is `published` and `publishedAt` is absent or not after now
 *   (`isPublic`). Feeds serve only public items; an item that stops being public (back to draft,
 *   rescheduled, deleted) is served as a tombstone. Entities without `status` are always public.
 * - `links`: translatable list of `{ kind, url, label? }`, picked as a whole list per locale.
 * - `details`: translatable list of `{ label, value }` the organizer defines.
 * - `tagIds`: ids of the event's `Tag`s.
 *
 * An entity's translatable values are top-level fields, which is why `links` and `details` are
 * lists per locale and SEO is three flat fields. Block props, the site document and a form's
 * fields hold them at any depth.
 */
import { z } from "zod";
import { field, named, type ImageSize } from "./fields.ts";
import { msg } from "./i18n.ts";
import { translatable } from "./locale.ts";

export const uuid = z.uuid();

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether `s` is a uuid in its hyphenated text form, of any version and in either case: the shape
 * check for an id read from a path, a cursor or storage, before it goes into a `uuid` parameter of
 * SQL or a URL. `uuid` is stricter: it also checks the version and variant.
 */
export const isUuidShaped = (s: string) => UUID_SHAPE.test(s);

/** UTC instant in ISO 8601, always ending in `Z`: `2027-07-09T21:00:00Z`, `2027-07-09T21:00:00.5Z`. */
export const utcInstant = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/)
  .refine((s) => !Number.isNaN(Date.parse(s)));

/** Calendar date `YYYY-MM-DD`. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)));

/** Local wall-clock time `HH:MM`, `00:00` to `23:59`. */
export const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** IANA time zone name the runtime knows, e.g. `Europe/Paris`. */
export const ianaTimeZone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz.includes("/") || tz === "UTC";
  } catch {
    return false;
  }
});

/** An ISO 4217 currency code: `EUR`, `USD`. */
export const currencyCode = z.string().regex(/^[A-Z]{3}$/);

export const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** `#RRGGBB`. */
export const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** An email address: trimmed and lowercased on write, so two spellings of one address compare equal. */
export const emailAddress = z.string().trim().toLowerCase().email().max(254);

/** Non-empty text, the value of a required translatable field. */
export const text = z.string().min(1);

export const PUBLICATION_STATUSES = ["draft", "published"] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];
export const publicationStatusSchema = named("PublicationStatus", z.enum(PUBLICATION_STATUSES));

export const LINK_KINDS = ["website", "tickets", "social", "video", "music", "other"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
export const linkKindSchema = named("LinkKind", z.enum(LINK_KINDS));

export const linkSchema = named(
  "Link",
  z.object({
    kind: field(linkKindSchema, {
      kind: "enum",
      label: msg("field.link.kind.label", "Kind"),
      options: [
        { value: "website", label: msg("enum.LinkKind.website", "Website") },
        { value: "tickets", label: msg("enum.LinkKind.tickets", "Tickets") },
        { value: "social", label: msg("enum.LinkKind.social", "Social network") },
        { value: "video", label: msg("enum.LinkKind.video", "Video") },
        { value: "music", label: msg("enum.LinkKind.music", "Music") },
        { value: "other", label: msg("enum.LinkKind.other", "Other") },
      ],
    }),
    url: field(z.url({ protocol: /^https?$/ }), {
      kind: "text",
      label: msg("field.link.url.label", "Address"),
    }),
    label: field(z.string().min(1).optional(), {
      kind: "text",
      label: msg("field.link.label.label", "Label"),
    }),
  }),
);
export type Link = z.infer<typeof linkSchema>;

export const detailSchema = named(
  "Detail",
  z.object({
    label: field(text, { kind: "text", label: msg("field.detail.label.label", "Label") }),
    value: field(text, { kind: "text", label: msg("field.detail.value.label", "Value") }),
  }),
);
export type Detail = z.infer<typeof detailSchema>;

// Field builders. Each call makes a new schema, so entities never share an instance.

export const positionField = () =>
  field(z.int(), {
    kind: "number",
    label: msg("field.common.position.label", "Order"),
    help: msg("field.common.position.help", "Lower numbers come first."),
  });

export const statusField = () =>
  field(publicationStatusSchema, {
    kind: "enum",
    label: msg("field.common.status.label", "Status"),
    options: [
      { value: "draft", label: msg("enum.PublicationStatus.draft", "Draft") },
      { value: "published", label: msg("enum.PublicationStatus.published", "Published") },
    ],
  });

export const publishedAtField = () =>
  field(utcInstant.optional(), {
    kind: "datetime",
    label: msg("field.common.publishedAt.label", "Publish at"),
    help: msg(
      "field.common.publishedAt.help",
      "Leave empty to publish as soon as the status is published. A time in the future schedules it.",
    ),
  });

/** `status` and `publishedAt`. */
export const publication = () => ({ status: statusField(), publishedAt: publishedAtField() });

export const linksField = () =>
  field(translatable(z.array(linkSchema)).optional(), {
    kind: "links",
    label: msg("field.common.links.label", "Links"),
  });

export const detailsField = () =>
  field(translatable(z.array(detailSchema)).optional(), {
    kind: "details",
    label: msg("field.common.details.label", "Details"),
    help: msg("field.common.details.help", "Extra facts shown as a label and a value."),
  });

export const tagIdsField = () =>
  field(z.array(uuid).optional(), {
    kind: "tags",
    label: msg("field.common.tagIds.label", "Tags"),
  });

export const imageIdField = (image: ImageSize) =>
  field(uuid.optional(), {
    kind: "media",
    label: msg("field.common.imageId.label", "Image"),
    image,
  });

export const nameField = () =>
  field(translatable(text), {
    kind: "text",
    label: msg("field.common.name.label", "Name"),
    searchable: true,
  });

export const titleField = () =>
  field(translatable(text), {
    kind: "text",
    label: msg("field.common.title.label", "Title"),
    searchable: true,
  });

export const descriptionField = () =>
  field(translatable(z.string()).optional(), {
    kind: "markdown",
    label: msg("field.common.description.label", "Description"),
  });

/** A translatable URL slug: `/fr/programme` and `/en/schedule`. */
export const slugField = () =>
  field(translatable(slug), {
    kind: "slug",
    label: msg("field.common.slug.label", "URL"),
    searchable: true,
  });

/**
 * The URL slug of an item whose detail page hangs under a page. Optional in the schema:
 * the server makes one from the name when a write gives none.
 */
export const optionalSlugField = () =>
  field(translatable(slug).optional(), {
    kind: "slug",
    label: msg("field.common.slug.label", "URL"),
    searchable: true,
  });

/** SEO overrides: three flat fields, because translatable values are top-level only. */
export const seoFields = () => ({
  seoTitle: field(translatable(text).optional(), {
    kind: "text",
    label: msg("field.common.seoTitle.label", "Search engine title"),
  }),
  seoDescription: field(translatable(text).optional(), {
    kind: "text",
    label: msg("field.common.seoDescription.label", "Search engine description"),
  }),
  seoImageId: field(uuid.optional(), {
    kind: "media",
    label: msg("field.common.seoImageId.label", "Sharing image"),
    // The one size the sharing image is served at (`SITE_VARIANTS`).
    image: { width: 1200, height: 630 },
  }),
});

/**
 * Whether an item is public at `now`: status `published` and `publishedAt` absent or not after
 * `now`. An item without `status` (categories, tags, media) is always public.
 */
export function isPublic(
  item: { status?: string; publishedAt?: string },
  now: Date | number = Date.now(),
): boolean {
  if (item.status !== undefined && item.status !== "published") return false;
  if (item.publishedAt === undefined) return true;
  return Date.parse(item.publishedAt) <= (typeof now === "number" ? now : now.getTime());
}
