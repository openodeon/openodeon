/**
 * Another edition on a screen of the app, as on a page of the website (`../editions.ts`): a block
 * whose query names an edition the snapshot lists (`event.editions`) is drawn in it, over that
 * edition's feeds, in its time zone and festival days. One that names an edition the snapshot does
 * not list, or whose feeds the caller does not hold, draws nothing.
 *
 * The apps draw no map of another edition: its `maps` and `map-features` are not read, so a list
 * of its places stands without one.
 */

/** Feeds of another edition the apps do not read. */
export const APP_EDITION_SKIPPED: readonly string[] = ["maps", "map-features"];
