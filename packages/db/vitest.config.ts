import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The tests run in Bun (`bun --bun vitest`), as the server that uses this package does.
    // Threads, because vitest's forks pool does not start there.
    pool: "threads",
    globalSetup: ["./test/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
