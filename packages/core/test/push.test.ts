import { describe, expect, it } from "vitest";
import {
  createKeyring,
  createSecretBox,
  createWindowLimiter,
  loadCore,
  pushMessage,
} from "../src/index.ts";
import { deliveryCode, retryDelay } from "../src/push/send.ts";

const core = loadCore("napi");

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
  it("refuses a value sealed under another key", () => {
    const other = createSecretBox("b".repeat(32));
    expect(other.keyId).not.toBe(box.keyId);
    expect(other.open(box.seal("x", "c"), "c")).toBeNull();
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
  it("needs long keys", () => {
    expect(() => createSecretBox("short")).toThrow();
    expect(() => createKeyring("a".repeat(32), ["short"])).toThrow();
  });
});

describe("messages", () => {
  const n = {
    id: "00000000-0000-4000-8000-000000000001",
    eventId: "00000000-0000-4000-8000-000000000002",
    title: { en: "Doors open", fr: "Ouverture des portes" },
    body: { en: "Gates A and B." },
    link: {
      kind: "entity" as const,
      entity: "session" as const,
      id: "00000000-0000-4000-8000-000000000003",
      label: { en: "x" },
    },
  };
  const locales = { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] };

  it("takes the text along the install's locale chain", () => {
    const fr = pushMessage(core, n, "fr-CA", locales)!;
    expect(fr.locale).toBe("fr");
    expect(fr.message.title).toBe("Ouverture des portes");
    // The body has no French text: the chain goes on to the default locale.
    expect(fr.message.body).toBe("Gates A and B.");
    const de = pushMessage(core, n, "de", locales)!;
    expect(de.locale).toBe("en");
    expect(de.message.title).toBe("Doors open");
  });

  it("carries the payload apps read, without the link's label", () => {
    const m = pushMessage(core, n, "en", locales, true)!.message;
    expect(m.payload).toEqual({
      v: 1,
      notificationId: n.id,
      eventId: n.eventId,
      link: { kind: "entity", entity: "session", id: n.link.id },
      test: true,
    });
    expect(m.collapseId).toBe(n.id);
    const screen = { kind: "screen" as const, screenId: "schedule" };
    expect(pushMessage(core, { ...n, link: screen }, "en", locales)!.message.payload.link).toEqual(
      screen,
    );
  });

  it("makes nothing without a title", () => {
    expect(pushMessage(core, { ...n, title: {} }, "en", locales)).toBeNull();
  });
});

describe("sending", () => {
  it("stores delivery codes in their pattern", () => {
    expect(deliveryCode("BadDeviceToken")).toBe("BadDeviceToken");
    expect(deliveryCode("http_500")).toBe("http_500");
    expect(deliveryCode("connect:refused")).toBe("connect_refused");
    expect(deliveryCode("500")).toBe("e_500");
  });
  it("backs off exponentially, up to ten minutes, or longer when asked", () => {
    expect(retryDelay(1)).toBe(10_000);
    expect(retryDelay(3)).toBe(40_000);
    expect(retryDelay(20)).toBe(600_000);
    expect(retryDelay(1, 60_000)).toBe(60_000);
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

  it("peeks without counting", () => {
    const l = createWindowLimiter(() => 0);
    expect(l.peek("k", 1)).toEqual({ ok: true });
    l.hit("k", 1, 10_000);
    expect(l.peek("k", 1)).toEqual({ ok: false, retryAfter: 10, first: true });
    expect(l.peek("k", 2)).toEqual({ ok: true });
  });

  it("sweeps expired windows at most once a minute, past 10,000 entries", () => {
    let t = 0;
    const l = createWindowLimiter(() => t);
    for (let i = 0; i < 10_000; i++) l.hit(`a${i}`, 1, 1_000);
    t = 2_000;
    // Every window has expired: the first new key sweeps them.
    l.hit("b0", 1, 100_000);
    expect(l.size).toBe(1);
    for (let i = 1; i < 10_000; i++) l.hit(`b${i}`, 1, 100_000);
    // Live entries: the next keys within the minute add to the map, they do not walk it.
    t = 30_000;
    for (let i = 0; i < 100; i++) l.hit(`c${i}`, 1, 1_000);
    expect(l.size).toBe(10_100);
    t = 62_000;
    l.hit("d", 1, 1_000);
    // The c windows ended: a minute after the last sweep, the next new key sweeps them.
    expect(l.size).toBe(10_001);
  });
});
