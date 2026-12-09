import { describe, expect, it } from "vitest";
import { readConfig } from "../src/config.ts";

describe("readConfig", () => {
  it("needs only the API's URL", () => {
    expect(readConfig({ ODEON_API_URL: "http://server:3000" })).toEqual({
      config: { apiUrl: "http://server:3000", port: 3001, adminOrigins: [] },
    });
  });

  it("reads every variable, and takes an empty one as unset", () => {
    expect(
      readConfig({
        ODEON_API_URL: "http://server:3000",
        ODEON_SITE_PORT: "8080",
        ODEON_SITE_EVENT: "festival-demo",
        ODEON_SITE_DATA_MAX_BYTES: "1048576",
        ODEON_SITE_PAGE_CACHE_MAX_BYTES: "0",
        ODEON_TRUSTED_PROXIES: "10.0.0.0/8, ::1",
        ODEON_SITE_ADMIN_ORIGINS: "https://api.example/, http://localhost:3000",
      }),
    ).toEqual({
      config: {
        apiUrl: "http://server:3000",
        port: 8080,
        event: "festival-demo",
        dataMaxBytes: 1048576,
        pageCacheMaxBytes: 0,
        trustedProxies: ["10.0.0.0/8", "::1"],
        adminOrigins: ["https://api.example", "http://localhost:3000"],
      },
    });
    expect(
      readConfig({
        ODEON_API_URL: "http://server:3000",
        ODEON_SITE_PORT: "",
        ODEON_SITE_EVENT: "",
        ODEON_SITE_DATA_MAX_BYTES: "",
        ODEON_TRUSTED_PROXIES: "",
        ODEON_SITE_ADMIN_ORIGINS: "",
      }),
    ).toEqual({ config: { apiUrl: "http://server:3000", port: 3001, adminOrigins: [] } });
  });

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
