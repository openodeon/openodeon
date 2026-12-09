// Website routing without a database: hostnames, DNS instructions, verification with a
// fake resolver, the limit's counting and the check schedule.
import { formsUrlOf } from "@openodeon/document";
import { describe, expect, it } from "vitest";
import {
  checkDns,
  createKeyring,
  countedDomains,
  dnsInstructions,
  domainPair,
  formLinkUrlOf,
  formPagesAddress,
  nextCheck,
  normalizeHostname,
  verificationToken,
  verificationTokens,
  type DnsResolver,
} from "../src/index.ts";

const reserved = { apiHost: "api.odeon.test", baseDomain: "sites.odeon.test" };

describe("hostnames", () => {
  it("normalizes what an organizer types", () => {
    const ok = (input: string) => {
      const r = normalizeHostname(input, reserved);
      return r.ok ? r.hostname : r.reason;
    };
    expect(ok("  WWW.Example.COM. ")).toBe("www.example.com");
    expect(ok("https://example.com:8443/tickets?x=1")).toBe("example.com");
    expect(ok("café.example.com")).toBe("xn--caf-dma.example.com");
    expect(ok("")).toBe("empty");
    expect(ok("localhost")).toBe("single_label");
    expect(ok("192.168.1.4")).toBe("ip");
    expect(ok("[::1]")).toBe("ip");
    expect(ok("exa_mple.com")).toBe("invalid");
    expect(ok("a b.com")).toBe("invalid");
    expect(ok(`${"a".repeat(64)}.com`)).toBe("invalid");
    expect(ok(`${Array.from({ length: 60 }, () => "abcd").join(".")}.com`)).toBe("too_long");
  });

  it("refuses the API host and anything at or under the base domain", () => {
    for (const name of ["api.odeon.test", "sites.odeon.test", "fest.sites.odeon.test"]) {
      expect(normalizeHostname(name, reserved)).toEqual({ ok: false, reason: "reserved" });
    }
    expect(normalizeHostname("sites.odeon.test", { apiHost: "x.test", baseDomain: null }).ok).toBe(
      true,
    );
    expect(normalizeHostname("notsites.odeon.test", reserved).ok).toBe(true);
  });

  it("pairs an apex with its www, by a heuristic for registrable domains", () => {
    expect(domainPair("example.com")).toEqual(["example.com", "www.example.com"]);
    expect(domainPair("www.example.com")).toEqual(["www.example.com", "example.com"]);
    expect(domainPair("www.example.co.uk")).toEqual(["www.example.co.uk", "example.co.uk"]);
    expect(domainPair("tickets.example.com")).toEqual(["tickets.example.com"]);
    expect(domainPair("www.tickets.example.com")).toEqual(["www.tickets.example.com"]);
  });

  it("counts an apex and its www on one event once", () => {
    const row = (eventId: string, hostname: string) => ({ eventId, hostname });
    expect(
      countedDomains([
        row("e1", "example.com"),
        row("e1", "www.example.com"),
        row("e1", "tickets.example.com"),
        // The www alone, and a pair split over two events, each count.
        row("e1", "www.alone.org"),
        row("e2", "www.example.com"),
        row("e2", "www.tickets.example.com"),
      ]),
    ).toBe(5);
    expect(countedDomains([])).toBe(0);
  });
});

describe("DNS instructions", () => {
  const input = {
    platformHost: "fest.sites.odeon.test",
    ipv4: ["203.0.113.7"],
    ipv6: ["2001:db8::7"],
    token: "tok",
  };
  const TXT = "openodeon-site-verification=tok";

  it("a subdomain points at the platform hostname", () => {
    expect(dnsInstructions("www.example.com", input)).toEqual({
      kind: "subdomain",
      records: [{ type: "CNAME", name: "www", value: "fest.sites.odeon.test" }],
    });
    expect(dnsInstructions("a.b.example.co.uk", input).records[0]).toMatchObject({ name: "a.b" });
  });

  it("an apex takes the install's addresses and the ownership record", () => {
    expect(dnsInstructions("example.com", input)).toEqual({
      kind: "apex",
      records: [
        { type: "A", name: "@", value: "203.0.113.7" },
        { type: "AAAA", name: "@", value: "2001:db8::7" },
        { type: "TXT", name: "_openodeon", value: TXT },
      ],
    });
  });

  it("without a base domain every name takes addresses and the ownership record", () => {
    expect(dnsInstructions("www.example.com", { ...input, platformHost: null, ipv6: [] })).toEqual({
      kind: "subdomain",
      records: [
        { type: "A", name: "www", value: "203.0.113.7" },
        { type: "TXT", name: "_openodeon.www", value: TXT },
      ],
    });
    expect(
      dnsInstructions("example.com", { platformHost: null, ipv4: [], ipv6: [], token: "tok" })
        .records,
    ).toEqual([{ type: "TXT", name: "_openodeon", value: TXT }]);
  });
});

