/**
 * The calendar's sessions, loaded a month at a time through the list's `from` and `to` (festival
 * days, so a 02:00 show comes with the night it belongs to) and every page of it. Each month is
 * cached under the sessions list's key, so a save anywhere refreshes it, and stepping back to a
 * month seen a moment ago shows it without asking again.
 */
import { monthOf } from "@openodeon/schema";
import { useQueries, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { listAll } from "../content/context.tsx";
import { contentKeys } from "../content/queries.ts";
import { resourceApi, type Resource } from "../content/resources.ts";
import { monthRange, place, type DayRules } from "./model.ts";

/** How long a loaded month counts as fresh: moving around the calendar does not ask again. */
const FRESH_MS = 5 * 60_000;

const sessions = () => resourceApi("sessions");

/** The sessions of `months`, all of them once loaded; `loading` while one is still coming. */
export function useCalendarMonths(orgId: string, editionId: string, months: readonly string[]) {
  return useQueries({
    queries: months.map((month) => ({
      queryKey: contentKeys.sessionMonth(orgId, editionId, month),
      queryFn: () =>
        listAll(sessions().list, { edition: editionId, sort: "startsAt", ...monthRange(month) }),
      staleTime: FRESH_MS,
    })),
    combine,
  });
}

/** One result of the months: a function of its own, so the result stays the same until they change. */
function combine(results: UseQueryResult<Resource[]>[]) {
  return {
    items: results.flatMap((r) => r.data ?? []),
    loading: results.some((r) => r.isLoading),
    error: results.find((r) => r.error)?.error ?? null,
    retry: () => results.forEach((r) => r.error && void r.refetch()),
  };
}

/**
 * Puts a session where it now belongs in every loaded month: out of the month it was in, into the
 * month of its festival day. Without a day, it only leaves.
 */
export function putInMonths(
  qc: QueryClient,
  orgId: string,
  editionId: string,
  item: Resource,
  rules: DayRules,
) {
  const day = place(item, rules)?.day;
  for (const [key, list] of qc.getQueriesData<Resource[]>({
    queryKey: contentKeys.sessionCalendar(orgId, editionId),
  })) {
    if (!list) continue;
    const month = key[5] as string;
    const rest = list.filter((x) => x.id !== item.id);
    qc.setQueryData(key, day && monthOf(day) === month ? [...rest, item] : rest);
  }
}
