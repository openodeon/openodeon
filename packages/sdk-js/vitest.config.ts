import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["test/*.test.ts"] } },
      {
        // The real server app on Postgres 17 (testcontainers; needs Docker, or ODEON_TEST_PG_URL).
        test: {
          name: "integration",
          include: ["test/integration/*.test.ts"],
          globalSetup: ["../db/test/global-setup.ts"],
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
