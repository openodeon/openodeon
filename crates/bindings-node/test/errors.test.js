// A core error crosses the napi binding as a thrown Error carrying the core's message.
// crates/core/tests/vectors.rs runs the shared vectors.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as core from "../index.js";

test("a core error is thrown with its message", () => {
  assert.throws(() => core.resolveQuery("{}", "[]", "{}"), /invalid context/);
});
