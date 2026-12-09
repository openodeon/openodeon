import { describe, expect, expectTypeOf, it } from "vitest";
import {
  QUERY_CAPABILITIES,
  QUERY_FILTER_KEYS,
  QUERY_SORTS,
  type DataQueryFilter,
  type QueryFilterKey,
} from "../src/index.ts";

// The table against the resolver is checked where the resolver runs:
// crates/bindings-node/test/query-capabilities.test.js.
describe("the filters and sorts of each query source", () => {
  it("lists every key of a query's filter", () => {
    expectTypeOf<Exclude<keyof DataQueryFilter, QueryFilterKey>>().toEqualTypeOf<never>();
  });

  it("gives every filter key and every sort to at least one source", () => {
    const all = Object.values(QUERY_CAPABILITIES);
    for (const f of QUERY_FILTER_KEYS)
      expect(all.some((c) => (c.filters as readonly string[]).includes(f))).toBe(true);
    for (const s of QUERY_SORTS)
      expect(all.some((c) => (c.sorts as readonly string[]).includes(s))).toBe(true);
  });
});
