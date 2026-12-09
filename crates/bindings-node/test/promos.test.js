// packages/schema/vectors/promos.json through the napi binding, which the website draws with:
// the draw is deterministic from its seed, so every binding must give the same promos.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as core from "../index.js";

const doc = JSON.parse(
  readFileSync(new URL("../../../packages/schema/vectors/promos.json", import.meta.url), "utf8"),
);

const draw = (c, slots, seed) =>
  JSON.parse(core.drawPromos(JSON.stringify(c.items ?? []), JSON.stringify(slots), c.now, seed));

test("promo draws", () => {
  for (const c of doc.draws) assert.deepEqual(draw(c, c.slots, c.seed), c.expected, c.name);
});

test("promo frequencies", () => {
  for (const c of doc.frequencies) {
    const counts = {};
    for (let seed = 0; seed < c.seeds; seed++) {
      const id = draw(c, [c.slot], seed).slots[0][0].promoId;
      counts[id] = (counts[id] ?? 0) + 1;
    }
    assert.deepEqual(counts, c.expected, c.name);
  }
});

test("promo errors", () => {
  for (const c of doc.errors) {
    assert.throws(() => draw(c, c.slots, 0), new RegExp(c.expectedError), c.name);
  }
});
