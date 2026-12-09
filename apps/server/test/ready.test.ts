import { describe, expect, it } from "vitest";
import type { WorkerState } from "../src/jobs/worker.ts";
import { liveness } from "../src/ready.ts";

describe("liveness", () => {
  it("is not live until the process has been ready once", async () => {
    let code: string | null = "migrations_pending";
    const live = liveness(async () => code);
    expect(await live()).toBe("migrations_pending");
    code = null;
    expect(await live()).toBeNull();
  });

  it("stays live while the database is away after it was ready", async () => {
    let code: string | null = null;
    const live = liveness(async () => code);
    expect(await live()).toBeNull();
    code = "database_unavailable";
    expect(await live()).toBeNull();
  });

  it("is not live once the worker has stopped", async () => {
    let state: WorkerState = "running";
    const live = liveness(
      async () => null,
      () => state,
    );
    expect(await live()).toBeNull();
    state = "stopped";
    expect(await live()).toBe("jobs_worker_stopped");
  });
});
