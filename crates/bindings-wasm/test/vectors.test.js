// The query and lifecycle vectors through the wasm binding: both resolve times in the bundled
// time-zone data, which is what a wasm build is likeliest to get wrong. The promo vectors too,
// which the admin's preview draws with. crates/core/tests/vectors.rs runs the rest.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as core from "../node.js";

const vectors = (name) =>
  JSON.parse(
    readFileSync(new URL(`../../../packages/schema/vectors/${name}`, import.meta.url), "utf8"),
  );

// `{ now, timeZone, dayStartsAt?, seasons? }`: dayStartsAt from the case, else the group, else left
// out; seasons from the group.
const context = (group, c) => {
  const dayStartsAt = c.dayStartsAt ?? group.dayStartsAt;
  return JSON.stringify({
    now: c.now,
    timeZone: group.timeZone,
    ...(dayStartsAt === undefined ? {} : { dayStartsAt }),
    ...(group.seasons === undefined ? {} : { seasons: group.seasons }),
  });
};

test("query vectors", () => {
  for (const group of vectors("query.json").groups) {
    const items = JSON.stringify(group.items);
    for (const c of group.cases) {
      const ctx = context(group, c);
      const run = () => JSON.parse(core.resolveQuery(JSON.stringify(c.query), items, ctx));
      if (c.expectedError) {
        assert.throws(run, /invalid context/, c.name);
      } else {
        assert.deepEqual(
          run().map((i) => i.id),
          c.expectedIds,
          c.name,
        );
      }
    }
  }
});

test("lifecycle vectors", () => {
  for (const c of vectors("lifecycle.json").cases) {
    const run = () => JSON.parse(core.moment(JSON.stringify(c.event), c.now));
    if (c.expectedError) {
      assert.throws(run, /invalid context/, c.name);
    } else {
      assert.deepEqual(run(), c.expected, c.name);
    }
  }
});

test("promo vectors", () => {
  const doc = vectors("promos.json");
  const draw = (c, slots, seed) =>
    JSON.parse(core.drawPromos(JSON.stringify(c.items ?? []), JSON.stringify(slots), c.now, seed));
  for (const c of doc.draws) assert.deepEqual(draw(c, c.slots, c.seed), c.expected, c.name);
  for (const c of doc.frequencies) {
    const counts = {};
    for (let seed = 0; seed < c.seeds; seed++) {
      const id = draw(c, [c.slot], seed).slots[0][0].promoId;
      counts[id] = (counts[id] ?? 0) + 1;
    }
    assert.deepEqual(counts, c.expected, c.name);
  }
  for (const c of doc.errors) {
    assert.throws(() => draw(c, c.slots, 0), new RegExp(c.expectedError), c.name);
  }
});
