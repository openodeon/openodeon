import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The tests run in Bun (`bun --bun vitest`), as the site does. Threads, because vitest's
    // forks pool does not start there.
    pool: "threads",
    testTimeout: 30_000,
  },
});
