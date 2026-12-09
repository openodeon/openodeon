/**
 * Entities. Every stored document carries its entity's `schemaVersion`.
 */
import { z } from "zod";
import { named } from "./fields.ts";
import { flattenedSchema } from "./locale.ts";

export interface DefineEntityInput<N extends string, V extends number, S extends z.ZodRawShape> {
  name: N;
  schemaVersion: V;
  shape: S;
  /** Cross-field checks, e.g. end after start. Each is reported on its `path`. */
  refine?: readonly EntityCheck<S>[];
  /** Name of the per-locale item shape. Defaults to `<Name>Item`. */
  itemName?: string;
  /**
   * Item fields that differ from the flattened stored field (a title the server always fills), or
   * that only items have (a media item's `url`).
   */
  itemShape?: Record<string, z.ZodType>;
  /** Stored fields items never carry (a page's `blocks`). */
  itemOmit?: readonly string[];
}

export interface EntityCheck<S extends z.ZodRawShape> {
  path: string;
  check: (doc: z.infer<z.ZodObject<S>>) => boolean;
}

export type EntitySchema<S extends z.ZodRawShape, V extends number> = z.ZodObject<
  S & { schemaVersion: z.ZodLiteral<V> }
>;

export interface EntityDefinition<N extends string, V extends number, S extends z.ZodRawShape> {
  name: N;
  schemaVersion: V;
  /** Stored shape: translatable fields are `{ [locale]: value }`. */
  schema: EntitySchema<S, V>;
  /** Per-locale shape served in feeds: translatable fields are plain values. Named `<Name>Item`. */
  itemSchema: z.ZodObject;
}

export function defineEntity<
  const N extends string,
  const V extends number,
  S extends z.ZodRawShape,
>(input: DefineEntityInput<N, V, S>): EntityDefinition<N, V, S> {
  const { name, schemaVersion } = input;
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new Error(`${name}: schemaVersion must be a positive integer`);
  }

  let schema = z.object({ ...input.shape, schemaVersion: z.literal(schemaVersion) });
  for (const r of input.refine ?? []) {
    schema = schema.refine((d) => r.check(d as z.infer<z.ZodObject<S>>), { path: [r.path] });
  }
  named(name, schema);

  return {
    name,
    schemaVersion,
    schema: schema as EntitySchema<S, V>,
    itemSchema: flattenedSchema(
      schema,
      input.itemName ?? `${name}Item`,
      input.itemShape,
      input.itemOmit,
    ),
  };
}
