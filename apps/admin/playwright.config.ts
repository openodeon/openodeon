import { defineConfig, devices } from "@playwright/test";
import { CHAIN } from "./e2e/stack.ts";

/**
 * End-to-end tests against real servers and Postgres (e2e/stack.ts), or against a running install
 * when ADMIN_E2E_BASE_URL is set (the Compose test runs e2e/smoke.spec.ts that way). Build the admin
 * first: the server serves apps/admin/dist at /admin.
 *
 * Spec files run side by side, each worker on an install of its own; the tests of a file run in
 * order. The files of CHAIN build on each other's data: each is a project that depends on the one
 * before, so `playwright test pseudo` runs the three it reads from first, and they share an install.
 */
const chromium = { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 860 } };

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  // Half the processors, Playwright's own choice, where the installs are this run's, and three
  // on ci's four, where two would leave them idle while a page loads; one worker on an install
  // that is already running, whose sign-in codes two workers would mix up.
  workers: process.env.ADMIN_E2E_BASE_URL ? 1 : process.env.CI ? 3 : undefined,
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
      testIgnore: CHAIN.map((name) => `**/${name}.spec.ts`),
      use: chromium,
    },
    ...CHAIN.map((name, i) => ({
      name,
      testMatch: `**/${name}.spec.ts`,
      dependencies: CHAIN.slice(i - 1, i),
      use: chromium,
    })),
    // The site editor's sandboxed preview frame relies on how each engine treats an opaque
    // origin: that one spec runs in WebKit as well.
    {
      name: "webkit",
      testMatch: /site-frame\.spec\.ts/,
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 860 } },
    },
  ],
});
