// The data sets against the management API's own input schemas, without a server: every body the
// seed would send is a valid create body, every reference names something written before it, and
// the website is made of what the festival has.
import { expect, it } from "vitest";
import { build } from "../src/build.ts";
import { DATASETS } from "../src/datasets/index.ts";
import { check, checkSite } from "./check.ts";

const NOW = new Date("2026-11-11T12:00:00Z");

it("every festival builds valid create bodies and a website, before, during and after it", () => {
  const slugs = Object.keys(DATASETS);
  expect(slugs.length).toBeGreaterThan(0);
  for (const slug of slugs) {
    for (const when of ["upcoming", "live", "past"] as const) {
      const b = build(DATASETS[slug]!(), when, NOW);
      check(b);
      checkSite(b);
    }
  }
});
