import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  layoutSnapshotSchema,
  linkLogoDomain,
  linkLogoUrl,
  fixtureLayoutSnapshot,
} from "../src/index.ts";

// packages/schema/vectors/link-logos.json, the cases the Rust core runs for the apps.
const vectors = JSON.parse(
  readFileSync(new URL("../vectors/link-logos.json", import.meta.url), "utf8"),
) as {
  domains: { url: string; expected: string | null }[];
  urls: { token: string | null; link: string; dark: boolean; expected: string | null }[];
};

it("names a web address's logo by its service's domain, else by its own host", () => {
  for (const c of vectors.domains) expect(linkLogoDomain(c.url), c.url).toBe(c.expected);
  expect(vectors.domains.length).toBeGreaterThanOrEqual(25);
});

it("addresses a logo at logo.dev with the install's key, and nothing without it", () => {
  for (const c of vectors.urls) {
    const got = linkLogoUrl(c.token ?? undefined, c.link, { dark: c.dark });
    expect(got, c.link).toBe(c.expected);
  }
  expect(linkLogoUrl("pk_test12345678", "https://youtu.be/x")).toContain("theme=light");
});

it("carries a publishable key in a snapshot and refuses a secret one", () => {
  const ok = { ...fixtureLayoutSnapshot, logoDevToken: "pk_test12345678" };
  expect(layoutSnapshotSchema.safeParse(ok).success).toBe(true);
  const secret = { ...fixtureLayoutSnapshot, logoDevToken: "sk_test12345678" };
  expect(layoutSnapshotSchema.safeParse(secret).success).toBe(false);
});
