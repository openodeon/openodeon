import { describe, expect, it } from "vitest";
import { createKeyring, secretsKeyIds } from "../../../packages/core/src/keyring.ts";
import { installSecretsKeyIds, secretsKeyId } from "../src/secrets-key.ts";

const current = "c".repeat(40);
const older = "o".repeat(40);

describe("secrets key ids", () => {
  it("are the ids the server records", () => {
    const env = new Map([
      ["ODEON_SECRETS_KEY", current],
      ["ODEON_SECRETS_KEY_PREVIOUS", ` ${older} ,`],
    ]);
    expect(installSecretsKeyIds(env)).toEqual(secretsKeyIds(createKeyring(current, [older])));
    expect(installSecretsKeyIds(env)).toEqual([secretsKeyId(current), secretsKeyId(older)]);
  });

  it("tell keys apart and are none without a key", () => {
    expect(secretsKeyId(current)).not.toBe(secretsKeyId(older));
    expect(secretsKeyId(current)).toHaveLength(16);
    expect(installSecretsKeyIds(new Map())).toEqual([]);
  });
});
