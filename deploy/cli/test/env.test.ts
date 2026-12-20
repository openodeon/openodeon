import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateEnv, parseEnv, SECRET_KEYS, setEnvValues } from "../src/env.ts";

const example = readFileSync(
  join(import.meta.dirname, "..", "..", "compose", ".env.example"),
  "utf8",
);

describe(".env generation", () => {
  it("fills every secret with 64 hex characters, each different", () => {
    const env = parseEnv(generateEnv(example));
    const values = SECRET_KEYS.map((k) => env.get(k));
    for (const v of values) expect(v).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(values).size).toBe(SECRET_KEYS.length);
  });

  it("sets values by replacing, uncommenting or appending, and leaves every other line as it was", () => {
    const before = generateEnv(example);
    const values = {
      ODEON_HTTP_PORT: "43000",
      ODEON_IMAGE: "sha256:" + "a".repeat(64),
      COMPOSE_PROJECT_NAME: "odeon-test",
    };
    const after = setEnvValues(before, values);
    const env = parseEnv(after);
    for (const [k, v] of Object.entries(values)) expect(env.get(k)).toBe(v);
    // What an upgrade rewrites: the secrets and the comments are the same lines as before.
    const kept = (text: string) =>
      text.split("\n").filter((l) => !Object.keys(values).some((k) => l.includes(`${k}=`)));
    expect(kept(after)).toEqual(kept(before));
    for (const k of SECRET_KEYS) expect(env.get(k)).toBe(parseEnv(before).get(k));
  });

  it("rejects a multi-line value", () => {
    expect(() => setEnvValues("A=1\n", { A: "x\ny" })).toThrow(/one line/);
  });
});
