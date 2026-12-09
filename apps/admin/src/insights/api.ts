/**
 * The insights read (`GET /v1/insights`), in one place: the screens call this and never
 * the SDK group directly, so a move of the route changes this file only.
 */
import type { Insights } from "@openodeon/sdk";
import { api } from "../api/client.ts";

export type InsightsSection = Insights["section"];

/** Local days of the event, both included (`YYYY-MM-DD`). */
export interface DayRange {
  from: string;
  to: string;
}

/** The event read, and the edition whose time zone days are in (else the current edition's). */
export interface InsightsAt {
  eventId: string;
  editionId?: string;
}

export const insightsApi = {
  read: (at: InsightsAt, section: InsightsSection, range: DayRange, partner?: string) =>
    api.insights.get({
      event: at.eventId,
      ...(at.editionId ? { edition: at.editionId } : {}),
      section,
      from: range.from,
      to: range.to,
      ...(partner ? { partner } : {}),
    }),
};
