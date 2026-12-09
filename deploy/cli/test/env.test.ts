import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { secretsCheck } from "../src/commands/doctor.ts";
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

  it("keeps the example's other values and comments", () => {
    const text = generateEnv(example);
    const env = parseEnv(text);
    expect(env.get("ODEON_CONFIG_VERSION")).toBe("1");
    expect(env.get("ODEON_PG_OWNER_USER")).toBe("odeon_owner");
    expect(text).toContain("# --- Database");
    expect(env.has("ODEON_IMAGE")).toBe(false);
  });

  it("applies overrides: replaces, uncomments, or appends", () => {
    const env = parseEnv(
      generateEnv(example, {
        ODEON_HTTP_PORT: "43000",
        ODEON_IMAGE: "sha256:" + "a".repeat(64),
        COMPOSE_PROJECT_NAME: "odeon-test",
      }),
    );
    expect(env.get("ODEON_HTTP_PORT")).toBe("43000");
    expect(env.get("ODEON_IMAGE")).toBe("sha256:" + "a".repeat(64));
    expect(env.get("COMPOSE_PROJECT_NAME")).toBe("odeon-test");
  });

  it("rejects a multi-line value", () => {
    expect(() => setEnvValues("A=1\n", { A: "x\ny" })).toThrow(/one line/);
  });

  it("parses quoted values and ignores comments", () => {
    expect(parseEnv("# A=1\nB='two'\nC=\"three\"\n D = 4\n")).toEqual(
      new Map([
        ["B", "two"],
        ["C", "three"],
        ["D", "4"],
      ]),
    );
  });
});

describe("doctor's secrets check", () => {
  const a = "a".repeat(64);
  const b = "b".repeat(64);
  const c = "c".repeat(64);
  const check = (env: Record<string, string>) => secretsCheck(new Map(Object.entries(env)));

  it("passes a generated .env", () => {
    expect(check(Object.fromEntries(parseEnv(generateEnv(example)))).status).toBe("ok");
  });

  it("fails a missing, short or shared secrets key", () => {
    expect(check({ ODEON_AUTH_SECRET: a }).detail).toMatch(/ODEON_SECRETS_KEY is not set/);
    expect(check({ ODEON_AUTH_SECRET: a, ODEON_SECRETS_KEY: "short" }).status).toBe("fail");
    expect(check({ ODEON_AUTH_SECRET: a, ODEON_SECRETS_KEY: a }).detail).toMatch(/same as/);
  });

  it("checks the previous secrets keys", () => {
    const ok = check({ ODEON_AUTH_SECRET: a, ODEON_SECRETS_KEY: b, ODEON_SECRETS_KEY_PREVIOUS: c });
    expect(ok).toMatchObject({ status: "ok", detail: expect.stringMatching(/1 previous/) });
    for (const previous of ["short", b, `${c},${a}`]) {
      expect(
        check({ ODEON_AUTH_SECRET: a, ODEON_SECRETS_KEY: b, ODEON_SECRETS_KEY_PREVIOUS: previous })
          .status,
      ).toBe("fail");
    }
  });
});
