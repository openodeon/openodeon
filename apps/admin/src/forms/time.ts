/**
 * UTC instants shown and edited as wall-clock time in the edition's IANA time zone, with Intl only.
 * `toZonedInput("2027-07-09T19:00:00Z", "Europe/Paris")` gives "2027-07-09T21:00", the value of a
 * datetime-local input; `fromZonedInput` turns it back into a UTC instant.
 */

function parts(date: Date, timeZone: string): Record<string, number> {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const out: Record<string, number> = {};
  for (const p of f.formatToParts(date)) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out;
}

/** The zone's offset from UTC at `date`, in minutes. */
export function zoneOffset(date: Date, timeZone: string): number {
  const p = parts(date, timeZone);
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** A UTC instant as `YYYY-MM-DDTHH:MM` in `timeZone`. */
export function toZonedInput(instant: string, timeZone: string): string {
  const d = new Date(instant);
  if (Number.isNaN(d.getTime())) return "";
  const p = parts(d, timeZone);
  return `${pad(p.year!, 4)}-${pad(p.month!)}-${pad(p.day!)}T${pad(p.hour!)}:${pad(p.minute!)}`;
}

/**
 * `YYYY-MM-DDTHH:MM` in `timeZone` as a UTC instant ending in `Z`. A wall time that does not exist
 * (a spring-forward gap) moves forward by the gap; one that happens twice takes the first.
 */
export function fromZonedInput(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const wall = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  let guess = wall - zoneOffset(new Date(wall), timeZone) * 60000;
  // Twice is enough to settle on the offset in force at that wall time.
  guess = wall - zoneOffset(new Date(guess), timeZone) * 60000;
  return new Date(guess).toISOString().replace(".000Z", "Z");
}

/**
 * Zones browsers still list under a name IANA has replaced (their data follows CLDR, which keeps
 * the first name a zone had), with the current name.
 */
const RENAMED_ZONES: Record<string, string> = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Coral_Harbour": "America/Atikokan",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Mendoza": "America/Argentina/Mendoza",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

/** A zone under its current IANA name (`Asia/Saigon` gives `Asia/Ho_Chi_Minh`), when the browser knows that name. */
export function currentZoneName(zone: string): string {
  const renamed = RENAMED_ZONES[zone];
  if (!renamed) return zone;
  try {
    new Intl.DateTimeFormat("en", { timeZone: renamed });
    return renamed;
  } catch {
    return zone;
  }
}

/** The browser's own time zone, under its current name. */
export function browserTimeZone(): string {
  return currentZoneName(Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/** Every IANA zone the browser knows, or a short list when it cannot tell. */
export function timeZones(): string[] {
  try {
    const zones = Intl.supportedValuesOf("timeZone").map(currentZoneName);
    return [...new Set([...zones, "UTC"])].sort();
  } catch {
    return [
      "UTC",
      "Europe/London",
      "Europe/Paris",
      "America/New_York",
      "America/Los_Angeles",
      "Asia/Tokyo",
    ];
  }
}
