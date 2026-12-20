import { describe, expect, it } from "vitest";
import { readConfig } from "../src/config.ts";

describe("readConfig", () => {
  it("names the variables that are wrong", () => {
    expect(
      readConfig({
        ODEON_SITE_PORT: "http",
        ODEON_SITE_DATA_MAX_BYTES: "256MiB",
        ODEON_SITE_PAGE_CACHE_MAX_BYTES: "-1",
        ODEON_TRUSTED_PROXIES: "proxy.local",
        ODEON_SITE_ADMIN_ORIGINS: "api.example",
      }),
    ).toEqual({
      invalid: [
        "ODEON_API_URL",
        "ODEON_SITE_PORT",
        "ODEON_SITE_DATA_MAX_BYTES",
        "ODEON_SITE_PAGE_CACHE_MAX_BYTES",
        "ODEON_TRUSTED_PROXIES",
        "ODEON_SITE_ADMIN_ORIGINS",
      ],
    });
  });
});
