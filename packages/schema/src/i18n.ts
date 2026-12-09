/**
 * Message descriptors for user-facing text declared in the schema (field labels, help, enum
 * option labels, block labels). The schema never holds a bare English string: it holds a
 * descriptor whose `message` is the English source, and the UI translates it by `id` through the
 * catalogs in `packages/i18n`.
 *
 * The catalog extractor finds these by the literal call `msg("id", "English")`, so always call
 * `msg` with two string literals.
 *
 * Id convention:
 * - `field.<entity>.<field>.label` and `field.<entity>.<field>.help`
 * - `enum.<EnumName>.<value>`
 * - `block.<type>.label` (type without `@major`)
 */
export interface MessageDescriptor {
  id: string;
  /** English source text. */
  message: string;
}

export function msg(id: string, message: string): MessageDescriptor {
  return { id, message };
}
