import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // ci runs every package's tests side by side on four cores, where a test takes many times
    // what it takes alone: vitest's five seconds are too few there.
    testTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: {
          name: "renderer",
          include: ["test/**/*.test.{ts,tsx}"],
          // The renderer is pure: its test files share one copy of the modules and of the
          // fixtures, which a file of its own would load again.
          isolate: false,
        },
      },
      {
        extends: true,
        // The runtime keeps state per document, so each file has a window of its own.
        test: { name: "client", include: ["client/test/**/*.test.ts"] },
      },
    ],
  },
});
