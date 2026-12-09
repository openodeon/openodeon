/**
 * Golden HTML of every app block fixture on the stage of the iPhone app's golden images
 * (`harness.ts`), in English and German:
 * `test/app/golden/<name>.<locale>.html.golden`. A fixture that renders nothing has an empty
 * golden. Update with `vitest -u`, then run the parity check (`parity.test.ts`) on what changed.
 */
import { describe, expect, it } from "vitest";
import { APP_BLOCKS, renderAppBlock } from "../../src/app/index.ts";
import { pretty } from "../harness.ts";
import { appFixtures, stageContext } from "./harness.ts";

const LOCALES = ["en", "de"] as const;

describe("app blocks", () => {
  it("draws every block type of the app surface", () => {
    expect([...new Set(appFixtures().map((f) => f.type))].sort()).toEqual([...APP_BLOCKS]);
  });

  for (const { name, fixture } of appFixtures()) {
    for (const locale of LOCALES) {
      it(`${name} in ${locale}`, async () => {
        const ctx = stageContext([fixture.block], { locale, venue: fixture.venue });
        const html = renderAppBlock(ctx, ctx.screen!.blocks[0]!);
        // Logical properties only.
        expect(html).not.toMatch(
          /style="[^"]*\b(left|right|margin-left|margin-right|padding-left|padding-right)\s*:/,
        );
        await expect(pretty(html)).toMatchFileSnapshot(`golden/${name}.${locale}.html.golden`);
      });
    }
  }
});
