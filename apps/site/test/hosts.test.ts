import { describe, expect, it } from "vitest";
import type { SiteHost } from "../src/api.ts";
import { HostCache, hostName } from "../src/hosts.ts";

const HIT: SiteHost = {
  eventId: "e1",
  canonicalHost: "festival.example",
  redirect: false,
  customDomain: true,
  app: false,
  tickets: false,
  attribution: true,
};

function cache(max?: number) {
  let now = 0;
  const calls: string[] = [];
  let answer: (name: string) => Promise<SiteHost | null> = async () => HIT;
  const hosts = new HostCache({
    lookup: (name) => {
      calls.push(name);
      return answer(name);
    },
    now: () => now,
    ...(max ? { max } : {}),
  });
  return {
    hosts,
    calls,
    advance: (ms: number) => (now += ms),
    answers: (fn: typeof answer) => (answer = fn),
    fails: () => (answer = () => Promise.reject(new Error("down"))),
  };
}

describe("hostName", () => {
  it("refuses what cannot be a hostname", () => {
    for (const bad of [
      undefined,
      "",
      "a b",
      "exa mple.com",
      "host/path",
      "x".repeat(254),
      "[::1",
    ]) {
      expect(hostName(bad), String(bad)).toBeNull();
    }
  });
});

describe("HostCache", () => {
  it("serves a held name while the server hangs, and waits for a moved one past two minutes", async () => {
    const c = cache();
    await c.hosts.resolve("a.example");
    const moved = { ...HIT, canonicalHost: "new.example", redirect: true };
    let answer = (_: SiteHost) => {};
    c.answers(() => new Promise((resolve) => (answer = resolve)));
    c.advance(60_000);
    expect(await c.hosts.resolve("a.example")).toEqual(HIT);
    expect(await c.hosts.resolve("a.example")).toEqual(HIT);
    expect(c.calls).toHaveLength(2);
    answer(moved);
    await new Promise((r) => setTimeout(r));
    expect(await c.hosts.resolve("a.example")).toEqual(moved);

    c.answers(async () => HIT);
    c.advance(120_000);
    expect(await c.hosts.resolve("a.example")).toEqual(HIT);
  });

  it("serves the last answer for up to an hour when the server does not answer", async () => {
    const c = cache();
    await c.hosts.resolve("a.example");
    c.fails();
    c.advance(60_000);
    expect(await c.hosts.resolve("a.example")).toEqual(HIT);
    expect(c.calls).toHaveLength(2);
    // Asked again ten seconds later, not on every request.
    expect(await c.hosts.resolve("a.example")).toEqual(HIT);
    expect(c.calls).toHaveLength(2);
    c.advance(10_000);
    expect(await c.hosts.resolve("a.example")).toEqual(HIT);
    expect(c.calls).toHaveLength(3);
    c.advance(60 * 60_000);
    await expect(c.hosts.resolve("a.example")).rejects.toThrow("down");
    // The server is back: the name resolves again.
    c.answers(async () => HIT);
    expect(await c.hosts.resolve("a.example")).toEqual(HIT);
  });
});
