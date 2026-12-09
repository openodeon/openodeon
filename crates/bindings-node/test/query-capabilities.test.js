// The table of filters and sorts per query source (`QUERY_CAPABILITIES` of packages/schema, the
// query widget's choices in the site editor) against what the resolver does: a filter or
// a sort is in the table exactly when it changes a result, and the query vectors give the same
// results when every key outside the table is dropped.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as core from "../index.js";
import {
  QUERY_CAPABILITIES,
  QUERY_FILTER_KEYS,
  QUERY_SORTS,
} from "../../../packages/schema/src/query.ts";
import { QUERY_SOURCES } from "../../../packages/schema/src/entity-list.ts";

const context = JSON.stringify({
  now: "2027-07-10T12:30:00Z",
  timeZone: "Europe/Paris",
  seasons: { se1: { startsOn: "2027-07-10", endsOn: "2027-07-10" } },
});
const resolve = (query, items, ctx = context) =>
  JSON.parse(core.resolveQuery(JSON.stringify(query), JSON.stringify(items), ctx)).map((i) => i.id);
const queryOf = (source, rest) => ({
  source,
  ...(source === "custom" ? { collection: "stands" } : {}),
  ...rest,
});

// `a` matches each filter value below; `b` or `c` does not.
const FILTER = {
  day: "2027-07-10",
  from: "2027-07-10",
  to: "2027-07-10",
  seasonId: "se1",
  placeId: "p1",
  categoryId: "t1",
  participantId: "pa1",
  activityId: "ac1",
  activityTypeId: "at1",
  when: "now",
  tagId: "g1",
  kind: "k1",
  rank: 1,
  data: { x: "1" },
};
const filterItems = [
  {
    id: "a",
    startsAt: "2027-07-10T12:00:00Z",
    endsAt: "2027-07-10T13:00:00Z",
    placeId: "p1",
    categoryId: "t1",
    participants: [{ participantId: "pa1", billing: "headliner" }],
    activityIds: ["ac1"],
    activityTypeId: "at1",
    tagIds: ["g1"],
    kind: "k1",
    rank: 1,
    data: { x: "1" },
  },
  {
    id: "b",
    startsAt: "2027-07-11T12:00:00Z",
    endsAt: "2027-07-11T13:00:00Z",
    placeId: "p2",
    categoryId: "t2",
    participants: [{ participantId: "pa2", billing: "headliner" }],
    activityIds: ["ac2"],
    activityTypeId: "at2",
    tagIds: ["g2"],
    kind: "k2",
    rank: 2,
    data: { x: "2" },
  },
  {
    id: "c",
    startsAt: "2027-07-09T12:00:00Z",
    endsAt: "2027-07-09T13:00:00Z",
    placeId: "p2",
    categoryId: "t2",
    participants: [{ participantId: "pa2", billing: "headliner" }],
    activityIds: ["ac2"],
    activityTypeId: "at2",
    tagIds: ["g2"],
    kind: "k2",
    rank: 2,
    data: { x: "2" },
  },
];

// Each sort orders the two differently from one of the two stored orders: `b` first (`a` is later
// in every key), or for a sort latest first, `a` first.
const named = (name) => ({ title: name, name, sortName: name, question: name });
const sortItems = [
  {
    id: "a",
    ...named("Zed"),
    startsAt: "2027-07-10T15:00:00Z",
    position: 2,
    rank: 2,
    publishedAt: "2027-01-01T00:00:00Z",
    startsOn: "2027-09-01",
  },
  {
    id: "b",
    ...named("Abe"),
    startsAt: "2027-07-10T10:00:00Z",
    position: 1,
    rank: 1,
    publishedAt: "2027-06-01T00:00:00Z",
    startsOn: "2026-09-01",
  },
];

test("a filter is in the table of a source exactly when the resolver applies it", () => {
  for (const source of QUERY_SOURCES) {
    const applied = QUERY_FILTER_KEYS.filter(
      (key) =>
        resolve(queryOf(source, { filter: { [key]: FILTER[key] } }), filterItems).join() !==
        "a,b,c",
    );
    assert.deepEqual(
      [...applied].sort(),
      [...QUERY_CAPABILITIES[source].filters].sort(),
      `${source} filters`,
    );
  }
});

test("a sort is in the table of a source exactly when the resolver applies it", () => {
  for (const source of QUERY_SOURCES) {
    const applied = QUERY_SORTS.filter((sort) =>
      [sortItems, [...sortItems].reverse()].some(
        (items) =>
          resolve(queryOf(source, { sort }), items).join() !== items.map((i) => i.id).join(),
      ),
    );
    assert.deepEqual(
      [...applied].sort(),
      [...QUERY_CAPABILITIES[source].sorts].sort(),
      `${source} sorts`,
    );
  }
});

test("the query vectors hold with every filter and sort outside the table dropped", () => {
  const doc = JSON.parse(
    readFileSync(new URL("../../../packages/schema/vectors/query.json", import.meta.url), "utf8"),
  );
  for (const group of doc.groups) {
    for (const c of group.cases) {
      if (c.expectedError || !QUERY_CAPABILITIES[c.query.source]) continue;
      const caps = QUERY_CAPABILITIES[c.query.source];
      const { filter, sort, ...rest } = c.query;
      const kept = Object.fromEntries(
        Object.entries(filter ?? {}).filter(([k]) => caps.filters.includes(k)),
      );
      const query = {
        ...rest,
        ...(Object.keys(kept).length ? { filter: kept } : {}),
        ...(sort && caps.sorts.includes(sort) ? { sort } : {}),
      };
      const dayStartsAt = c.dayStartsAt ?? group.dayStartsAt;
      const ctx = JSON.stringify({
        now: c.now,
        timeZone: group.timeZone,
        ...(dayStartsAt === undefined ? {} : { dayStartsAt }),
        ...(group.seasons === undefined ? {} : { seasons: group.seasons }),
      });
      assert.deepEqual(resolve(query, group.items, ctx), c.expectedIds, `${group.name}: ${c.name}`);
    }
  }
});
