import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseContactUrl,
  parseProductList,
  parseProductSetting,
  productsSetSql,
  productsSettingSql,
} from "../src/commands/products.ts";
import { UsageError } from "../src/errors.ts";
import { Install } from "../src/install.ts";

function install() {
  const dir = mkdtempSync(join(tmpdir(), "products-cli-"));
  writeFileSync(join(dir, ".env"), "ODEON_CONFIG_VERSION=1\nODEON_RELEASE=0.2.0\n");
  return new Install(dir);
}

describe("odeon products", () => {
  it("parses the default, the contact address and an event's setting", () => {
    expect(parseProductList("app,site")).toEqual(["site", "app"]);
    expect(parseProductList("site")).toEqual(["site"]);
    expect(parseProductList("none")).toEqual([]);
    for (const bad of [undefined, "", "web", "site,web"]) {
      expect(() => parseProductList(bad)).toThrow(UsageError);
    }
    expect(parseContactUrl("https://example.com/plans")).toBe("https://example.com/plans");
    expect(parseContactUrl("none")).toBeNull();
    for (const bad of [undefined, "example.com", "ftp://example.com", "javascript:alert(1)"]) {
      expect(() => parseContactUrl(bad)).toThrow(UsageError);
    }
    expect(parseProductSetting("site", "off")).toEqual({ product: "site", enabled: false });
    expect(parseProductSetting("app", "default")).toEqual({ product: "app", enabled: null });
    expect(() => parseProductSetting("web", "on")).toThrow(UsageError);
    expect(() => parseProductSetting("site", "yes")).toThrow(UsageError);
  });

  it("writes a setting of the install and its audit entries in one transaction", () => {
    const set = productsSettingSql(install(), "products.default", [], "products default");
    expect(set.sql.startsWith("BEGIN;")).toBe(true);
    expect(set.sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(set.sql).toContain("INSERT INTO instance_settings");
    expect(set.vars).toMatchObject({ setting: "products.default", value: "[]" });
    expect(Object.values(set.vars)).toContain("operator.products_set");
    const removed = productsSettingSql(install(), "products.contact_url", null, "x");
    expect(removed.sql).toContain("DELETE FROM instance_settings");
    expect(removed.vars.value).toBeUndefined();
  });

  it("writes an event's override in its organization, logged there only", () => {
    const event = { orgId: "org1", organization: "acme", id: crypto.randomUUID(), slug: "fest" };
    const on = productsSetSql(install(), event, "site", true);
    expect(on.sql).toContain("INSERT INTO event_products");
    expect(on.vars).toMatchObject({
      org: "org1",
      event: event.id,
      product: "site",
      enabled: "true",
    });
    expect(Object.values(on.vars)).toContain("org1");
    const summary = JSON.parse(Object.values(on.vars).find((v) => v.includes("command"))!);
    expect(summary).toMatchObject({
      command: "products set",
      organization: "acme",
      event: "fest",
      products: { site: true },
      release: "0.2.0",
    });
    const off = productsSetSql(install(), event, "app", null);
    expect(off.sql).toContain("DELETE FROM event_products");
  });
});
