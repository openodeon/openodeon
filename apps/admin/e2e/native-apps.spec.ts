// The native apps' screens: a notification drafted, counted, sent and reported
// through the fake push transport; push credentials entered without their secret ever showing
// again; the app's public link shared once it has an id; the builds screen's steps and a build
// started until it waits for a machine; a build machine's token shown once and revoked.
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, turnOn, url } from "./helpers.ts";
import { openOrg } from "./site.ts";

async function ok<T = Record<string, unknown>>(
  res: Awaited<ReturnType<APIRequestContext["get"]>>,
): Promise<T> {
  expect(res.ok(), `${res.url()}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** An event in English and French with an edition; returns where its app screens are. */
async function createEvent(page: Page, slug: string) {
  const org = process.env.ADMIN_E2E_ORG ?? "e2e-fest";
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
  await turnOn(page, event.id, ["app"]);
  return { eventId: event.id, app: `/o/${org}/e/${slug}/ed/${edition.id}/app` };
}

/** `{challenge}:{n}` whose sha256 starts with `bits` zero bits (the registration proof of work). */
function solve(challenge: string, bits: number): string {
  for (let n = 0; ; n++) {
    const h = createHash("sha256").update(`${challenge}:${n}`).digest();
    let zeros = 0;
    for (const b of h) {
      if (b === 0) {
        zeros += 8;
        continue;
      }
      zeros += Math.clz32(b) - 24;
      break;
    }
    if (zeros >= bits) return `${challenge}:${n}`;
  }
}

/** App installs registered as the apps do, each with a push token and notifications allowed. */
async function registerDevices(
  page: Page,
  eventId: string,
  installs: { platform: "ios" | "android"; locale: string }[],
) {
  for (const d of installs) {
    const { challenge, bits } = await ok<{ challenge: string; bits: number }>(
      await page.request.get(`${base()}/v1/devices/challenge?event=${eventId}`),
    );
    await ok(
      await page.request.post(`${base()}/v1/devices?event=${eventId}`, {
        headers: { "x-odeon-client": `${d.platform}/1.0.0 (build 1; proto 3)` },
        data: {
          pow: solve(challenge, bits),
          platform: d.platform,
          appVersion: "1.0.0",
          locale: d.locale,
          pushToken: randomBytes(32).toString("hex"),
          notificationsEnabled: true,
        },
      }),
    );
  }
}

test.beforeEach(async ({ page }) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
});

test("a notification is drafted, counted, sent after a confirmation, and reports its results", async ({
  page,
}) => {
  const fx = await createEvent(page, `pn-${Date.now().toString(36)}`);
  await registerDevices(page, fx.eventId, [
    { platform: "ios", locale: "en" },
    { platform: "ios", locale: "fr" },
    { platform: "android", locale: "en" },
  ]);

  await page.goto(url(`${fx.app}/notifications`));
  await page.getByTestId("notification-new").click();
  await page.getByRole("textbox", { name: /Title/ }).fill("Doors open at six");
  await page.getByRole("textbox", { name: "Message" }).fill("Gates A and B are open.");
  await expect(page.getByTestId("preview-ios")).toContainText("Doors open at six");
  await expect(page.getByTestId("audience-total")).toHaveText("3 phones");
  // Only Android phones: the count follows the filter.
  await page.getByRole("checkbox", { name: "iOS" }).uncheck();
  await expect(page.getByTestId("audience-total")).toHaveText("1 phone");
  await page.getByRole("checkbox", { name: "iOS" }).check();
  await expect(page.getByTestId("audience-total")).toHaveText("3 phones");
  await page.getByTestId("notification-save").click();
  await expect(page).toHaveURL(/notifications\/[0-9a-f-]{36}$/);

  await page.getByTestId("notification-send").click();
  const confirm = page.getByRole("alertdialog", { name: "Send this notification now?" });
  await expect(confirm.getByTestId("send-confirmation")).toContainText("Doors open at six");
  await expect(confirm).toContainText("3 phones now: 2 on iOS, 1 on Android.");
  // Nothing in French, and no credential for either platform.
  await expect(confirm.getByTestId("send-warnings")).toContainText("No French title or message");
  await expect(confirm.getByTestId("send-warnings")).toContainText("iOS has no push credential");
  await confirm.getByRole("button", { name: "Send to 3 phones" }).click();

  await expect(page.locator("header [data-state=sent]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("result-targeted")).toHaveText("3");
  await expect(page.getByTestId("result-sent")).toHaveText("3");
  await page.getByRole("button", { name: "Per phone…" }).click();
  const deliveries = page.getByRole("dialog", { name: "Deliveries per phone" });
  await expect(deliveries.getByRole("row")).toHaveCount(4);
  await page.keyboard.press("Escape");

  // A sent notification is copied to start again.
  await page.getByTestId("notification-copy").click();
  await expect(page.locator("header [data-state=draft]")).toBeVisible();
  await expect(page.getByRole("textbox", { name: /Title/ })).toHaveValue("Doors open at six");
});

test("push credentials are checked in the browser and their secrets never shown again", async ({
  page,
}) => {
  const fx = await createEvent(page, `cr-${Date.now().toString(36)}`);
  await page.goto(url(`${fx.app}/settings/push`));
  const ios = page.getByTestId("push-credential-ios");
  await ios.getByRole("button", { name: "Set up" }).click();
  const dialog = page.getByRole("dialog", { name: "Apple Push Notification key" });
  await dialog.getByRole("textbox", { name: /Key id/ }).fill("ABC123DEFG");
  await dialog.getByRole("textbox", { name: /Team id/ }).fill("TEAM123456");
  await dialog.getByRole("textbox", { name: /Bundle id/ }).fill("org.e2e.app");
  await dialog
    .getByRole("textbox", { name: "Key file (.p8)" })
    .fill("-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toContainText("This file holds a certificate or a public key");

  const p8 = generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  await dialog.getByRole("textbox", { name: "Key file (.p8)" }).fill(p8);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(ios).toContainText("ABC123DEFG");
  await expect(ios).toContainText("org.e2e.app");
  await expect(ios).toContainText("Ready");
  const body = p8.split("\n")[1]!;
  await expect(page.locator("body")).not.toContainText(body);
});

test("the builds screen says what each platform lacks, and a started build waits for a machine", async ({
  page,
}) => {
  const fx = await createEvent(page, `bd-${Date.now().toString(36)}`);
  await page.goto(url(`${fx.app}/settings`));
  await page.getByRole("textbox", { name: "iOS bundle id" }).fill("org.e2e.app");
  await page.getByRole("textbox", { name: "Name under the icon" }).fill("E2E Fest");
  await page.getByTestId("identity-save").click();
  const bundle = page
    .getByTestId("requirements-ios")
    .getByRole("listitem")
    .filter({ hasText: "Bundle id" });
  await expect(bundle).not.toHaveAttribute("data-missing");

  // The event has an app now: its public link is shared from the app's settings.
  await page.getByTestId("app-share").click();
  const share = page.getByRole("dialog", { name: "Share the app" });
  await expect(share.getByTestId("app-share-link")).toHaveValue(/\/app\/[0-9a-f-]{36}$/);
  await expect(share.getByRole("img", { name: "QR code of the app's link" })).toBeVisible();
  await expect(share.getByTestId("app-share-stores")).toContainText("offers no store");
  await page.keyboard.press("Escape");

  // The builds screen leads through each platform's steps: a card for each, and on
  // its own page iOS, which has its id and name and lacks its icon and its store account.
  await page.goto(url(`${fx.app}/builds`));
  await expect(page.getByTestId("lane-card-ios")).toHaveAttribute("data-next", "basics");
  await expect(page.getByTestId("lane-open-android")).toHaveText("Set up Android");
  await page.getByTestId("lane-open-ios").click();
  await expect(page).toHaveURL(/builds\/setup\/ios$/);
  const ios = page.getByTestId("lane-ios");
  await expect(ios.getByTestId("step-basics")).toHaveAttribute("data-next", "true");
  await expect(ios.getByTestId("lane-app-id-ios")).toHaveValue("org.e2e.app");
  await ios
    .getByTestId("step-testers")
    .getByRole("button", { name: "Build for TestFlight" })
    .click();
  await expect(ios.getByTestId("step-run-testers")).toBeDisabled();
  await expect(ios.getByTestId("step-testers")).toContainText("App Store Connect API key");
  // Review sends a build the store already has: with none, it names the step that makes one.
  await ios
    .getByTestId("step-review")
    .getByRole("button", { name: "Send for App Store review" })
    .click();
  await expect(ios.getByTestId("step-needs")).toContainText("Build for TestFlight first");
  await expect(ios.getByTestId("step-run-review")).toHaveCount(0);
  // No store account here, so no build of a step starts: a dry run, which only the API drafts,
  // is started by a person from its page.
  const draft = await ok<{ id: string }>(
    await page.request.post(`${base()}/v1/builds?event=${fx.eventId}`, {
      data: { platform: "ios", dryRun: true },
    }),
  );
  await page.goto(url(`${fx.app}/builds/${draft.id}`));
  await page.getByTestId("build-start").click();
  const confirm = page.getByRole("alertdialog", { name: "Start this build?" });
  await expect(confirm.getByTestId("build-start-confirmation")).toContainText(
    "of the app org.e2e.app from shell",
  );
  await confirm.getByRole("button", { name: "Start the dry run" }).click();
  await expect(page.locator("header [data-state=requested]")).toBeVisible();
  await expect(page.getByTestId("build-log")).toContainText(
    "Lines appear here once a build machine takes the build.",
  );
  await expect(page.getByTestId("manifest-summary")).toContainText("org.e2e.app");
  await expect(page.getByTestId("build-cancel")).toBeVisible();
});
