// A venue against the real stack: created with its edition in one step, a show added from an
// empty day of the calendar and dragged onto a day where it overlaps another show in the same
// room, two shows scheduled from the table in one write, and a published show's own page on the
// site process.
import { expect, test, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, toast, url } from "./helpers.ts";
import { startSite, type SiteProcess } from "./stack.ts";

test.describe.configure({ mode: "serial" });

const org = () => process.env.ADMIN_E2E_ORG ?? "e2e-fest";
const slug = `hall-${Date.now().toString(36)}`;

let page: Page;
let site: SiteProcess | null = null;
let eventId = "";
let editionId = "";
let placeId = "";
let openingId = "";

/** A session as the API lists it: named by its activity or its label. */
type Named = {
  id: string;
  label?: { en?: string };
  activityIds?: string[];
  status: string;
  startsAt: string;
  publishedAt?: string;
};
const nameOf = (s: Named) =>
  s.label?.en ?? (s.activityIds?.includes(openingId) ? "Opening night" : undefined);
/** The admin's sessions screen of the venue, under /admin. */
let shows = "";

async function ok<T = Record<string, unknown>>(
  res: Awaited<ReturnType<Page["request"]["get"]>>,
): Promise<T> {
  expect(res.ok(), `${res.url()}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}
const post = async (path: string, data: unknown) =>
  ok<{ id: string }>(await page.request.post(`${base()}${path}`, { data }));
const patch = async (path: string, data: unknown) =>
  ok(await page.request.patch(`${base()}${path}`, { data }));

test.beforeAll(async ({ browser }) => {
  page = await (
    await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: "Europe/Paris" })
  ).newPage();
});

test.afterAll(async () => {
  await site?.stop();
  await page.context().close();
});

test("a venue is created with its edition, without an edition step", async () => {
  await signIn(page, ownerEmail(), "?lang=en");
  await page.goto(url(`/o/${org()}/events/new`));
  await page.getByLabel("Name").fill("The Long Room");
  await page.getByLabel("Slug").fill(slug);
  await page.getByRole("radio", { name: /Year-round venue/ }).check();
  // The edition's time zone starts as the browser's.
  await expect(page.getByRole("button", { name: /^Time zone .*Europe\/Paris$/ })).toBeVisible();
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${slug}$`));

  const events = await ok<{ items: { id: string; slug: string; resolvedEditionId?: string }[] }>(
    await page.request.get(`${base()}/v1/events`),
  );
  const event = events.items.find((e) => e.slug === slug)!;
  eventId = event.id;
  editionId = event.resolvedEditionId!;
  expect(editionId).toMatch(/^[0-9a-f-]{36}$/);
  const editions = await ok<{ items: { startsOn?: string }[] }>(
    await page.request.get(`${base()}/v1/editions?event=${eventId}`),
  );
  expect(editions.items).toHaveLength(1);
  expect(editions.items[0]!.startsOn).toBeUndefined();
  shows = `/o/${org()}/e/${slug}/ed/${editionId}/c/sessions`;

  // A room, published in the edition, and a show already in it on Friday 5 March at 20:00.
  placeId = (await post(`/v1/places?event=${eventId}`, { name: { en: "Main hall" }, kind: "room" }))
    .id;
  await post("/v1/place-entries", { editionId, placeId, status: "published" });
  // Opening night is an activity with a page of its own; the matinee is a label alone.
  openingId = (
    await post(`/v1/activities?event=${eventId}`, {
      title: { en: "Opening night" },
      slug: { en: "opening-night" },
    })
  ).id;
  await post("/v1/sessions", {
    editionId,
    activityIds: [openingId],
    startsAt: "2027-03-05T19:00:00Z",
    endsAt: "2027-03-05T21:00:00Z",
    placeId,
  });
  await post("/v1/sessions", {
    editionId,
    label: { en: "Sunday matinee" },
    startsAt: "2027-03-14T14:00:00Z",
    endsAt: "2027-03-14T15:30:00Z",
    placeId,
  });
});

test("a show is added from an empty day of the calendar, in the room shown", async () => {
  await page.goto(url(`${shows}?view=calendar&month=2027-03&place=${placeId}`));
  await expect(page.locator('[data-cal-day="2027-03-05"]')).toContainText("Opening night");
  // An empty part of Wednesday 10 March.
  await page.locator('[data-cal-day="2027-03-10"]').click({ position: { x: 12, y: 100 } });
  await expect(page).toHaveURL(/\/c\/sessions\/new\?/);
  await page.getByLabel("Label").fill("Jazz night");
  await page.getByRole("radio", { name: /With a time/ }).check();
  await page.getByLabel("Starts").fill("2027-03-10T20:00");
  await page.getByLabel("Ends").fill("2027-03-10T22:00");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await expect(page.getByText("Main hall").first()).toBeVisible();
});

