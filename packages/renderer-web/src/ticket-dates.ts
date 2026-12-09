/**
 * A ticket's dates, as the website's ticket pages and `sale` block and the apps all write them
 * (CONTRACT.md, "Dates of tickets"): the date the event's clock shows, weekday, day and month in
 * full in the locale's order, and the year only when it is not this year on the event's clock.
 * Pure, for the server's pages and the browser's scripts alike.
 */

const yearOf = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en", { year: "numeric", timeZone }).format(at);

function day(locale: string, at: Date, timeZone: string, now: number): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(yearOf(at, timeZone) === yearOf(new Date(now), timeZone) ? {} : { year: "numeric" }),
    timeZone,
  }).format(at);
}

/**
 * A session's moment in `timeZone`: "Friday 4 December, 21:00", "Friday, 9 July 2027, 21:00" in
 * another year; without `time`, the day alone.
 */
export function ticketWhen(
  locale: string,
  timeZone: string,
  iso: string,
  time = true,
  now = Date.now(),
): string {
  try {
    const at = new Date(iso);
    const text = day(locale, at, timeZone, now);
    if (!time) return text;
    return `${text}, ${new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone }).format(at)}`;
  } catch {
    return iso;
  }
}

/** A calendar day of the edition (`YYYY-MM-DD`): "Friday 4 December", with its year likewise. */
export function ticketDay(
  locale: string,
  timeZone: string,
  date: string,
  now = Date.now(),
): string {
  try {
    // Noon UTC is that calendar day in every zone a festival is in; its year is read the same way.
    const at = new Date(`${date}T12:00:00Z`);
    const shown = new Intl.DateTimeFormat(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      ...(date.slice(0, 4) === yearOf(new Date(now), timeZone) ? {} : { year: "numeric" }),
      timeZone: "UTC",
    });
    return shown.format(at);
  } catch {
    return date;
  }
}
