import { defineConfig } from "vitest/config";

// ci runs every package's tests side by side on four cores, where a test takes many times what
// it takes alone: vitest's five seconds are too few there.
//
// The tests run in Bun (`bun --bun vitest`), as the server that uses this package does. Threads,
// because vitest's forks pool does not start there.
export default defineConfig({ test: { pool: "threads", testTimeout: 30_000 } });
