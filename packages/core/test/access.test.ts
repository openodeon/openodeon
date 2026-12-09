import { contentName } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  can,
  diffSummary,
  effectivePermissions,
  onlyTranslations,
  PERMISSIONS,
  rolePermissions,
  ROLES,
  summarizeValue,
  translationChanges,
  valueHash,
} from "../src/index.ts";

describe("roles and permissions", () => {
  it("gives each role its permissions, and nothing to an unknown role", () => {
    const matrix = Object.fromEntries(ROLES.map((r) => [r, [...rolePermissions(r)].sort()]));
    expect(matrix.owner).toEqual([...PERMISSIONS].sort());
    expect(matrix.admin).toEqual([...PERMISSIONS].sort());
    expect(matrix.editor).toEqual(
      [
        "app:publish",
        "app:write",
        "content:publish",
        "content:read",
        "content:write",
        "forms:read",
        "forms:write",
        "import:run",
        "insights:read",
        "media:write",
        "push:send",
        "push:write",
        "site:publish",
        "site:write",
        "translations:write",
        "trash:purge",
      ].sort(),
    );
    expect(matrix.translator).toEqual(["content:read", "translations:write"]);
    // Removing deleted items for good: people of the organization, not support access.
    expect(rolePermissions("support").has("trash:purge")).toBe(false);
    // Insights: owners, admins and editors; support access does not read them.
    expect(rolePermissions("support").has("insights:read")).toBe(false);
    expect(matrix.viewer).toEqual(["content:read"]);
    // Website forms: editors read what visitors send; translators and viewers do not.
    for (const role of ["translator", "viewer", "member"]) {
      expect(
        [...rolePermissions(role)].some((p) => p.startsWith("forms:")),
        role,
      ).toBe(false);
    }
    expect([...rolePermissions("member")]).toEqual(["content:read"]);
    expect([...rolePermissions("superuser")]).toEqual([]);
    // Better Auth stores several roles comma-separated: they add up.
    expect(rolePermissions("viewer, translator").has("translations:write")).toBe(true);
  });

  it("lets token scopes narrow a role, never widen it", () => {
    expect([...effectivePermissions("editor", ["content:read", "audit:read"])]).toEqual([
      "content:read",
    ]);
    expect(can({ role: "viewer", scopes: ["content:write"] }, "content:write")).toBe(false);
    expect(can({ role: "owner", scopes: [] }, "content:read")).toBe(false);
  });
});

describe("translation tracking", () => {
  it("hashes the canonical JSON of a value, as contentName does", () => {
    for (const v of ["Bonjour", [{ kind: "website", url: "https://x.example" }], { b: 1, a: 2 }]) {
      expect(valueHash(v)).toBe(contentName(v));
    }
  });

  it("records originals, translations of the source, and only changed locales", () => {
    const created = translationChanges({
      eventId: null,
      sourceLocale: "en",
      before: null,
      after: { title: { en: "Hello", fr: "Bonjour" } },
    });
    expect(created.upserts).toEqual([
      {
        field: "title",
        locale: "en",
        value_hash: valueHash("Hello"),
        source_locale: null,
        source_hash: null,
      },
      {
        field: "title",
        locale: "fr",
        value_hash: valueHash("Bonjour"),
        source_locale: "en",
        source_hash: valueHash("Hello"),
      },
    ]);
    const edited = translationChanges({
      eventId: null,
      sourceLocale: "en",
      before: { title: { en: "Hello", fr: "Bonjour" }, body: { de: "x" } },
      after: { title: { en: "Hello there", fr: "Bonjour" }, body: undefined },
    });
    // fr is untouched, so it keeps its old source hash: outdated.
    expect(edited.upserts.map((u) => u.locale)).toEqual(["en"]);
    expect(edited.removed).toEqual([{ field: "body", locale: "de" }]);
    // Without a source locale value, a value is an original.
    expect(
      translationChanges({
        eventId: null,
        sourceLocale: "en",
        before: null,
        after: { t: { fr: "x" } },
      }).upserts[0],
    ).toMatchObject({ source_locale: null });
  });

  it("tells a translator's change from any other", () => {
    const before = { kind: "person", name: { en: "A", fr: "A" } };
    expect(
      onlyTranslations(before, { ...before, name: { en: "A", fr: "B" } }, ["name"], "en"),
    ).toBe(true);
    expect(
      onlyTranslations(before, { ...before, name: { en: "C", fr: "A" } }, ["name"], "en"),
    ).toBe(false);
    expect(onlyTranslations(before, { ...before, kind: "group" }, ["name"], "en")).toBe(false);
  });
});

describe("audit summaries", () => {
  it("keeps short values and replaces long ones by their size and hash", () => {
    const long = "x".repeat(70_000);
    expect(summarizeValue({ en: long })).toEqual({
      en: { bytes: 70_000, sha256: valueHash(long) },
    });
    expect(summarizeValue(Array.from({ length: 30 }, (_, i) => i))).toMatchObject({ items: 30 });
    expect(
      diffSummary({ a: 1, b: "x", updatedAt: "1" }, { a: 1, b: "y", c: true, updatedAt: "2" }),
    ).toEqual({
      b: { from: "x", to: "y" },
      c: { to: true },
    });
  });
});
