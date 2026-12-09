// Screenshots of the main screens in light and dark, for review. Runs only when
// ADMIN_E2E_SCREENSHOTS names a directory; after admin.spec.ts, whose data it shows.
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ownerEmail, signIn, turnOn, url } from "./helpers.ts";

const dir = process.env.ADMIN_E2E_SCREENSHOTS;

test.skip(!dir, "set ADMIN_E2E_SCREENSHOTS to take screenshots");

for (const variant of ["light", "dark"] as const) {
  test(`main screens, ${variant}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      colorScheme: variant === "dark" ? "dark" : "light",
    });
    const page = await context.newPage();
    await signIn(page, ownerEmail(), "?lang=en");
    await expect(page).toHaveURL(/\/admin\/o\//);
    // The organization route made it the session's active one once its page shows.
    await expect(page.locator("h1").first()).toBeVisible();
    const org = process.env.ADMIN_E2E_ORG ?? "e2e-fest";
    const api = process.env.ADMIN_E2E_BASE_URL;
    const event = (await (await page.request.get(`${api}/v1/events`)).json()).items.find(
      (e: { slug: string }) => e.slug === "summer-fest",
    );
    await turnOn(page, event.id);
    const edition = (await (await page.request.get(`${api}/v1/editions?event=${event.id}`)).json())
      .items[0];
    const sessions = (
      await (await page.request.get(`${api}/v1/sessions?edition=${edition.id}`)).json()
    ).items;
    const collection = (
      await (await page.request.get(`${api}/v1/collections?event=${event.id}`)).json()
    ).items[0];
    const ed = `/o/${org}/e/summer-fest/ed/${edition.id}`;
    const get = async (path: string) => (await page.request.get(`${api}${path}`)).json();
    const media = (await get("/v1/media")).items;
    const imports = (await get(`/v1/imports?event=${event.id}`)).items;
    const participants = (await get(`/v1/participants?event=${event.id}`)).items;
    // An import left at its preview, to show the mapping and the preview.
    const draft = await (
      await page.request.post(`${api}/v1/imports?event=${event.id}`, {
        data: {
          editionId: edition.id,
          target: "participants",
          content: "Name,Kind,Website\nEve Ensemble,group,https://eve.example\n,person,\n",
        },
      })
    ).json();
    await page.request.post(`${api}/v1/imports/${draft.id}/preview`);
    const carla =
      participants.find((p: { name: { en?: string } }) => p.name.en === "Carla Quartet") ??
      participants[0];
    const shots: [string, string, (() => Promise<void>)?][] = [
      ["sessions-list", `${ed}/c/sessions`],
      [
        "session-form-fr",
        `${ed}/c/sessions/${sessions.find((s: { label?: { fr?: string } }) => s.label?.fr)?.id ?? sessions[0].id}`,
        async () => {
          await page.getByRole("radio").nth(1).click();
        },
      ],
      ["collection-builder", `${ed}/collections/${collection.id}`],
      ["activities", `${ed}/activities`],
      ["activity-types", `/o/${org}/e/summer-fest/settings/activities`],
      ["lineup", `${ed}/lineup`],
      ["members", `/o/${org}/members`],
      ["media-library", `${ed}/media`],
      [
        "media-library-list",
        `${ed}/media`,
        async () => {
          await page
            .getByRole("radio", { name: /List|ʟɪsᴛ|‮/ })
            .last()
            .click();
        },
      ],
      ["media-item", `${ed}/media/${media[0].id}`],
      ["imports", `${ed}/import`],
      ["import-applied", `${ed}/import/${imports.at(-1).id}`],
      ["import-mapping", `${ed}/import/${draft.id}`],
      ["translations", `${ed}/translations`],
      [
        "translations-all",
        `${ed}/translations`,
        async () => {
          await page.getByRole("radio").nth(4).click();
          await page.getByTestId("unit").first().waitFor();
        },
      ],
      ["glossary", `${ed}/glossary`],
      ["site-strings", `${ed}/strings/site`],
      ["app-strings", `${ed}/strings/app`],
      ["audit", `/o/${org}/audit`],
      [
        "participant-audit",
        `${ed}/c/participants/${carla.id}`,
        async () => {
          await page.getByRole("tab").nth(1).click();
        },
      ],
      ["mcp", `/o/${org}/mcp`],
    ];
    for (const [name, path, before] of shots) {
      await page.goto(url(path));
      await page.waitForLoadState("networkidle");
      await expect(page.locator("h1").first()).toBeVisible();
      await before?.();
      await page.screenshot({ path: join(dir!, `${name}-${variant}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 820, height: 1000 });
    for (const [name, path] of [
      ["sessions-list", `${ed}/c/sessions`],
      ["media-library", `${ed}/media`],
      ["translations", `${ed}/translations`],
      ["import-mapping", `${ed}/import/${draft.id}`],
    ] as const) {
      await page.goto(url(path));
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: join(dir!, `${name}-tablet-${variant}.png`) });
    }
    await context.close();
  });
}
