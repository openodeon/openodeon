/**
 * Import parsing and mapping without a database: CSV dialects and encodings, ICS times,
 * folding and escapes, date and time reading, row conversion and suggested mappings.
 */
import { describe, expect, it } from "vitest";
import {
  importMappingSchema,
  mappingProblems,
  parseDate,
  parseDateTime,
  parseTime,
  readCsv,
  readIcs,
  suggestMapping,
  ServiceError,
  zonedToUtc,
  type ImportMapping,
} from "../src/index.ts";
import { convertRow } from "../src/import/convert.ts";
import { rowRecords } from "../src/import/items.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const csv = (s: string) => readCsv(enc(s), { maxRows: 100 });
const ics = (s: string) => readIcs(enc(s), { maxRows: 100 });
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    if (err instanceof ServiceError) return err.code;
    throw err;
  }
  return null;
};

describe("CSV dialects", () => {
  it("sniffs comma, semicolon, tab and pipe", () => {
    for (const d of [",", ";", "\t", "|"]) {
      const t = csv(`name${d}stage${d}day\nAda${d}Main${d}2027-07-09\nBob${d}Club${d}2027-07-10\n`);
      expect(t.dialect?.delimiter).toBe(d);
      expect(t.columns).toEqual(["name", "stage", "day"]);
      expect(t.rows[1]!.cells).toEqual({ name: "Bob", stage: "Club", day: "2027-07-10" });
    }
  });

  it("keeps delimiters, quotes and line breaks inside quoted fields", () => {
    const t = csv('name;bio\n"Smith; John";"He said ""hi""\nand left"\nAda;x\n');
    expect(t.dialect?.delimiter).toBe(";");
    expect(t.rows[0]!.cells).toEqual({ name: "Smith; John", bio: 'He said "hi"\nand left' });
    expect(t.rows[1]).toMatchObject({ row: 2, line: 4 });
  });

  it("reads single quotes when the file uses them", () => {
    const t = csv("name,city\n'Ada, Countess',London\n'Bob',Paris\n");
    expect(t.dialect?.quote).toBe("'");
    expect(t.rows[0]!.cells.name).toBe("Ada, Countess");
  });

  it("strips a UTF-8 byte order mark and notes it, with CRLF line breaks", () => {
    const t = readCsv(
      new Uint8Array([0xef, 0xbb, 0xbf, ...enc("name,kind\r\nÉlodie,person\r\n")]),
      {
        maxRows: 10,
      },
    );
    expect(t.dialect).toMatchObject({ bom: true, lineBreak: "crlf", encoding: "utf-8" });
    expect(t.columns).toEqual(["name", "kind"]);
    expect(t.rows[0]!.cells.name).toBe("Élodie");
  });

  it("refuses other encodings with a code", () => {
    // "Élodie" in Windows-1252.
    expect(
      codeOf(() => readCsv(new Uint8Array([0x6e, 0x0a, 0xc9, 0x6c, 0x6f]), { maxRows: 9 })),
    ).toBe("invalid_encoding");
    expect(codeOf(() => readCsv(new Uint8Array([0xff, 0xfe, 0x6e, 0x00]), { maxRows: 9 }))).toBe(
      "encoding_utf16",
    );
    expect(codeOf(() => csv("  \n"))).toBe("empty_file");
    expect(codeOf(() => csv('a,b\n"open,2\n'))).toBe("invalid_csv");
    expect(codeOf(() => readCsv(enc("a\n1\n2\n3\n"), { maxRows: 2 }))).toBe("too_many_rows");
  });

  it("names blank and repeated headers, skips empty rows, tolerates short rows", () => {
    const t = csv("name,,name\nA,b,c\n,,\nD\n");
    expect(t.columns).toEqual(["name", "column 2", "name (2)"]);
    expect(t.rows.map((r) => r.cells)).toEqual([
      { name: "A", "column 2": "b", "name (2)": "c" },
      { name: "D" },
    ]);
  });
});

