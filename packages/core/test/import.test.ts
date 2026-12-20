/**
 * Import parsing and mapping without a database: CSV dialects and encodings, ICS times,
 * folding and escapes, date and time reading, row conversion and suggested mappings.
 */
import { describe, expect, it } from "vitest";
import {
  importMappingSchema,
  readCsv,
  readIcs,
  zonedToUtc,
  type ImportMapping,
} from "../src/index.ts";
import { convertRow } from "../src/import/convert.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const csv = (s: string) => readCsv(enc(s), { maxRows: 100 });
const ics = (s: string) => readIcs(enc(s), { maxRows: 100 });

describe("CSV dialects", () => {
  it("keeps delimiters, quotes and line breaks inside quoted fields", () => {
    const t = csv('name;bio\n"Smith; John";"He said ""hi""\nand left"\nAda;x\n');
    expect(t.dialect?.delimiter).toBe(";");
    expect(t.rows[0]!.cells).toEqual({ name: "Smith; John", bio: 'He said "hi"\nand left' });
    expect(t.rows[1]).toMatchObject({ row: 2, line: 4 });
  });
});

describe("dates and times", () => {
  it("converts wall-clock times across daylight saving changes", () => {
    const at = (s: string) => new Date(s).getTime();
    expect(zonedToUtc({ y: 2027, m: 7, d: 9 }, { h: 21, mi: 0, s: 0 }, "Europe/Paris")).toBe(
      at("2027-07-09T19:00:00Z"),
    );
    expect(zonedToUtc({ y: 2027, m: 1, d: 9 }, { h: 21, mi: 0, s: 0 }, "Europe/Paris")).toBe(
      at("2027-01-09T20:00:00Z"),
    );
    // 02:30 does not exist on 28 March 2027 in Paris: it moves forward an hour.
    expect(zonedToUtc({ y: 2027, m: 3, d: 28 }, { h: 2, mi: 30, s: 0 }, "Europe/Paris")).toBe(
      at("2027-03-28T01:30:00Z"),
    );
    // 02:30 happens twice on 31 October 2027: the first one.
    expect(zonedToUtc({ y: 2027, m: 10, d: 31 }, { h: 2, mi: 30, s: 0 }, "Europe/Paris")).toBe(
      at("2027-10-31T00:30:00Z"),
    );
  });
});

const CAL = (body: string, extra = "") =>
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//EN\r\n${extra}${body}END:VCALENDAR\r\n`;
const EV = (lines: string) => `BEGIN:VEVENT\r\n${lines}END:VEVENT\r\n`;

describe("ICS", () => {
  it("reads UTC, TZID, floating and all-day times", () => {
    const t = ics(
      CAL(
        EV("UID:a\r\nDTSTART:20270709T190000Z\r\nDTEND:20270709T200000Z\r\nSUMMARY:UTC\r\n") +
          EV(
            'UID:b\r\nDTSTART;TZID=Europe/Paris:20270709T210000\r\nDTEND;TZID="Europe/Paris":20270709T220000\r\n',
          ) +
          EV("UID:c\r\nDTSTART:20270709T210000\r\nDURATION:PT1H30M\r\n") +
          EV("UID:d\r\nDTSTART;VALUE=DATE:20270710\r\nDTEND;VALUE=DATE:20270711\r\n") +
          EV("UID:e\r\nDTSTART;TZID=/mozilla.org/20050126_1/America/New_York:20270709T150000\r\n"),
      ),
    );
    expect(t.rows.map((r) => [r.cells.DTSTART, r.cells.DTEND])).toEqual([
      ["2027-07-09T19:00:00Z", "2027-07-09T20:00:00Z"],
      ["2027-07-09T19:00:00Z", "2027-07-09T20:00:00Z"],
      ["2027-07-09T21:00:00", "2027-07-09T22:30:00"],
      ["2027-07-10", undefined],
      ["2027-07-09T19:00:00Z", undefined],
    ]);
  });
});

const event = { timeZone: "Europe/Paris", defaultLocale: "en", dayStartsAt: "06:00" };
const mapping = (m: Record<string, unknown>): ImportMapping => importMappingSchema.parse(m);

describe("row conversion", () => {
  it("joins a date and times, with an end after midnight on the next day", () => {
    const m = mapping({
      target: "sessions",
      dateFormat: "dmy",
      fields: {
        label: [{ column: "Title" }, { column: "Titre", locale: "fr" }],
        date: { column: "Date" },
        startTime: { column: "Start" },
        endTime: { column: "End" },
      },
    });
    const r = convertRow(
      m,
      {
        row: 1,
        line: 2,
        cells: { Title: "Night", Titre: "Nuit", Date: "09/07/2027", Start: "23:00", End: "01:00" },
      },
      event,
    );
    expect(r.errors).toEqual([]);
    expect(r.values).toEqual({
      label: { en: "Night", fr: "Nuit" },
      startsAt: "2027-07-09T21:00:00Z",
      endsAt: "2027-07-09T23:00:00Z",
    });
    // A festival day: 02:00 on Friday's line is Saturday night.
    const f = convertRow(
      { ...m, festivalDay: true },
      { row: 1, line: 2, cells: { Title: "Late", Date: "09/07/2027", Start: "02:00" } },
      event,
    );
    expect(f.values.startsAt).toBe("2027-07-10T00:00:00Z");
  });
});
