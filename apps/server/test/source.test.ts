/** The source a native build names (LICENSE-APP-STORE): the release's, or the install's own. */
import { describe, expect, it } from "vitest";
import { sourceOffer } from "../src/source.ts";
import { productVersion } from "../src/mcp/version.ts";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

describe("sourceOffer", () => {
  it("names the install's own source when it sets ODEON_SOURCE_URL", () => {
    const url = "https://git.example.org/fest/openodeon/tree/abc";
    expect(sourceOffer({ ODEON_SOURCE_URL: url }).url).toBe(url);
  });

  it("names the commit of an unreleased build, or the release's tag", () => {
    const offer = sourceOffer({ ODEON_COMMIT: COMMIT });
    if (productVersion() === "0.0.0") {
      expect(offer).toEqual({
        release: COMMIT.slice(0, 12),
        url: `https://github.com/openodeon/openodeon/tree/${COMMIT}`,
      });
    } else {
      expect(offer.url).toBe(`https://github.com/openodeon/openodeon/tree/v${productVersion()}`);
    }
  });
});
