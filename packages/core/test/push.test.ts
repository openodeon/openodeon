import { describe, expect, it } from "vitest";
import { createKeyring, createSecretBox, createWindowLimiter } from "../src/index.ts";

describe("secrets", () => {
  const box = createSecretBox("a".repeat(32));
  it("opens what it sealed, for the same context only", () => {
    const sealed = box.seal("-----BEGIN PRIVATE KEY-----", "push:o:e:ios");
    expect(sealed.startsWith(`v1.${box.keyId}.`)).toBe(true);
    expect(sealed).not.toContain("PRIVATE");
    expect(box.open(sealed, "push:o:e:ios")).toBe("-----BEGIN PRIVATE KEY-----");
    expect(box.open(sealed, "push:o:e:android")).toBeNull();
    expect(box.open(sealed.slice(0, -2) + "AA", "push:o:e:ios")).toBeNull();
  });
  it("seals with the current key and opens with any key of the ring", () => {
    const sealed = box.seal("x", "c");
    const rotated = createSecretBox(createKeyring("b".repeat(32), ["a".repeat(32)]));
    expect(rotated.keyId).toBe(createSecretBox("b".repeat(32)).keyId);
    expect(rotated.opens(box.keyId)).toBe(true);
    expect(rotated.open(sealed, "c")).toBe("x");
    expect(rotated.seal("y", "c").startsWith(`v1.${rotated.keyId}.`)).toBe(true);
    // A key that left the ring opens nothing it sealed.
    const dropped = createSecretBox("b".repeat(32));
    expect(dropped.opens(box.keyId)).toBe(false);
    expect(dropped.open(sealed, "c")).toBeNull();
  });
});

describe("rate limits", () => {
  it("refuses past the limit until the window ends, and says when", () => {
    let t = 0;
    const l = createWindowLimiter(() => t);
    expect(l.hit("k", 2, 10_000)).toEqual({ ok: true });
    expect(l.hit("k", 2, 10_000)).toEqual({ ok: true });
    expect(l.hit("k", 2, 10_000)).toEqual({ ok: false, retryAfter: 10, first: true });
    t = 4_000;
    expect(l.hit("k", 2, 10_000)).toEqual({ ok: false, retryAfter: 6, first: false });
    t = 10_000;
    expect(l.hit("k", 2, 10_000)).toEqual({ ok: true });
  });
});
