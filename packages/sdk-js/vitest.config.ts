import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The integration tests run the server's app, which runs in Bun: so do the tests
    // (`bun --bun vitest`). Threads, because vitest's forks pool does not start there.
    pool: "threads",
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
