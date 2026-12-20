// The wasm binding loads and answers: the lifecycle vectors, which resolve times in the bundled
// time-zone data, what a wasm build is likeliest to get wrong. crates/core/tests/vectors.rs runs
// every vector.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as core from "../node.js";

const vectors = (name) =>
  JSON.parse(
    readFileSync(new URL(`../../../packages/schema/vectors/${name}`, import.meta.url), "utf8"),
  );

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
