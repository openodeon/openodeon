import { defineConfig } from "vitest/config";

// ci runs every package's tests side by side on four cores, where a test takes many times what
// it takes alone: vitest's five seconds are too few there.
export default defineConfig({ test: { testTimeout: 30_000 } });