test("dragging the show onto another day moves it, and the calendar flags the overlap", async () => {
  await page.goto(url(`${shows}?view=calendar&month=2027-03`));
  const chip = page.locator('[data-cal-day="2027-03-10"]').getByText("Jazz night");
  await expect(chip).toBeVisible();
  await expect(page.getByText(/overlaps? at the same place/)).toHaveCount(0);
  const from = (await chip.boundingBox())!;
  const to = (await page.locator('[data-cal-day="2027-03-05"]').boundingBox())!;
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height - 12, { steps: 12 });
  await page.mouse.up();
  await toast(page, /Moved “Jazz night” to/);
  await expect(page.locator('[data-cal-day="2027-03-05"]')).toContainText("Jazz night");
  await expect(page.getByText("1 overlap at the same place")).toBeVisible();
  // Each of the two says what it overlaps.
  await expect(
    page.getByRole("link", { name: /Jazz night.*Overlaps Opening night at the same place/ }),
  ).toBeVisible();
  // The move kept the time of day.
  const moved = await ok<{ items: Named[] }>(
    await page.request.get(`${base()}/v1/sessions?edition=${editionId}`),
  );
  expect(moved.items.find((s) => nameOf(s) === "Jazz night")!.startsAt).toBe(
    "2027-03-05T19:00:00Z",
  );
});

test("two shows are scheduled from the table in one write", async () => {
  await page.goto(url(`${shows}?view=list`));
  for (const name of ["Jazz night", "Sunday matinee"])
    await page.getByRole("checkbox", { name: `Select ${name}` }).check();
  await page.getByRole("button", { name: "Publish at…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish 2 items at a time" });
  await dialog.getByLabel("Publish at").fill("2027-01-15T10:00");
  await dialog.getByRole("button", { name: "Schedule" }).click();
  await toast(page, "2 items scheduled.");
  const list = await ok<{
    items: Named[];
  }>(await page.request.get(`${base()}/v1/sessions?edition=${editionId}`));
  for (const name of ["Jazz night", "Sunday matinee"]) {
    const s = list.items.find((x) => nameOf(x) === name)!;
    expect(s.status, name).toBe("published");
    // 10:00 in Paris.
    expect(s.publishedAt, name).toBe("2027-01-15T09:00:00Z");
  }
  expect(list.items.find((x) => nameOf(x) === "Opening night")!.status).toBe("draft");
});

test("a published show's activity has its own page on the website", async () => {
  const opening = (
    await ok<{ items: Named[] }>(
      await page.request.get(`${base()}/v1/sessions?edition=${editionId}`),
    )
  ).items.find((s) => nameOf(s) === "Opening night")!;
  await post(`/v1/sessions/${opening.id}/publish`, {});
  // The activity is shown once its entry in the edition is published.
  const entries = await ok<{ items: { id: string; activityId: string }[] }>(
    await page.request.get(`${base()}/v1/activity-entries?edition=${editionId}`),
  );
  const entry = entries.items.find((e) => e.activityId === openingId)!;
  await post(`/v1/activity-entries/${entry.id}/publish`, {});
  const programme = await post(`/v1/pages?event=${eventId}`, {
    slug: { en: "whats-on" },
    title: { en: "What's on" },
    status: "published",
    blocks: [
      {
        id: "agenda",
        type: "schedule@1",
        variant: "agenda",
        props: { query: { source: "sessions", sort: "start" } },
      },
    ],
  });
  await patch(`/v1/site?event=${eventId}`, {
    title: { en: "The Long Room" },
    homePageId: programme.id,
    detailPages: { activities: programme.id },
  });
  await post(`/v1/site/publish?event=${eventId}`, {});

  site = await startSite({ apiUrl: base(), event: slug });
  await expect
    .poll(
      async () => {
        const res = await fetch(`${site!.url}/whats-on/opening-night`);
        return res.ok ? await res.text() : `${res.status}`;
      },
      { timeout: 30_000, intervals: [250, 500, 1000] },
    )
    .toContain("Opening night");
  const html = await (await fetch(`${site.url}/whats-on/opening-night`)).text();
  expect(html).toContain("Main hall");
  // The scheduled shows are not on the website yet.
  expect(await (await fetch(`${site.url}/whats-on`)).text()).not.toContain("Jazz night");
});
