/**
 * Link targets: where a button, a menu item, a card or a promo leads. Named `LinkTarget` because
 * `Link` is the entity link between content items.
 *
 * One object with a `kind` and optional fields, checked by a refinement, so it decodes on every
 * platform as an enum plus optionals. There are no free-form paths: a `page` link names the page
 * and follows its slug, a `screen` link names a screen of the app document.
 *
 * A website links to its pages and an app to its screens, never one to the other's: a `screen`
 * link is refused in the site document and in a page's blocks, a `page` link in a screen's blocks
 * (`LINK_KINDS_REFUSED`).
 *
 * A `form` link names a form of the event and is taken on both surfaces: the website leads to the
 * form's own page (`/form/{key}`), the app opens a screen with the form.
 *
 * A field may take fewer kinds than `LINK_TARGET_KINDS`: `linkTargetOf(kinds)` is its schema,
 * which refuses the others, and the field's metadata names them (`linkKinds`).
 *
 * A link resolves at render time. A `page` link resolves when the page is in the snapshot, a
 * `screen` link when the screen is, an `entity` link when the item is in its feed and the renderer
 * has a page for that entity, a `form` link when the form is in the `forms` feed (it is public).
 * A link that does not resolve renders nothing, so a link to a target that is not published
 * never shows its title or a dead address. Without a `label`, a link shows the page or screen
 * title, the entity's name, the form's `title` (else the event's name), the URL's host, the
 * address or the number.
 */
import { z } from "zod";
import { BLOCK_ID, type Surface } from "./blocks/define.ts";
import { text, uuid } from "./common.ts";
import { defOf, field, fieldMeta, named, typeName, unwrapSchema } from "./fields.ts";
import { msg } from "./i18n.ts";
import { flattenSchema, translatable } from "./locale.ts";

export const LINK_TARGET_KINDS = [
  "page",
  "screen",
  "entity",
  "form",
  "url",
  "email",
  "phone",
] as const;
export type LinkTargetKind = (typeof LINK_TARGET_KINDS)[number];

/**
 * Entities a link can point at. A `session` link opens the session's screen in the apps; on the
 * website, which has no session pages, it leads where the session's schedule row does: its first
 * activity's page, else its first headliner's, else nowhere.
 */
export const LINK_TARGET_ENTITIES = [
  "participant",
  "place",
  "article",
  "session",
  "activity",
] as const;
export type LinkTargetEntity = (typeof LINK_TARGET_ENTITIES)[number];

/** The fields each kind holds, besides `label`. A link holds exactly those of its kind. */
const KIND_FIELDS = {
  page: ["pageId"],
  screen: ["screenId"],
  entity: ["entity", "id"],
  form: ["formId"],
  url: ["url"],
  email: ["email"],
  phone: ["phone"],
} as const satisfies Record<LinkTargetKind, readonly string[]>;
const TARGET_FIELDS = [
  "pageId",
  "screenId",
  "entity",
  "id",
  "formId",
  "url",
  "email",
  "phone",
] as const;

/** Stored shape: `label` is `{ locale: text }`. */
export const linkTargetSchema = named(
  "LinkTarget",
  z
    .object({
      kind: field(named("LinkTargetKind", z.enum(LINK_TARGET_KINDS)), {
        kind: "enum",
        label: msg("field.linkTarget.kind.label", "Links to"),
        options: [
          { value: "page", label: msg("enum.LinkTargetKind.page", "A page") },
          { value: "screen", label: msg("enum.LinkTargetKind.screen", "A screen of the app") },
          { value: "entity", label: msg("enum.LinkTargetKind.entity", "An item") },
          { value: "form", label: msg("enum.LinkTargetKind.form", "A form") },
          { value: "url", label: msg("enum.LinkTargetKind.url", "A web address") },
          { value: "email", label: msg("enum.LinkTargetKind.email", "An email address") },
          { value: "phone", label: msg("enum.LinkTargetKind.phone", "A phone number") },
        ],
      }),
      pageId: field(uuid.optional(), {
        kind: "id",
        label: msg("field.linkTarget.pageId.label", "Page"),
      }),
      screenId: field(z.string().regex(BLOCK_ID).optional(), {
        kind: "id",
        label: msg("field.linkTarget.screenId.label", "Screen"),
      }),
      entity: field(named("LinkTargetEntity", z.enum(LINK_TARGET_ENTITIES)).optional(), {
        kind: "enum",
        label: msg("field.linkTarget.entity.label", "Kind of item"),
        options: [
          { value: "participant", label: msg("enum.LinkTargetEntity.participant", "Participant") },
          { value: "place", label: msg("enum.LinkTargetEntity.place", "Place") },
          { value: "article", label: msg("enum.LinkTargetEntity.article", "Article") },
          { value: "session", label: msg("enum.LinkTargetEntity.session", "Session") },
          { value: "activity", label: msg("enum.LinkTargetEntity.activity", "Activity") },
        ],
      }),
      id: field(uuid.optional(), { kind: "id", label: msg("field.linkTarget.id.label", "Item") }),
      formId: field(uuid.optional(), {
        kind: "id",
        label: msg("field.linkTarget.formId.label", "Form"),
      }),
      url: field(z.url({ protocol: /^https?$/ }).optional(), {
        kind: "text",
        label: msg("field.linkTarget.url.label", "Web address"),
      }),
      email: field(z.email().max(254).optional(), {
        kind: "text",
        label: msg("field.linkTarget.email.label", "Email address"),
      }),
      phone: field(
        z
          .string()
          .regex(/^\+?[0-9 ().-]{3,32}$/)
          .optional(),
        { kind: "text", label: msg("field.linkTarget.phone.label", "Phone number") },
      ),
      label: field(translatable(text).optional(), {
        kind: "text",
        label: msg("field.linkTarget.label.label", "Label"),
        help: msg(
          "field.linkTarget.label.help",
          "Leave empty to show the title of the page or item, or the address.",
        ),
      }),
    })
    // The refinements never read `label`, so the flattened shape keeps them.
    .refine(
      (l) => (KIND_FIELDS[l.kind] as readonly string[]).every((k) => l[k as "url"] !== undefined),
      { path: ["kind"], message: "link_target_missing" },
    )
    .refine(
      (l) =>
        TARGET_FIELDS.every(
          (k) => l[k] === undefined || (KIND_FIELDS[l.kind] as readonly string[]).includes(k),
        ),
      { path: ["kind"], message: "link_target_extra" },
    ),
);
export type LinkTarget = z.infer<typeof linkTargetSchema>;

