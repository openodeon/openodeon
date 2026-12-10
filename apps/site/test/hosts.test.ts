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
  it("lowercases and drops the port and a trailing dot", () => {
    expect(hostName("Festival.Example:8443")).toBe("festival.example");
    expect(hostName("festival.example.")).toBe("festival.example");
    expect(hostName("[::1]:3001")).toBe("[::1]");
    expect(hostName("localhost:3001")).toBe("localhost");
  });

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
  it("keeps a hit for 60 seconds", async () => {
    const c = cache();
    expect(await c.hosts.resolve("a.example")).toEqual(HIT);
    c.advance(59_999);
    expect(await c.hosts.resolve("a.example")).toEqual(HIT);
    expect(c.calls).toHaveLength(1);
    c.advance(1);
    await c.hosts.resolve("a.example");
    expect(c.calls).toHaveLength(2);
  });

  it("keeps a miss for 10 seconds", async () => {
    const c = cache();
    c.answers(async () => null);
    expect(await c.hosts.resolve("nobody.example")).toBeNull();
    c.advance(9_999);
    expect(await c.hosts.resolve("nobody.example")).toBeNull();
    expect(c.calls).toHaveLength(1);
    c.advance(1);
    c.answers(async () => HIT);
    expect(await c.hosts.resolve("nobody.example")).toEqual(HIT);
  });

  it("shares one lookup between requests that arrive together", async () => {
    const c = cache();
    const [a, b] = await Promise.all([c.hosts.resolve("a.example"), c.hosts.resolve("a.example")]);
    expect(a).toEqual(HIT);
    expect(b).toEqual(HIT);
    expect(c.calls).toHaveLength(1);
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

  it("keeps a miss through a failure too, and throws for a name never answered", async () => {
    const c = cache();
    c.answers(async () => null);
    await c.hosts.resolve("fallback.example");
    c.fails();
    c.advance(10_000);
    expect(await c.hosts.resolve("fallback.example")).toBeNull();
    await expect(c.hosts.resolve("new.example")).rejects.toThrow("down");
    expect(c.hosts.size).toBe(1);
  });

  it("holds 10,000 names at most, the least recently asked out first", async () => {
    const c = cache(3);
    for (const name of ["a", "b", "c"]) await c.hosts.resolve(name);
    await c.hosts.resolve("a");
    await c.hosts.resolve("d");
    expect(c.hosts.size).toBe(3);
    c.calls.length = 0;
    await c.hosts.resolve("a");
    await c.hosts.resolve("b");
    expect(c.calls).toEqual(["b"]);
  });
});
