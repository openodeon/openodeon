// Website routing without a database: hostnames, DNS instructions, verification with a
// fake resolver, the limit's counting and the check schedule.
import { describe, expect, it } from "vitest";
import { checkDns, normalizeHostname, verificationToken, type DnsResolver } from "../src/index.ts";

const reserved = { apiHost: "api.odeon.test", baseDomain: "sites.odeon.test" };

describe("hostnames", () => {
  it("refuses the API host and anything at or under the base domain", () => {
    for (const name of ["api.odeon.test", "sites.odeon.test", "fest.sites.odeon.test"]) {
      expect(normalizeHostname(name, reserved)).toEqual({ ok: false, reason: "reserved" });
    }
    expect(normalizeHostname("sites.odeon.test", { apiHost: "x.test", baseDomain: null }).ok).toBe(
      true,
    );
    expect(normalizeHostname("notsites.odeon.test", reserved).ok).toBe(true);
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
});
