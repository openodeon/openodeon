import { describe, expect, it } from "vitest";
import { liveness } from "../src/ready.ts";

describe("liveness", () => {
  it("stays live while the database is away after it was ready", async () => {
    let code: string | null = null;
    const live = liveness(async () => code);
    expect(await live()).toBeNull();
    code = "database_unavailable";
    expect(await live()).toBeNull();
  });
});
