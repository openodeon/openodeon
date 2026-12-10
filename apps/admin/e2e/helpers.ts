import { expect, type Page } from "@playwright/test";
import { codeFor, codesSent, install } from "./stack.ts";

/** The address of the install the running test uses. */
export const base = () => install().baseUrl;
export const url = (path: string) => `${base()}/admin${path}`;
export const ownerEmail = () => process.env.ADMIN_E2E_EMAIL ?? "owner@e2e.test";

/** Email code sign-in through the admin's form, with the code the server logged. */
export async function signIn(page: Page, email: string, query = "") {
  await page.goto(url(`/sign-in${query}`));
  const before = codesSent(email);
  await page.locator("input[type=email]").fill(email);
  await page.locator("form button[type=submit]").click();
  const code = await codeFor(email, before);
  await page.locator("input[autocomplete=one-time-code]").fill(code);
  await page.locator("form button[type=submit]").first().click();
  await expect(page).not.toHaveURL(/sign-in/);
}

/**
 * Waits until the organization the admin shows is the session's active one, which its route
 * makes it just after its page shows: until then `/v1` answers `no_active_organization`.
 */
export async function orgActive(page: Page) {
  await expect.poll(async () => (await page.request.get(`${base()}/v1/events`)).status()).toBe(200);
}

/** Waits for a toast with this text. */
export async function toast(page: Page, text: string | RegExp) {
  await expect(page.locator("ol[aria-live] li").filter({ hasText: text }).first()).toBeVisible();
}

/**
 * Turns the event's website and app on through the API, as choosing a starting point in the admin
 * does: the site document where there is none, and the first write of the app document. Without
 * it their sections show the screen that turns them on.
 */
export async function turnOn(page: Page, eventId: string, products = ["site", "app"]) {
  if (products.includes("site")) {
    const site = await page.request.get(`${base()}/v1/site?event=${eventId}`);
    if (site.status() === 404) {
      const made = await page.request.patch(`${base()}/v1/site?event=${eventId}`, {
        data: { title: { en: "Fest" } },
      });
      expect(made.ok(), await made.text()).toBe(true);
    }
  }
  if (products.includes("app")) {
    const app = await page.request.patch(`${base()}/v1/app?event=${eventId}`, { data: {} });
    expect(app.ok(), await app.text()).toBe(true);
  }
}
