import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a real server and Postgres (e2e/stack.ts), or against a running install
 * when ADMIN_E2E_BASE_URL is set (the Compose test runs e2e/smoke.spec.ts that way). Build the admin
 * first: the server serves apps/admin/dist at /admin.
 */
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1280, height: 860 },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 860 } },
    },
    // The site editor's sandboxed preview frame relies on how each engine treats an opaque
    // origin: that one spec runs in the other two engines as well.
    {
      name: "firefox",
      testMatch: /site-frame\.spec\.ts/,
      use: {
        ...devices["Desktop Firefox"],
        viewport: { width: 1280, height: 860 },
        // Where Firefox does not start (a macOS it does not support yet), a browser server of the
        // Playwright image runs it: `playwright run-server` in mcr.microsoft.com/playwright.
        ...(process.env.ADMIN_E2E_FIREFOX_WS
          ? {
              connectOptions: {
                wsEndpoint: process.env.ADMIN_E2E_FIREFOX_WS,
                exposeNetwork: "<loopback>",
              },
            }
          : {}),
      },
    },
    {
      name: "webkit",
      testMatch: /site-frame\.spec\.ts/,
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 860 } },
    },
  ],
});
