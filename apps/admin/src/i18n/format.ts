import { useMemo } from "react";
import { intlLocale, useI18n } from "./i18n.tsx";

/** Dates, numbers and lists through Intl, in the admin language. Content times use the edition's zone. */
export function useFormat() {
  const { locale } = useI18n();
  return useMemo(() => formatter(intlLocale(locale)), [locale]);
}

export function formatter(locale: string) {
  const safe = (fn: () => string, fallback: string) => {
    try {
      return fn();
    } catch {
      return fallback;
    }
  };
  return {
    locale,
    /** `YYYY-MM-DD` as a calendar date. */
    date: (iso: string, style: "medium" | "long" | "full" = "medium") =>
      safe(
        () =>
          new Intl.DateTimeFormat(locale, { dateStyle: style, timeZone: "UTC" }).format(
            new Date(`${iso}T00:00:00Z`),
          ),
        iso,
      ),
    /** Two `YYYY-MM-DD` calendar dates as one range ("Nov 26 – 28, 2026"). */
    dateRange: (from: string, to: string) =>
      safe(
        () =>
          new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).formatRange(
            new Date(`${from}T00:00:00Z`),
            new Date(`${to}T00:00:00Z`),
          ),
        `${from} – ${to}`,
      ),
    /** A UTC instant, shown in `timeZone` (the event's) or the browser's. */
    dateTime: (instant: string, timeZone?: string) =>
      safe(
        () =>
          new Intl.DateTimeFormat(locale, {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone,
          }).format(new Date(instant)),
        instant,
      ),
    time: (instant: string, timeZone?: string) =>
      safe(
        () =>
          new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone }).format(
            new Date(instant),
          ),
        instant,
      ),
    number: (n: number) => safe(() => new Intl.NumberFormat(locale).format(n), String(n)),
    percent: (n: number) =>
      safe(
        () =>
          new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(n),
        String(n),
      ),
    bytes: (n: number) => {
      const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;
      let i = 0;
      let v = n;
      while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
      }
      return safe(
        () =>
          new Intl.NumberFormat(locale, {
            style: "unit",
            unit: units[i],
            // Bytes have no short form: "short" reads "802 byte", "long" reads "802 bytes".
            unitDisplay: i ? "short" : "long",
            maximumFractionDigits: i ? 1 : 0,
          }).format(v),
        String(n),
      );
    },
    list: (items: string[]) =>
      safe(
        () => new Intl.ListFormat(locale, { type: "conjunction" }).format(items),
        items.join(", "),
      ),
    relative: (instant: string) => {
      const diff = (Date.parse(instant) - Date.now()) / 1000;
      const abs = Math.abs(diff);
      const [value, unit]: [number, Intl.RelativeTimeFormatUnit] =
        abs < 60
          ? [diff, "second"]
          : abs < 3600
            ? [diff / 60, "minute"]
            : abs < 86400
              ? [diff / 3600, "hour"]
              : [diff / 86400, "day"];
      return safe(
        () =>
          new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(Math.round(value), unit),
        instant,
      );
    },
  };
}
