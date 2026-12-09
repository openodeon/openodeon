/**
 * A website to edit, written through the API as an organizer's script would: an event, an edition,
 * a home page with a hero (and an image, when a media item is given), and the site document.
 */
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { base, orgActive, url } from "./helpers.ts";

export interface SiteFixture {
  eventId: string;
  slug: string;
  editionId: string;
  homeId: string;
  /** The editor of the home page, under /admin. */
  editorPath: string;
}

async function ok<T = Record<string, unknown>>(
  res: Awaited<ReturnType<APIRequestContext["get"]>>,
): Promise<T> {
  expect(res.ok(), `${res.url()}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** Opens the organization, which makes it the session's active one for /v1. */
export async function openOrg(page: Page, org = process.env.ADMIN_E2E_ORG ?? "e2e-fest") {
  await page.goto(url(`/o/${org}`));
  await expect(page.locator("h1").first()).toBeVisible();
  await orgActive(page);
}

/** A media item uploaded from a small PNG; returns its id. */
export async function uploadImage(page: Page): Promise<string> {
  // 2x2 opaque pixels.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==",
    "base64",
  );
  const media = await ok<{ id: string }>(
    await page.request.post(`${base()}/v1/media/upload`, {
      multipart: { file: { name: "pixel.png", mimeType: "image/png", buffer: png } },
    }),
  );
  return media.id;
}

export async function createSite(
  page: Page,
  o: { slug: string; heading: string; imageId?: string; org?: string },
): Promise<SiteFixture> {
  const api = base();
  const org = o.org ?? process.env.ADMIN_E2E_ORG ?? "e2e-fest";
  const event = await ok<{ id: string }>(
    await page.request.post(`${api}/v1/events`, {
      data: {
        name: { en: "Fest" },
        slug: o.slug,
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      },
    }),
  );
  const edition = await ok<{ id: string }>(
    await page.request.post(`${api}/v1/editions?event=${event.id}`, {
      data: {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
    }),
  );
  const blocks = [
    { id: "hero1", type: "hero@1", variant: "minimal", props: { heading: { en: o.heading } } },
    ...(o.imageId
      ? [{ id: "image1", type: "image@1", props: { items: [{ id: "i1", imageId: o.imageId }] } }]
      : []),
  ];
  const home = await ok<{ id: string }>(
    await page.request.post(`${api}/v1/pages?event=${event.id}`, {
      data: {
        slug: { en: "home" },
        title: { en: "Home" },
        blocks,
      },
    }),
  );
  await ok(
    await page.request.patch(`${api}/v1/site?event=${event.id}`, {
      data: { title: { en: `Site ${o.slug}` }, homePageId: home.id },
    }),
  );
  return {
    eventId: event.id,
    slug: o.slug,
    editionId: edition.id,
    homeId: home.id,
    editorPath: `/o/${org}/e/${o.slug}/ed/${edition.id}/site/pages/${home.id}`,
  };
}

/** The preview frame of the page editor. */
export const previewFrame = (page: Page) => page.frameLocator('[data-testid="site-preview-frame"]');
