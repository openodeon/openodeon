// The inputs of packages/schema/vectors/promos.json are what clients hand the Rust core's draw:
// items as the promos feed serves them and a promo@1 block's promoIds. The core and every binding
// run the vectors themselves; this keeps their inputs true to the schema.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROMO_SLOTS, promoItemSchema } from "../src/index.ts";

interface Draw {
  name: string;
  items: unknown[];
  slots: { slot: string; promoIds?: string[] }[];
}

const doc = JSON.parse(
  readFileSync(new URL("../vectors/promos.json", import.meta.url), "utf8"),
) as { draws: Draw[]; frequencies: { name: string; items: unknown[] }[] };

describe("promo vectors", () => {
  it.each([...doc.draws, ...doc.frequencies].map((c) => [c.name, c] as const))(
    "%s: its items are feed items",
    (_, c) => {
      for (const item of c.items) expect(promoItemSchema.safeParse(item).error).toBeUndefined();
    },
  );

  it("draw for slots the schema has", () => {
    const slots = new Set(doc.draws.flatMap((c) => c.slots.map((s) => s.slot)));
    expect([...slots].every((s) => (PROMO_SLOTS as readonly string[]).includes(s))).toBe(true);
    expect(slots).toEqual(new Set(PROMO_SLOTS));
  });
});