/**
 * The schema of a link that takes only `kinds`: a `LinkTarget` whose `kind` is one of them, else
 * `link_target_kind` on `kind`. Give the field the same list as `linkKinds`, so the admin offers
 * those kinds only:
 *
 *   field(linkTargetOf(kinds).optional(), { kind: "link", linkKinds: kinds, label })
 */
export function linkTargetOf(kinds: readonly LinkTargetKind[]) {
  return named(
    "LinkTarget",
    linkTargetSchema.refine((l) => kinds.includes(l.kind), {
      path: ["kind"],
      message: "link_target_kind",
    }),
  );
}

/**
 * The kinds of link a surface refuses: the website has no screens to open and the app does not
 * send people to the website's pages.
 */
export const LINK_KINDS_REFUSED = {
  web: ["screen"],
  app: ["page"],
} as const satisfies Record<Surface, readonly LinkTargetKind[]>;

/** The kinds of the links a value holds, found through its schema's `link` fields. */
export function linkKindsIn(schema: z.ZodType, value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const isObject = typeof value === "object" && !Array.isArray(value);
  const { inner } = unwrapSchema(schema);
  if (fieldMeta(schema)?.kind === "link" || typeName(inner) === "LinkTarget") {
    const kind = isObject ? (value as { kind?: unknown }).kind : undefined;
    return typeof kind === "string" ? [kind] : [];
  }
  const d = defOf(inner);
  if (d.type === "array" && Array.isArray(value)) {
    return value.flatMap((v) => linkKindsIn(d.element as z.ZodType, v));
  }
  if (d.type === "object" && isObject) {
    return Object.entries(d.shape as Record<string, z.ZodType>).flatMap(([k, s]) =>
      linkKindsIn(s, (value as Record<string, unknown>)[k]),
    );
  }
  return [];
}

/** Whether a value holds no link of a kind its surface refuses. */
export function linksFitSurface(schema: z.ZodType, value: unknown, surface: Surface): boolean {
  const refused: readonly string[] = LINK_KINDS_REFUSED[surface];
  return !linkKindsIn(schema, value).some((k) => refused.includes(k));
}

/** Per-locale shape, as snapshots carry it: `label` is plain text. */
export type LinkTargetItem = Omit<LinkTarget, "label"> & { label?: string };
export const linkTargetItemSchema = flattenSchema(linkTargetSchema) as z.ZodType<LinkTargetItem>;

/**
 * Markdown link destinations that name content instead of an address: `[Line-up](page:<id>)`,
 * `[her set](session:<id>)`, `[the film](activity:<id>)`, beside `media:<id>`. Renderers resolve them like a
 * `LinkTarget`; one that does not resolve leaves its text as plain text.
 */
export const MARKDOWN_LINK_SCHEMES = ["page", ...LINK_TARGET_ENTITIES] as const;
export type MarkdownLinkScheme = (typeof MARKDOWN_LINK_SCHEMES)[number];

const MARKDOWN_LINK_REF = new RegExp(
  `^(${MARKDOWN_LINK_SCHEMES.join("|")}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`,
  "i",
);

/** The content a markdown link destination names, or null for any other destination. */
export function parseMarkdownLinkRef(
  destination: string,
): { scheme: MarkdownLinkScheme; id: string } | null {
  const m = MARKDOWN_LINK_REF.exec(destination);
  return m ? { scheme: m[1]!.toLowerCase() as MarkdownLinkScheme, id: m[2]!.toLowerCase() } : null;
}
