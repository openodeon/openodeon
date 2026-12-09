/**
 * Why a map's tiles could not be made. The code is what `tiles.code` holds and the
 * admin explains; the cause goes to the server log only.
 */
export const MAP_TILES_ERRORS = [
  /** The extract would pass `MAP_TILES_MAX_BYTES`: the map's bounds must be smaller. */
  "tiles_too_large",
  /** The source did not answer, or answered with an error. Retried. */
  "tiles_source_unavailable",
  /** The source changed while it was read (another ETag, size or modification time). Retried. */
  "tiles_source_changed",
  /** The source is not a PMTiles v3 archive this server reads, or not served with byte ranges. */
  "tiles_source_invalid",
  /** The source holds no tile of the map's bounds (a country extract elsewhere). */
  "tiles_outside_source",
  /** The worker stopped while it worked. Retried. */
  "interrupted",
] as const;
export type MapTilesErrorCode = (typeof MAP_TILES_ERRORS)[number];

/** Failures worth another attempt. */
export const MAP_TILES_RETRIED: ReadonlySet<string> = new Set([
  "tiles_source_unavailable",
  "tiles_source_changed",
  "interrupted",
]);

export class MapTilesError extends Error {
  readonly code: MapTilesErrorCode;
  constructor(code: MapTilesErrorCode, options?: { cause?: unknown }) {
    super(code, options);
    this.name = "MapTilesError";
    this.code = code;
  }
}
