/**
 * Another edition on a screen of the app, as on a page of the website (`../editions.ts`): a block
 * whose query names an edition the snapshot lists (`event.editions`) is drawn in it, over that
 * edition's feeds, in its time zone and festival days. One that names an edition the snapshot does
 * not list, or whose feeds the caller does not hold, draws nothing.
 *
 * The apps draw no map of another edition: its `maps` and `map-features` are not read, so a list
 * of its places stands without one.
 */
import { editionData } from "../editions.ts";
import { timeFormat } from "../time.ts";
import type { AppContext } from "./contract.ts";

/** Feeds of another edition the apps do not read. */
export const APP_EDITION_SKIPPED: readonly string[] = ["maps", "map-features"];

/**
 * `ctx` in edition `id`. Without an id, or with the id of the edition the snapshot is of, the
 * context of that one. Undefined for an edition the snapshot does not list or the caller does
 * not hold.
 */
export function appInEdition(ctx: AppContext, id: string | undefined): AppContext | undefined {
  const shown = ctx.snapshot.event;
  const base = ctx.shown ?? ctx;
  if (id === undefined || id === shown.editionId) return base;
  if (id === ctx.event.editionId) return ctx;
  const edition = shown.editions?.[id];
  const data = edition ? editionData(base.data, id) : undefined;
  if (!edition || !data) return undefined;
  const { name, timeZone, dayStartsAt, startsOn, endsOn } = edition;
  const { startsOn: _s, endsOn: _e, editionName: _n, ...rest } = shown;
  return {
    ...base,
    data,
    event: {
      ...rest,
      editionId: id,
      timeZone,
      dayStartsAt,
      ...(startsOn ? { startsOn } : {}),
      ...(endsOn ? { endsOn } : {}),
      ...(name ? { editionName: name } : {}),
    },
    timeZone,
    format: timeFormat(ctx.locale, timeZone, dayStartsAt),
    shown: base,
  };
}
