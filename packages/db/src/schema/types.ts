/** JSON shapes and enumerations that columns of several tables hold. */

/** Translatable content: `{ [BCP 47 locale]: value }`. */
export type Translatable = Record<string, string>;

/** `draft` or `published`. */
export type PublicationStatus = "draft" | "published";

/** A typed link, as `links` holds per locale. */
export interface Link {
  kind: string;
  url: string;
  label?: string;
}

/** An organizer-defined label and value, as `details` holds per locale. */
export interface Detail {
  label: string;
  value: string;
}