/** A zone file as a resolver: `"<type> <name>"` to its records. */
function zone(records: Record<string, string[]>): DnsResolver {
  const get = (type: string) => async (name: string) => records[`${type} ${name}`] ?? [];
  return { cname: get("CNAME"), a: get("A"), aaaa: get("AAAA"), txt: get("TXT") };
}

describe("verification", () => {
  const token = verificationToken("s".repeat(32), "org", "event", "www.example.com");
  const base = {
    hostname: "www.example.com",
    platformHost: "fest.sites.odeon.test",
    addresses: [] as string[],
    tokens: [token],
  };
  const platform = {
    "A fest.sites.odeon.test": ["203.0.113.7"],
    "AAAA fest.sites.odeon.test": ["2001:db8::7"],
  };
  const TXT = `openodeon-site-verification=${token}`;

  it("a record made under a previous secrets key still proves the name", async () => {
    const ring = createKeyring("t".repeat(32), ["s".repeat(32)]);
    const tokens = verificationTokens(ring, "org", "event", "www.example.com");
    expect(tokens).toEqual([
      verificationToken("t".repeat(32), "org", "event", "www.example.com"),
      token,
    ]);
    const records = { ...platform, "A www.example.com": ["203.0.113.7"] };
    const proven = { ...records, "TXT _openodeon.www.example.com": [TXT] };
    expect(await checkDns(zone(proven), { ...base, tokens })).toBeNull();
    expect(await checkDns(zone(proven), { ...base, tokens: tokens.slice(0, 1) })).toBe(
      "txt_missing",
    );
  });

  it("the token belongs to one organization, event and hostname", () => {
    const t = (...p: [string, string, string]) => verificationToken("s".repeat(32), ...p);
    expect(t("org", "event", "www.example.com")).toBe(token);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    for (const other of [
      t("org2", "event", "www.example.com"),
      t("org", "event2", "www.example.com"),
      t("org", "event", "example.com"),
      verificationToken("t".repeat(32), "org", "event", "www.example.com"),
    ]) {
      expect(other).not.toBe(token);
    }
  });

  it("a CNAME chain that reaches the platform hostname verifies", async () => {
    const dns = zone({
      ...platform,
      "CNAME www.example.com": ["Edge.Example.NET."],
      "CNAME edge.example.net": ["fest.sites.odeon.test"],
      "A www.example.com": ["203.0.113.7"],
      "AAAA www.example.com": ["2001:DB8:0:0:0:0:0:7"],
    });
    expect(await checkDns(dns, base)).toBeNull();
  });

  it("a name that follows the platform hostname verifies whatever addresses it resolves to", async () => {
    // The platform hostname is behind a CDN: other addresses on each lookup, IPv6 among them.
    const dns = zone({
      "CNAME www.example.com": ["fest.sites.odeon.test"],
      "CNAME fest.sites.odeon.test": ["d111111abcdef8.cdn.example"],
      "A www.example.com": ["198.51.100.20", "198.51.100.21"],
      "AAAA www.example.com": ["2001:db8::20"],
      "A fest.sites.odeon.test": ["198.51.100.30"],
    });
    expect(await checkDns(dns, base)).toBeNull();
    expect(await checkDns(dns, { ...base, addresses: ["203.0.113.7"] })).toBeNull();
  });

  it("a CNAME elsewhere does not: its addresses are not the install's", async () => {
    const dns = zone({
      ...platform,
      "CNAME www.example.com": ["other.example.net"],
      "A www.example.com": ["198.51.100.1"],
    });
    expect(await checkDns(dns, base)).toBe("dns_mismatch");
    // Nor does a chain that never ends.
    const loop = zone({ ...platform, "CNAME www.example.com": ["www.example.com"] });
    expect(await checkDns(loop, base)).toBe("dns_mismatch");
  });

  it("addresses with the TXT token verify; without it, or with another's, they do not", async () => {
    const records = { ...platform, "A www.example.com": ["203.0.113.7"] };
    expect(await checkDns(zone(records), base)).toBe("txt_missing");
    const other = {
      ...records,
      "TXT _openodeon.www.example.com": ["openodeon-site-verification=x"],
    };
    expect(await checkDns(zone(other), base)).toBe("txt_missing");
    const proven = { ...records, "TXT _openodeon.www.example.com": ["v=spf1 -all", TXT] };
    expect(await checkDns(zone(proven), base)).toBeNull();
  });

  it("every A and AAAA record must be one of the install's addresses", async () => {
    const records = {
      ...platform,
      "TXT _openodeon.www.example.com": [TXT],
      "A www.example.com": ["203.0.113.7", "198.51.100.1"],
    };
    expect(await checkDns(zone(records), base)).toBe("dns_mismatch");
    const v6 = { ...records, "A www.example.com": [], "AAAA www.example.com": ["2001:db8::8"] };
    expect(await checkDns(zone(v6), base)).toBe("dns_mismatch");
    // The operator's addresses win over those of the platform hostname.
    const configured = { ...base, addresses: ["198.51.100.1", "203.0.113.7"] };
    expect(await checkDns(zone(records), configured)).toBeNull();
    expect(await checkDns(zone(v6), configured)).toBe("dns_mismatch");
  });

  it("a name with no records is missing", async () => {
    expect(await checkDns(zone(platform), base)).toBe("dns_missing");
    const proven = { ...platform, "TXT _openodeon.www.example.com": [TXT] };
    expect(await checkDns(zone(proven), base)).toBe("dns_missing");
  });

  it("the routing check is skipped when the install's addresses are unknown", async () => {
    const unknown = { ...base, platformHost: null };
    const proven = {
      "TXT _openodeon.www.example.com": [TXT],
      "A www.example.com": ["198.51.100.1"],
    };
    expect(await checkDns(zone(proven), unknown)).toBeNull();
    expect(await checkDns(zone({ "A www.example.com": ["198.51.100.1"] }), unknown)).toBe(
      "txt_missing",
    );
    expect(await checkDns(zone({}), unknown)).toBe("dns_missing");
  });
});

