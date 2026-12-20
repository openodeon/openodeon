import { defineConfig, devices } from "@playwright/test";
import { SESSION } from "./e2e/helpers.ts";

/**
 * The journeys an organizer would notice broken, in a browser against a real server and Postgres
 * (e2e/stack.ts), or against a running install when ADMIN_E2E_BASE_URL is set (the Compose test
 * runs e2e/smoke.spec.ts that way). Build the admin first: the server serves apps/admin/dist at
 * /admin.
 *
 * The run has one install. smoke.spec.ts signs in through the form and keeps the session; the
 * other specs start signed in from it, each in an event of its own, side by side.
 */
const viewport = { width: 1280, height: 860 };

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  workers: process.env.CI ? 3 : undefined,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: { trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    {
      name: "smoke",
      testMatch: /smoke\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport },
    },
    {
      name: "chromium",
      testIgnore: /(smoke|site-frame)\.spec\.ts/,
      dependencies: ["smoke"],
      use: { ...devices["Desktop Chrome"], viewport, storageState: SESSION },
    },
    // The site editor's sandboxed preview frame relies on how each engine treats an opaque
    // origin: that one spec runs in WebKit.
    {
      name: "webkit",
      testMatch: /site-frame\.spec\.ts/,
      dependencies: ["smoke"],
      use: { ...devices["Desktop Safari"], viewport, storageState: SESSION },
    },
  ],
});
