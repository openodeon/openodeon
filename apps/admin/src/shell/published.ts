/**
 * Whether the event's site and app are live, for the dots on the rail. The rail reads the same
 * queries as the site's and the app's headers (`usePublishedState` in `site/shell/header.tsx`,
 * `useAppPublishedState` in `app/shell/header.tsx`): same keys and same calls, so a header and the
 * rail share one request, and a publish, which refreshes the key, moves the dot too.
 *
 * The queries are defined in `site/queries.ts` and `app/queries.ts`, which are in the first bundle;
 * the site and app editors, which load on demand, import them too.
 */
import { useQuery } from "@tanstack/react-query";
import { appStatusQuery } from "../app/queries.ts";
import { useOrg } from "../auth/session.tsx";
import { siteStatusQuery } from "../site/queries.ts";

/**
 * `live`: a version is live and the draft holds nothing it does not. `changed`: a version is live
 * and the draft holds changes. `never`: nothing is live.
 */
export type PublishedState = "live" | "changed" | "never";

interface Diff {
  from: number | null;
  unchanged: boolean;
}

const stateOf = (d: Diff | undefined): PublishedState | undefined =>
  typeof d?.unchanged !== "boolean"
    ? undefined
    : d.from === null
      ? "never"
      : d.unchanged
        ? "live"
        : "changed";

/**
 * The published state of the event's site and app; `undefined` while it is not known, without an
 * event, for a product not asked (`enabled`: not shown, or the event does not have it), or when
 * the call fails (no site yet, or a role that may not read it): the rail then says nothing.
 */
export function usePublishedStates(
  eventId: string | undefined,
  enabled: { site: boolean; app: boolean },
) {
  const { org } = useOrg();
  const on = { site: enabled.site && Boolean(eventId), app: enabled.app && Boolean(eventId) };
  const site = useQuery({
    ...siteStatusQuery(org.id, eventId ?? ""),
    enabled: on.site,
    // The rail is on every page: it asks once and then follows the headers and a publish, which
    // refresh the key. An event without a site answers 404, which is not asked again on each focus.
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });
  const app = useQuery({
    ...appStatusQuery(org.id, eventId ?? ""),
    enabled: on.app,
    // The rail is on every page: it asks once and then follows the headers and a publish, which
    // refresh the key. An event without a site answers 404, which is not asked again on each focus.
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });
  return {
    site: on.site ? stateOf(site.data as Diff | undefined) : undefined,
    app: on.app ? stateOf(app.data as Diff | undefined) : undefined,
  };
}