describe("the check schedule", () => {
  const since = new Date("2026-11-12T10:00:00Z");
  const after = (ms: number) => new Date(since.getTime() + ms);
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const pending = { status: "pending" as const, verifiedAt: null };

  it("a pending name: every minute for ten minutes, every ten minutes for 72 hours, then a timeout", () => {
    expect(nextCheck(pending, since, after(0))).toEqual(after(MIN));
    expect(nextCheck(pending, since, after(9 * MIN))).toEqual(after(10 * MIN));
    expect(nextCheck(pending, since, after(10 * MIN))).toEqual(after(20 * MIN));
    expect(nextCheck(pending, since, after(71 * HOUR))).toEqual(after(71 * HOUR + 10 * MIN));
    expect(nextCheck(pending, since, after(72 * HOUR))).toBe("dns_timeout");
  });

  it("a name that was verified: daily, also once it is in error", () => {
    const at = after(100 * HOUR);
    const verifiedAt = since;
    expect(nextCheck({ status: "verified", verifiedAt }, since, at)).toEqual(after(124 * HOUR));
    expect(nextCheck({ status: "error", verifiedAt }, since, at)).toEqual(after(124 * HOUR));
  });

  it("a name that lost or timed out is not checked until someone asks", () => {
    expect(nextCheck({ status: "error", verifiedAt: null }, since, after(MIN))).toBeNull();
  });
});

describe("the link of a form's own page", () => {
  const EVENT = "e7e00000-0000-4000-8000-000000000001";
  it("is on the event's canonical host, else under its id on the site's URL, else none", () => {
    expect(formLinkUrlOf("www.fest.example", { siteUrl: null }, EVENT, "contact")).toBe(
      "https://www.fest.example/form/contact",
    );
    expect(formLinkUrlOf(null, { siteUrl: "https://site.example/" }, EVENT, "contact")).toBe(
      `https://site.example/form/${EVENT}/contact`,
    );
    expect(formLinkUrlOf(null, { siteUrl: null }, EVENT, "contact")).toBeNull();
  });

  it("and the address an app builds a form's page from have one source, per locale", () => {
    const onHost = formPagesAddress(
      "www.fest.example",
      { siteUrl: "https://site.example" },
      EVENT,
    )!;
    expect(formsUrlOf(onHost, null)).toBe("https://www.fest.example/form");
    expect(formsUrlOf(onHost, "fr")).toBe("https://www.fest.example/fr/form");
    const byId = formPagesAddress(null, { siteUrl: "https://site.example/sites/" }, EVENT)!;
    expect(formsUrlOf(byId, null)).toBe(`https://site.example/sites/form/${EVENT}`);
    expect(formsUrlOf(byId, "pt-BR")).toBe(`https://site.example/sites/form/${EVENT}/pt-BR`);
    expect(formPagesAddress(null, { siteUrl: null }, EVENT)).toBeNull();
    // The link staff share is the default locale's page.
    for (const address of [onHost, byId]) {
      const host = address === onHost ? "www.fest.example" : null;
      expect(`${formsUrlOf(address, null)}/contact`).toBe(
        formLinkUrlOf(host, { siteUrl: "https://site.example/sites/" }, EVENT, "contact"),
      );
    }
  });
});
