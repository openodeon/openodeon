import { z } from "zod";
import { slug } from "../common.ts";
import { field, named } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { booleanField, headingField, queryField, textField } from "./shared.ts";

export const SCHEDULE_GROUP_BY = ["day", "place"] as const;
export type ScheduleGroupBy = (typeof SCHEDULE_GROUP_BY)[number];

/** The agenda's sessions per page on the website, without `pageSize`. */
export const AGENDA_PAGE_SIZE = 20;

/**
 * A programme longer than this many festival days gets a compact day picker (previous and next
 * day, and a menu of days by month) instead of one link or chip per day, and a lineup's day filter
 * offers months instead of days.
 */
export const DAY_CHIPS_MAX = 14;

/**
 * Sessions from a data query. The default query is `{ source: "sessions", sort: "start" }`.
 *
 * - `list`: optionally grouped by day (edition time zone) or by place.
 * - `timetable`: one festival day at a time, by place.
 * - `agenda`: by month, then by day, in the query's order (`startDesc` makes an archive), a page of
 *   `pageSize` sessions at a time on the website.
 * - `calendar`: a month grid with the days that have sessions marked, and the picked day's
 *   sessions under it.
 *
 * `filterByTagKind` gives visitors a filter by the tags of a group, named `filterLabel` (else the
 * group's slug read as words, `tagKindLabel`), drawn as every visitor filter is (`filters.ts`);
 * `filterBySeason` gives chips for the event's seasons (a venue's; nothing without seasons).
 */
export const scheduleBlock = defineBlock({
  type: "schedule@1",
  label: msg("block.schedule.label", "Schedule"),
  surfaces: ["web", "app"],
  variants: ["list", "timetable", "agenda", "calendar"],
  props: z.object({
    heading: headingField(),
    query: queryField("sessions", msg("field.schedule.query.label", "Sessions")),
    groupBy: field(named("ScheduleGroupBy", z.enum(SCHEDULE_GROUP_BY)).optional(), {
      kind: "enum",
      label: msg("field.schedule.groupBy.label", "Group by"),
      options: [
        { value: "day", label: msg("enum.ScheduleGroupBy.day", "Day") },
        { value: "place", label: msg("enum.ScheduleGroupBy.place", "Place") },
      ],
    }),
    filterByTagKind: field(slug.optional(), {
      kind: "slug",
      label: msg("field.schedule.filterByTagKind.label", "Let visitors filter by tags of"),
      help: msg("field.schedule.filterByTagKind.help", "A tag group, e.g. genre."),
    }),
    filterLabel: textField(
      msg("field.schedule.filterLabel.label", "Filter name"),
      msg(
        "field.schedule.filterLabel.help",
        "What visitors see on the filter, e.g. Genre. Empty: the group's name.",
      ),
    ),
    filterBySeason: booleanField(
      msg("field.schedule.filterBySeason.label", "Let visitors filter by season"),
    ),
    pageSize: field(z.int().min(5).max(100).optional(), {
      kind: "number",
      label: msg("field.schedule.pageSize.label", "Sessions per page"),
      help: msg("field.schedule.pageSize.help", "On the website. 20 when empty."),
      min: 5,
      max: 100,
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "by-day",
      block: {
        id: "fx-schedule-by-day",
        type: "schedule@1",
        props: { query: { source: "sessions", sort: "start" }, groupBy: "day" },
      },
    },
    {
      name: "one-day-by-place",
      block: {
        id: "fx-schedule-one-day-by-place",
        type: "schedule@1",
        props: {
          query: { source: "sessions", filter: { day: "2027-07-10" }, sort: "start" },
          groupBy: "place",
        },
      },
    },
    {
      name: "up-next",
      block: {
        id: "fx-schedule-up-next",
        type: "schedule@1",
        props: { query: { source: "sessions", filter: { when: "next" }, sort: "start", limit: 3 } },
      },
    },
    {
      name: "timetable",
      block: {
        id: "fx-schedule-timetable",
        type: "schedule@1",
        variant: "timetable",
        props: {
          heading: { en: "Timetable", fr: "Horaires" },
          query: { source: "sessions", sort: "start" },
          groupBy: "day",
        },
        moments: ["before", "during"],
      },
    },
    // A venue's programme over several months (`venue`: the fixture sessions of a venue).
    {
      name: "agenda",
      venue: true,
      block: {
        id: "fx-schedule-agenda",
        type: "schedule@1",
        variant: "agenda",
        props: {
          heading: { en: "Programme", fr: "Programme" },
          query: { source: "sessions", filter: { from: "2027-07-12" }, sort: "start" },
          filterBySeason: true,
          pageSize: 6,
        },
      },
    },
    {
      name: "calendar",
      venue: true,
      block: {
        id: "fx-schedule-calendar",
        type: "schedule@1",
        variant: "calendar",
        props: { query: { source: "sessions", sort: "start" }, filterByTagKind: "genre" },
      },
    },
    {
      name: "archive",
      venue: true,
      block: {
        id: "fx-schedule-archive",
        type: "schedule@1",
        variant: "agenda",
        props: {
          heading: { en: "Past shows", fr: "Spectacles passés" },
          query: { source: "sessions", filter: { when: "past" }, sort: "startDesc" },
        },
      },
    },
    {
      name: "long-timetable",
      venue: true,
      block: {
        id: "fx-schedule-long-timetable",
        type: "schedule@1",
        variant: "timetable",
        props: { query: { source: "sessions", sort: "start" } },
      },
    },
  ],
});
