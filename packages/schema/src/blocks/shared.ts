/**
 * Field builders shared by the block definitions. Each call makes a new schema.
 */
import { z } from "zod";
import { text, uuid } from "../common.ts";
import { field, named, type ImageSize } from "../fields.ts";
import { msg, type MessageDescriptor } from "../i18n.ts";
import { linkTargetSchema } from "../link.ts";
import { translatable } from "../locale.ts";
import type { QuerySource } from "../entity-list.ts";
import { dataQuerySchema } from "../query.ts";
import { BLOCK_ID } from "./define.ts";

/** A list prop holds at most this many items. */
export const LIST_ITEMS_MAX = 100;

/** A list item's stable id: translations and selections follow it when the list is reordered. */
export const itemId = z.string().regex(BLOCK_ID);

/** The optional heading most blocks have. A block without one renders none. */
export const headingField = () =>
  field(translatable(text).optional(), {
    kind: "text",
    label: msg("field.block.heading.label", "Heading"),
  });

/** A translatable line of text. */
export const textField = (label: MessageDescriptor, help?: MessageDescriptor) =>
  field(translatable(text).optional(), { kind: "text", label, ...(help ? { help } : {}) });

/** Translatable markdown. */
export const markdownField = (label: MessageDescriptor) =>
  field(translatable(z.string()).optional(), { kind: "markdown", label });

export const mediaField = (label: MessageDescriptor, image: ImageSize) =>
  field(uuid.optional(), { kind: "media", label, image });

export const linkField = (label: MessageDescriptor, help?: MessageDescriptor) =>
  field(linkTargetSchema, { kind: "link", label, ...(help ? { help } : {}) });

export const optionalLinkField = (label: MessageDescriptor, help?: MessageDescriptor) =>
  field(linkTargetSchema.optional(), { kind: "link", label, ...(help ? { help } : {}) });

export const booleanField = (label: MessageDescriptor, help?: MessageDescriptor) =>
  field(z.boolean().optional(), { kind: "boolean", label, ...(help ? { help } : {}) });

/** A data query over one source. The schema refuses any other. */
export const queryField = (source: QuerySource, label: MessageDescriptor) =>
  field(
    named(
      "DataQuery",
      dataQuerySchema.refine((q) => q.source === source, { path: ["source"] }),
    ),
    { kind: "query", label, sources: [source] },
  );

/**
 * A list of objects, each with a stable `id` that is unique in the list, at most
 * `LIST_ITEMS_MAX` of them. `name` is the item's type name in generated code.
 */
export function itemsField<S extends z.ZodRawShape>(
  name: string,
  label: MessageDescriptor,
  shape: S,
) {
  return field(
    z
      .array(named(name, z.object({ id: itemId, ...shape })))
      .max(LIST_ITEMS_MAX)
      .refine((items) => new Set(items.map((i) => (i as { id: string }).id)).size === items.length),
    { kind: "list", itemKind: "object", label },
  );
}
