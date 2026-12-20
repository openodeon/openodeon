import { adminCatalogs, appCatalogs } from "./catalogs.ts";
import { mapAssets } from "./map-assets.ts";
import { siteAssets } from "./site-assets.ts";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [adminCatalogs(), appCatalogs(), siteAssets(), mapAssets()],
  test: {
    // Node: the tests are of functions and stores. The one test of a hook asks for jsdom itself.
    environment: "node",
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
