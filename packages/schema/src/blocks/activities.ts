import { z } from "zod";
import { slug } from "../common.ts";
import { field, named } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import {
  booleanField,
  headingField,
  itemId,
  optionalLinkField,
  queryField,
  textField,
} from "./shared.ts";

/** The most tag kinds an activities block filters by. */
const ACTIVITY_FILTER_TAG_KINDS_MAX = 5;

/**
 * Activities of the edition: the films, shows or talks, each with its type, when it is on and how
 * many times. A data block whose query resolves to nothing renders nothing, its heading included.
 * The default query is the first fixture's.
 *
 * Visitors find their way through a long programme with a search box and filters, in this order:
 * by type, one per tag kind of `filterByTagKinds` (a section, a genre: each named by its `label`,
 * else the kind's slug read as words), by the festival days of the activities' sessions (by month,
 * past `DAY_CHIPS_MAX` days) and by their places, drawn as every visitor filter is (`filters.ts`).
 *
 * A block whose query keeps its first few (`limit`) is a preview, as a home shows one: no filters
 * and no search, in the apps a row of cards that scrolls sideways (`grid`) or a few rows (`list`),
 * and no promo slot (`isPreviewQuery`). `link` leads to the whole list: "See all" beside the
 * heading.
 */
export const activitiesBlock = defineBlock({
  type: "activities@1",
  label: msg("block.activities.label", "Activities"),
  surfaces: ["web", "app"],
  variants: ["grid", "list"],
  props: z.object({
    heading: headingField(),
    query: queryField("activities", msg("field.activities.query.label", "Activities")),
    filterByTagKinds: field(
      z
        .array(
          named(
            "ActivityTagFilter",
            z.object({
              id: itemId,
              tagKind: field(slug, {
                kind: "slug",
                label: msg("field.activityTagFilter.tagKind.label", "Tag group"),
              }),
              label: textField(
                msg("field.activityTagFilter.label.label", "Filter name"),
                msg(
                  "field.activityTagFilter.label.help",
                  "What visitors see on the filter, e.g. Genre. Empty: the group's name.",
                ),
              ),
            }),
          ),
        )
        .max(ACTIVITY_FILTER_TAG_KINDS_MAX)
        .refine((items) => new Set(items.map((i) => i.id)).size === items.length)
        .optional(),
      {
        kind: "list",
        itemKind: "object",
        label: msg("field.activities.filterByTagKinds.label", "Let visitors filter by tags of"),
        help: msg(
          "field.activities.filterByTagKinds.help",
          "Tag groups, e.g. section or genre. Each one is a filter of its own.",
        ),
      },
    ),
    filterByType: booleanField(
      msg("field.activities.filterByType.label", "Let visitors filter by type"),
    ),
    filterByPlace: booleanField(
      msg("field.activities.filterByPlace.label", "Let visitors filter by place"),
      msg("field.activities.filterByPlace.help", "The places come from the schedule."),
    ),
    filterByDay: booleanField(
      msg("field.activities.filterByDay.label", "Let visitors filter by day"),
      msg("field.activities.filterByDay.help", "The days come from the schedule."),
    ),
    search: booleanField(msg("field.activities.search.label", "Search box")),
    link: optionalLinkField(
      msg("field.activities.link.label", "See all"),
      msg(
        "field.activities.link.help",
        'Where "See all" beside the heading leads: the page or screen with every activity.',
      ),
    ),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "default",
      block: {
        id: "fx-activities-default",
        type: "activities@1",
        props: { query: { source: "activities", sort: "position" } },
      },
    },
    {
      name: "filters",
      block: {
        id: "fx-activities-filters",
        type: "activities@1",
        props: {
          heading: { en: "Programme", fr: "Programme" },
          query: { source: "activities", sort: "title" },
          filterByTagKinds: [
            { id: "genre", tagKind: "genre", label: { en: "Genre", fr: "Genre" } },
          ],
          filterByType: true,
          filterByPlace: true,
          filterByDay: true,
          search: true,
        },
      },
    },
    {
      name: "list",
      block: {
        id: "fx-activities-list",
        type: "activities@1",
        variant: "list",
        props: { query: { source: "activities", sort: "title" } },
      },
    },
    {
      name: "preview",
      block: {
        id: "fx-activities-preview",
        type: "activities@1",
        props: {
          heading: { en: "Shows", fr: "Spectacles" },
          query: { source: "activities", sort: "position", limit: 4 },
          link: { kind: "page", pageId: "9a9e0000-0000-4000-8000-000000000001" },
        },
      },
    },
  ],
});
