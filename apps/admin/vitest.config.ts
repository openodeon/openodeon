import react from "@vitejs/plugin-react";
import { adminCatalogs, appCatalogs } from "./catalogs.ts";
import { mapAssets } from "./map-assets.ts";
import { siteAssets } from "./site-assets.ts";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), adminCatalogs(), appCatalogs(), siteAssets(), mapAssets()],
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["./test/setup.ts"],
    // The suite shares CI's runner with every other package's tests, and a test that types into
    // jsdom runs several times slower there than alone.
    testTimeout: 30_000,
  },
});