describe("dates and times", () => {
  it("reads dates in the given order", () => {
    expect(parseDate("2027-07-09", "dmy")).toEqual({ y: 2027, m: 7, d: 9 });
    expect(parseDate("09/07/2027", "dmy")).toEqual({ y: 2027, m: 7, d: 9 });
    expect(parseDate("07/09/2027", "mdy")).toEqual({ y: 2027, m: 7, d: 9 });
    expect(parseDate("9.7.27", "dmy")).toEqual({ y: 2027, m: 7, d: 9 });
    expect(parseDate("31/02/2027", "dmy")).toBeNull();
  });

  it("reads times", () => {
    expect(parseTime("21:00")).toEqual({ h: 21, mi: 0, s: 0 });
    expect(parseTime("21h30")).toEqual({ h: 21, mi: 30, s: 0 });
    expect(parseTime("9pm")).toEqual({ h: 21, mi: 0, s: 0 });
    expect(parseTime("12:15 am")).toEqual({ h: 0, mi: 15, s: 0 });
    expect(parseTime("25:00")).toBeNull();
    expect(parseTime("21")).toBeNull();
  });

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

  it("reads date-times with offsets, local ones and dates alone", () => {
    expect(parseDateTime("2027-07-09T21:00:00+02:00", "ymd")).toEqual({
      kind: "instant",
      ms: Date.parse("2027-07-09T19:00:00Z"),
    });
    expect(parseDateTime("09/07/2027 21:00", "dmy")).toMatchObject({ kind: "local" });
    expect(parseDateTime("2027-07-09", "ymd")).toMatchObject({ kind: "date" });
    expect(parseDateTime("tomorrow", "ymd")).toBeNull();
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

  it("uses a VTIMEZONE's X-LIC-LOCATION, and reports unknown zones on the row", () => {
    const tz =
      "BEGIN:VTIMEZONE\r\nTZID:W. Europe Standard Time\r\nX-LIC-LOCATION:Europe/Berlin\r\nEND:VTIMEZONE\r\n";
    const t = ics(
      CAL(
        EV("UID:a\r\nDTSTART;TZID=W. Europe Standard Time:20270709T210000\r\n") +
          EV("UID:b\r\nDTSTART;TZID=Mars/Olympus:20270709T210000\r\n"),
        tz,
      ),
    );
    expect(t.rows[0]!.cells.DTSTART).toBe("2027-07-09T19:00:00Z");
    expect(t.rows[1]!.problems).toEqual([{ column: "DTSTART", code: "unknown_time_zone" }]);
  });

  it("unfolds lines and unescapes text", () => {
    const t = ics(
      CAL(
        EV(
          "UID:x\r\nSUMMARY:Long\r\n  title\r\nDESCRIPTION:One\\, two\\; three\\nfour \\\\ five\r\nCATEGORIES:Rock,Pop\\, Indie\r\nCATEGORIES:Jazz\r\nLOCATION:Main Stage\r\nURL:https://example.test/x\r\nRRULE:FREQ=DAILY\r\n",
        ),
      ),
    );
    expect(t.rows[0]!.cells).toEqual({
      UID: "x",
      SUMMARY: "Long title",
      DESCRIPTION: "One, two; three\nfour \\ five",
      CATEGORIES: ["Rock", "Pop, Indie", "Jazz"],
      LOCATION: "Main Stage",
      URL: "https://example.test/x",
    });
    expect(t.rows[0]!.warnings).toEqual([{ column: "DTSTART", code: "recurrence_ignored" }]);
  });

  it("ignores components other than VEVENT and refuses non-calendars", () => {
    const t = ics(
      CAL(
        EV("UID:a\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\n") +
          "BEGIN:VTODO\r\nUID:t\r\nEND:VTODO\r\n",
      ),
    );
    expect(t.rows).toHaveLength(1);
    expect(codeOf(() => ics("name,stage\n"))).toBe("invalid_ics");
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

  it("joins the doors time to the date, the day before for doors after a start past midnight", () => {
    const m = mapping({
      target: "sessions",
      dateFormat: "dmy",
      fields: {
        label: { column: "Title" },
        date: { column: "Date" },
        startTime: { column: "Start" },
        doorsTime: { column: "Doors" },
        priceMin: { column: "Price" },
        currency: { constant: "EUR" },
        minimumAge: { column: "Age" },
      },
    });
    const row = (cells: Record<string, string>) =>
      convertRow(
        m,
        { row: 1, line: 2, cells: { Title: "Show", Date: "09/07/2027", ...cells } },
        event,
      );
    const r = row({ Start: "20:00", Doors: "19:00", Price: "25,5", Age: "18" });
    expect(r.errors).toEqual([]);
    expect(r.values).toMatchObject({
      startsAt: "2027-07-09T18:00:00Z",
      doorsAt: "2027-07-09T17:00:00Z",
      priceMin: 25.5,
      currency: "EUR",
      minimumAge: 18,
    });
    expect(row({ Start: "00:30", Doors: "23:30" }).values.doorsAt).toBe("2027-07-08T21:30:00Z");
    expect(row({ Start: "20:00", Doors: "19:00", Age: "18.5" }).errors).toMatchObject([
      { code: "invalid_number" },
    ]);
  });

  it("gives a date-only start a day and no time, and reports bad values by column", () => {
    const m = mapping({
      target: "sessions",
      fields: {
        availability: { column: "Tickets", values: { "Sold out": "soldOut" } },
        startsAt: { column: "Start" },
        endsAt: { column: "End" },
      },
    });
    const ok = convertRow(
      m,
      { row: 1, line: 2, cells: { Tickets: "sold out", Start: "2027-07-09", End: "2027-07-10" } },
      event,
    );
    expect(ok.values).toEqual({ availability: "soldOut", day: "2027-07-09" });
    const bad = convertRow(
      m,
      { row: 2, line: 3, cells: { Tickets: "Party", Start: "soon" } },
      event,
    );
    expect(bad.errors).toEqual([
      { code: "invalid_enum", field: "availability", column: "Tickets" },
      { code: "invalid_datetime", field: "startsAt", column: "Start" },
    ]);
  });

  it("collects relations, links and details", () => {
    const m = mapping({
      target: "sessions",
      key: { column: "id" },
      fields: {
        activityIds: { column: "Films", separator: "," },
        participants: [
          { column: "Speakers", separator: "/", create: true },
          { column: "Guest", billing: "support" },
        ],
        tagIds: [{ column: "Genre", kind: "genre", separator: "," }],
        links: [{ column: "Site" }, { column: "Video", linkKind: "video" }],
      },
    });
    const r = convertRow(
      m,
      {
        row: 1,
        line: 2,
        cells: {
          id: "s1",
          Films: "f1, f2",
          Speakers: "Ada / Bob / Ada",
          Guest: "Cy",
          Genre: "Rock, Jazz",
          Site: "example.test",
          Video: "https://v.test/1",
          Level: "Beginner",
        },
      },
      event,
    );
    expect(r.ref).toBe("s1");
    expect(r.relations).toMatchObject([
      { field: "activityIds", values: ["f1", "f2"], match: "key" },
      {
        field: "participants",
        values: ["Ada", "Bob"],
        create: true,
        match: "name",
        item: { field: "participantId", option: "billing" },
      },
      {
        field: "participants",
        values: ["Cy"],
        item: { field: "participantId", option: "billing", value: "support" },
      },
      { field: "tagIds", values: ["Rock", "Jazz"], kind: "genre" },
    ]);
    expect(r.values.links).toEqual({
      en: [
        { kind: "website", url: "https://example.test" },
        { kind: "video", url: "https://v.test/1" },
      ],
    });
    const p = convertRow(
      mapping({ target: "participants", fields: { details: { column: "Level" } } }),
      { row: 1, line: 2, cells: { Level: "Beginner" } },
      event,
    );
    expect(p.values.details).toEqual({ en: [{ label: "Level", value: "Beginner" }] });
  });

  it("reads an activity's participants with their role, and no JSON field", () => {
    const m = mapping({
      target: "activities",
      key: { column: "id" },
      fields: {
        title: { column: "Title" },
        durationMinutes: { column: "Minutes" },
        activityTypeId: { column: "Type" },
        participants: [
          { column: "Director", role: "director", create: true },
          { column: "Cast", role: "cast", separator: ";" },
        ],
      },
    });
    const r = convertRow(
      m,
      {
        row: 1,
        line: 2,
        cells: {
          id: "f1",
          Title: "Cléo",
          Minutes: "90",
          Type: "Film",
          Director: "Agnès",
          Cast: "A; B",
        },
      },
      event,
    );
    expect(r.errors).toEqual([]);
    expect(r.values).toEqual({ title: { en: "Cléo" }, durationMinutes: 90 });
    expect(r.relations).toMatchObject([
      { field: "activityTypeId", values: ["Film"], match: "name" },
      { field: "participants", values: ["Agnès"], item: { option: "role", value: "director" } },
      { field: "participants", values: ["A", "B"], item: { option: "role", value: "cast" } },
    ]);
    expect(
      mappingProblems(
        mapping({
          target: "activities",
          fields: {
            title: { column: "Title" },
            data: { column: "Title" },
            participants: { column: "Cast", billing: "support" },
            tagIds: { column: "Title", kind: "genre", match: "key" },
          },
        }),
        { columns: ["Title", "Cast"], enabledLocales: ["en"], hasEdition: false },
      ),
    ).toEqual([
      { code: "unknown_field", field: "data" },
      { code: "option_not_allowed", field: "participants" },
      { code: "match_by_key_not_allowed", field: "tagIds" },
    ]);
  });
});

describe("mappings", () => {
  const table = csv(
    "ID,Name,Name (fr),Bio,Website,Genre,Stage,Date,Start,End\n1,Ada,Ada FR,b,x.test,Rock,Main,09/07/2027,21:00,22:00\n",
  );

  it("suggests fields from column names, locales and values", () => {
    const s = suggestMapping("sessions", table, {
      defaultLocale: "en",
      enabledLocales: ["en", "fr"],
    });
    expect(s.key).toEqual({ column: "ID" });
    expect(s.dateFormat).toBe("dmy");
    expect(s.fields).toMatchObject({
      date: { column: "Date" },
      startTime: { column: "Start" },
      endTime: { column: "End" },
      placeId: { column: "Stage", create: true },
      tagIds: { column: "Genre", kind: "genre" },
      links: { column: "Website", linkKind: "website" },
    });
    expect(s.fields).not.toHaveProperty("kind");
    const p = suggestMapping("participants", table, {
      defaultLocale: "en",
      enabledLocales: ["en", "fr"],
    });
    expect(p.fields.name).toEqual([{ column: "Name" }, { column: "Name (fr)", locale: "fr" }]);
    expect(p.fields.bio).toEqual({ column: "Bio" });
    expect(
      mappingProblems(p, {
        columns: table.columns,
        enabledLocales: ["en", "fr"],
        hasEdition: false,
      }),
    ).toEqual([]);
  });

  it("reports problems with codes", () => {
    const m = mapping({
      target: "places",
      key: { column: "nope" },
      fields: {
        name: { column: "Name", locale: "de" },
        color: { column: "Name" },
        latitude: { column: "Name", locale: "fr" },
        tagIds: { column: "Genre" },
      },
    });
    expect(
      mappingProblems(m, {
        columns: table.columns,
        enabledLocales: ["en", "fr"],
        hasEdition: false,
      }),
    ).toEqual([
      { code: "unknown_column", field: "key", column: "nope" },
      { code: "locale_not_enabled", field: "name", column: "Name" },
      { code: "unknown_field", field: "color" },
      { code: "locale_not_allowed", field: "latitude" },
      { code: "tag_kind_required", field: "tagIds", column: "Genre" },
      { code: "required_field_unmapped", field: "kind" },
    ]);
  });
});

describe("import items", () => {
  it("records a row's item, then the related items it created, in order", () => {
    expect(
      rowRecords("sessions", {
        row: 3,
        result: "create",
        id: "00000000-0000-4000-8000-000000000001",
        ref: "s3",
        made: [
          {
            resource: "places",
            name: "Main",
            kind: "stage",
            id: "00000000-0000-4000-8000-00000000000a",
          },
          {
            resource: "tags",
            name: "Rock",
            kind: "genre",
            id: "00000000-0000-4000-8000-00000000000b",
          },
        ],
      }),
    ).toEqual([
      {
        row_number: 3,
        seq: 0,
        kind: "row",
        outcome: "created",
        entity_type: "session",
        entity_id: "00000000-0000-4000-8000-000000000001",
        ref: "s3",
        errors: null,
      },
      {
        row_number: 3,
        seq: 1,
        kind: "related",
        outcome: "created",
        entity_type: "place",
        entity_id: "00000000-0000-4000-8000-00000000000a",
        ref: null,
        errors: null,
      },
      {
        row_number: 3,
        seq: 2,
        kind: "related",
        outcome: "created",
        entity_type: "tag",
        entity_id: "00000000-0000-4000-8000-00000000000b",
        ref: null,
        errors: null,
      },
    ]);
  });

  it("records a failed row with its codes and no item", () => {
    expect(
      rowRecords("participants", {
        row: 7,
        result: "error",
        errors: [{ code: "reference_not_found", field: "tagIds", column: "Genre" }],
        made: [],
      }),
    ).toEqual([
      {
        row_number: 7,
        seq: 0,
        kind: "row",
        outcome: "failed",
        entity_type: "participant",
        entity_id: null,
        ref: null,
        errors: {
          version: 1,
          items: [{ code: "reference_not_found", field: "tagIds", column: "Genre" }],
        },
      },
    ]);
  });
});
