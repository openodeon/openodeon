// packages/schema/vectors/collections.json through the napi binding: what a custom item and an
// activity's fields present as, the same on every binding.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as core from "../index.js";

const doc = JSON.parse(
  readFileSync(
    new URL("../../../packages/schema/vectors/collections.json", import.meta.url),
    "utf8",
  ),
);

test("custom items", () => {
  for (const c of doc.present) {
    const got = JSON.parse(
      core.presentCollectionItem(JSON.stringify(c.schema), JSON.stringify(c.item)),
    );
    assert.deepEqual(got, c.expected, c.name);
  }
});

test("activity fields", () => {
  assert.ok(doc.activityFields.length > 0);
  for (const c of doc.activityFields) {
    const got = JSON.parse(
      core.presentActivityFields(JSON.stringify(c.schema), JSON.stringify(c.data ?? null)),
    );
    assert.deepEqual(got, c.expected, c.name);
  }
  assert.deepEqual(JSON.parse(core.presentActivityFields("null", "null")), []);
  assert.throws(() => core.presentActivityFields("null", "{"));
});
