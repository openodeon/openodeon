/**
 * Whether a session falls inside its edition's dates. Nothing in the schema ties the two, so the
 * admin warns instead of refusing. A session's day is the festival day data queries use
 * (packages/schema `query.ts`): the calendar day, in the edition's time zone, of its start minus the
 * edition's `dayStartsAt`, so with days starting at 06:00 a 02:00 set belongs to the day before.
 */
import { DAY_STARTS_AT_DEFAULT } from "@openodeon/schema";
import { toZonedInput } from "./time.ts";

export interface EditionDays {
  /** Both absent for an edition without dates (a venue's): no session is outside it. */
  startsOn?: string | undefined;
  endsOn?: string | undefined;
  /** IANA time zone the days are in. */
  timeZone: string;
  /** `HH:MM`; absent means midnight. */
  dayStartsAt?: string | undefined;
}

/** The day before a `YYYY-MM-DD` day. */
function previousDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The festival day of a session (a stored one, or a form's values): its `day`, else the one its
 * `startsAt` falls on; null when it has neither.
 */
export function sessionDay(
  session: Record<string, unknown>,
  timeZone: string,
  dayStartsAt: string = DAY_STARTS_AT_DEFAULT,
): string | null {
  if (typeof session.day === "string" && session.day) return session.day;
  if (typeof session.startsAt !== "string") return null;
  const [date, time] = toZonedInput(session.startsAt, timeZone).split("T");
  if (!date || !time) return null;
  return time >= dayStartsAt ? date : previousDay(date);
}

/**
 * Whether a session has a day and that day is before the edition's first day or after its last.
 * Never for an edition without dates.
 */
export function outsideEdition(session: Record<string, unknown>, edition: EditionDays): boolean {
  if (!edition.startsOn || !edition.endsOn) return false;
  const day = sessionDay(session, edition.timeZone, edition.dayStartsAt ?? DAY_STARTS_AT_DEFAULT);
  return day !== null && (day < edition.startsOn || day > edition.endsOn);
}
