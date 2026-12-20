import { join } from "node:path";
import { expect, type APIResponse, type Page } from "@playwright/test";
import { codeFor, codesSent } from "./stack.ts";

/** The address of the install the run uses. */
export const base = () => process.env.ADMIN_E2E_BASE_URL!;
export const url = (path: string) => `${base()}/admin${path}`;
export const ownerEmail = () => process.env.ADMIN_E2E_EMAIL ?? "owner@e2e.test";
export const org = () => process.env.ADMIN_E2E_ORG ?? "e2e-fest";

/**
 * The owner's session, with the organization active: smoke.spec.ts writes it once it has signed
 * in, and the other specs start from it (playwright.config.ts).
 */
export const SESSION = join(import.meta.dirname, "..", "test-results", "session.json");

/** Email code sign-in through the admin's form, with the code the server logged. */
export async function signIn(page: Page, email: string) {
  await page.goto(url("/sign-in"));
  const before = codesSent(email);
  await page.locator("input[type=email]").fill(email);
  await page.locator("form button[type=submit]").click();
  const code = await codeFor(email, before);
  await page.locator("input[autocomplete=one-time-code]").fill(code);
  await page.locator("form button[type=submit]").first().click();
  await expect(page).not.toHaveURL(/sign-in/);
}

/** The body of an answer that must be a success. */
export async function ok<T = Record<string, unknown>>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** An event with an edition, written through the API; `path` is the edition's, under /admin. */
export async function createEvent(page: Page, prefix: string) {
  const slug = `${prefix}-${Date.now().toString(36)}`;
  const event = await ok<{ id: string }>(
    await page.request.post(`${base()}/v1/events`, {
      data: {
        name: { en: "Fest" },
        slug,
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      },
    }),
  );
  const edition = await ok<{ id: string }>(
    await page.request.post(`${base()}/v1/editions?event=${event.id}`, {
      data: {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
    }),
  );
  return { eventId: event.id, slug, path: `/o/${org()}/e/${slug}/ed/${edition.id}` };
}

/** Waits for a toast with this text. */
export async function toast(page: Page, text: string | RegExp) {
  await expect(page.locator("ol[aria-live] li").filter({ hasText: text }).first()).toBeVisible();
}

/** The preview frame of the site's page editor. */
export const previewFrame = (page: Page) => page.frameLocator('[data-testid="site-preview-frame"]');
