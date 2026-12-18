import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The tests run in Bun (`bun --bun vitest`), as the site does. Threads, because vitest's
    // forks pool does not start there.
    pool: "threads",
    // One Postgres for the run (Docker, or ODEON_TEST_PG_URL); the API server runs in-process.
    globalSetup: ["../../packages/db/test/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
