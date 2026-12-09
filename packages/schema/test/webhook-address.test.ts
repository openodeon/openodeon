/** `webhookAddressProblem`: which addresses Stripe cannot send a webhook to. */
import { describe, expect, it } from "vitest";
import { webhookAddressProblem } from "../src/tickets.ts";

describe("webhookAddressProblem", () => {
  it("finds addresses on this machine or a private network", () => {
    for (const url of [
      "http://localhost:3000/v1/webhooks/stripe/x",
      "https://api.localhost/v1",
      "http://127.0.0.1:3400/v1",
      "http://10.0.0.5/v1",
      "http://172.20.1.1/v1",
      "http://192.168.1.10:3000/v1",
      "http://169.254.0.1/v1",
      "http://[::1]:3000/v1",
      "http://[fd00::1]/v1",
      "http://mac-mini.local:3000/v1",
      "http://server/v1",
      "not an address",
    ]) {
      expect(webhookAddressProblem(url, "test"), url).toBe("local");
      expect(webhookAddressProblem(url, "live"), url).toBe("local");
    }
  });

  it("refuses plain http on a live account only", () => {
    expect(webhookAddressProblem("http://odeon.example.org/v1", "live")).toBe("http_live");
    expect(webhookAddressProblem("http://odeon.example.org/v1", "test")).toBeNull();
    expect(webhookAddressProblem("https://odeon.example.org/v1", "live")).toBeNull();
    expect(webhookAddressProblem("https://172.32.0.1/v1", "live")).toBeNull();
    expect(webhookAddressProblem("https://[2001:db8::1]/v1", "live")).toBeNull();
  });
});
