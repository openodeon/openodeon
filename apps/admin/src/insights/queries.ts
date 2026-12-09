/** The insights counters, read a section and a range at a time. */
import { queryOptions } from "@tanstack/react-query";
import { insightsApi, type DayRange, type InsightsAt, type InsightsSection } from "./api.ts";

export const insightsKeys = {
  all: (orgId: string) => [orgId, "insights"] as const,
};

/** One section of the counters over a range. */
export const insightsQuery = (
  orgId: string,
  at: InsightsAt,
  section: InsightsSection,
  range: DayRange,
  partner?: string,
) =>
  queryOptions({
    queryKey: [
      ...insightsKeys.all(orgId),
      at.eventId,
      at.editionId ?? "",
      section,
      range.from,
      range.to,
      partner ?? "",
    ] as const,
    queryFn: () => insightsApi.read(at, section, range, partner),
    staleTime: 60_000,
  });
