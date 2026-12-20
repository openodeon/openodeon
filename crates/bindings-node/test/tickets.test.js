// The napi binding, which the server issues and checks tickets with, signs and verifies against
// Node's own Ed25519, with a key pair Node generates, as the server makes an edition's keys.
// crates/core/tests/tickets.rs runs the ticket and check-in vectors.
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as core from "../index.js";

const secrets = JSON.parse(
  readFileSync(
    new URL("../../../packages/schema/vectors/ticket-secrets.json", import.meta.url),
    "utf8",
  ),
);

test("a key pair from Node signs secrets Node verifies", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const d = privateKey.export({ format: "jwk" }).d;
  const x = publicKey.export({ format: "jwk" }).x;
  assert.equal(core.ticketPublicKey(d), x);
  const ticket = {
    kid: 3,
    test: false,
    seed: randomBytes(12).toString("base64url"),
    typeShortId: 7,
    scope: { kind: "session", sessionShortId: 4242 },
  };
  const secret = core.encodeTicketSecret(d, secrets.editionId, JSON.stringify(ticket));
  assert.equal(
    core.verifyTicketSecret(secret, secrets.editionId, JSON.stringify([{ kid: 3, publicKey: x }])),
    true,
  );
  // The secret's last 64 bytes sign the domain tag, the edition id and the bytes before them.
  const bytes = base45(secret);
  const edition = Buffer.from(secrets.editionId.replaceAll("-", ""), "hex");
  const message = Buffer.concat([Buffer.from(secrets.domainTag), edition, bytes.subarray(0, -64)]);
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
  assert.equal(verify(null, message, key, bytes.subarray(-64)), true);
});

function base45(s) {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
  const out = [];
  for (let i = 0; i < s.length; i += 3) {
    const [c, d, e] = Array.from(s.slice(i, i + 3), (ch) => alphabet.indexOf(ch));
    const n = c + d * 45 + (e ?? 0) * 2025;
    if (e === undefined) out.push(n);
    else out.push(n >> 8, n & 255);
  }
  return Buffer.from(out);
}
