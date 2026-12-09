// The second pass's screens against a real server, after admin.spec.ts (its event and edition):
// the media library (uploads, upload from a URL, alternative text in two languages, unused media),
// CSV and ICS imports with a re-import that updates, the translation view (missing, outdated,
// confirmed, XLIFF export and import, glossary terms), interface string overrides, the audit log,
// and a translator who can use the translation view only.
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { orgActive, ownerEmail, signIn, toast, turnOn, url } from "./helpers.ts";

test.describe.configure({ mode: "serial" });

const api = () => process.env.ADMIN_E2E_BASE_URL!;
const org = () => process.env.ADMIN_E2E_ORG ?? "e2e-fest";
let page: Page;
let ed = "";
let eventId = "";
let imageServer: Server;
let imageUrl = "";

/** A small PNG of one colour, so each upload is a distinct, decodable image. */
function png(r: number, g: number, b: number, size = 8): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const x of buf) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(size).fill([r, g, b]).flat())]);
  const raw = Buffer.concat(Array(size).fill(row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  imageServer = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "image/png" });
    res.end(png(30, 160, 60, 16));
  });
  await new Promise<void>((r) => imageServer.listen(0, "127.0.0.1", r));
  const a = imageServer.address();
  imageUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}/photo.png`;
  await signIn(page, ownerEmail());
  await expect(page.locator("h1").first()).toBeVisible();
  await orgActive(page);
  const event = (await (await page.request.get(`${api()}/v1/events`)).json()).items.find(
    (e: { slug: string }) => e.slug === "summer-fest",
  );
  eventId = event.id;
  // The site texts screen needs the website on.
  await turnOn(page, eventId, ["site"]);
  const edition = (await (await page.request.get(`${api()}/v1/editions?event=${eventId}`)).json())
    .items[0];
  ed = `/o/${org()}/e/summer-fest/ed/${edition.id}`;
  await page.goto(url(ed));
});

test.afterAll(async () => {
  imageServer?.close();
  await page.context().close();
});

const sidebar = () => page.getByRole("navigation", { name: "Main navigation" });
/** Opens a screen from the sidebar: its section in the rail, then its entry. */
const open = async (section: string, name: string) => {
  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: section, exact: true })
    .click();
  await sidebar().getByRole("link", { name, exact: true }).click();
};

test.describe("media library", () => {
  test("uploads two images and adds one from a URL", async () => {
    await open("Content", "Media");
    await expect(page.getByRole("heading", { level: 1, name: "Media library" })).toBeVisible();
    // What the specs before this one put in the organization's library (a banner's image).
    const before = (await (await page.request.get(`${api()}/v1/media`)).json()).items.length;
    await expect(page.getByTestId("media-tile")).toHaveCount(before);
    await page.locator("main input[type=file]").setInputFiles([
      { name: "red.png", mimeType: "image/png", buffer: png(200, 30, 30) },
      { name: "blue.png", mimeType: "image/png", buffer: png(30, 30, 200) },
    ]);
    await toast(page, "2 files added to the library.");
    await expect(page.getByTestId("media-tile")).toHaveCount(before + 2);
    // A type the library refuses: the server's code, translated.
    await page.locator("main input[type=file]").setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not an image"),
    });
    await expect(page.getByText(/notes\.txt: This file type is not supported/)).toBeVisible();

    await page.getByRole("button", { name: "Add from a URL" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a file from a URL" });
    await dialog.getByLabel("Address of the file").fill(imageUrl);
    await dialog.getByLabel("Alternative text (English)").fill("Green field");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await toast(page, "Added to the library.");
    await expect(page.getByTestId("media-tile")).toHaveCount(before + 3);
    // Thumbnails come from the signed variant URLs.
    const src = await page.getByTestId("media-tile").first().locator("img").getAttribute("src");
    expect(src).toMatch(/\/v1\/media-files\/.+\/w160-h160-cover\.webp$/);
    expect((await page.request.get(new URL(src!, api()).href)).status()).toBe(200);
    // Two images have no alternative text yet; it shows on their tiles.
    await expect(
      page.getByTestId("media-tile").filter({ hasText: "No alternative text" }),
    ).toHaveCount(2);
  });

  test("edits alternative text in two languages", async () => {
    await page
      .getByTestId("media-tile")
      .filter({ hasText: "No alternative text" })
      .first()
      .getByRole("link")
      .click();
    await expect(page.getByText("image/png", { exact: true })).toBeVisible();
    await page.getByLabel("Alternative text").fill("Red square");
    await page.getByRole("radio", { name: /^French/ }).click();
    await page.getByLabel("Alternative text").fill("Carré rouge");
    await page.getByRole("button", { name: "Save" }).click();
    await toast(page, "Saved.");
    await expect(page.getByRole("heading", { level: 1, name: "Red square" })).toBeVisible();
    await page.reload();
    await page.getByRole("radio", { name: /^French/ }).click();
    await expect(page.getByLabel("Alternative text")).toHaveValue("Carré rouge");
  });

  test("lists unused media and deletes one", async () => {
    await page.getByRole("link", { name: "Media library" }).click();
    await page.getByRole("switch", { name: "Unused only" }).click();
    await expect(page.getByTestId("media-tile")).toHaveCount(3);
    const tile = page.getByTestId("media-tile").filter({ hasText: "Green field" });
    await tile.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Delete the selected unused media" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await toast(page, "1 item deleted.");
    await expect(page.getByTestId("media-tile")).toHaveCount(2);
  });

  test("warns before deleting media in use", async () => {
    const media = (await (await page.request.get(`${api()}/v1/media`)).json()).items;
    const red = media.find((m: { alt?: { en?: string } }) => m.alt?.en === "Red square");
    const res = await page.request.post(`${api()}/v1/activities?event=${eventId}`, {
      data: { title: { en: "Red film" }, imageId: red.id },
    });
    expect(res.status()).toBe(201);
    const activity = await res.json();
    await page.goto(url(`${ed}/media/${red.id}`));
    await expect(page.getByText("In use by these items:")).toBeVisible();
    await page.getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("This item is in use.");
    // Where it is used, linking to the activity's editor.
    const usage = dialog.getByTestId("media-usage");
    await expect(usage).toContainText("Activity");
    await expect(usage).toContainText("Image");
    await expect(usage.getByRole("link")).toHaveAttribute(
      "href",
      new RegExp(`/c/activities/${activity.id}$`),
    );
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });
});

const CSV = (dan: string) =>
  [
    "ID,Name,Nom,Bio,Genre",
    "p1,Carla Quartet,Quatuor Carla,Jazz from Lyon with the Carla Quartet,jazz|soul",
    `p2,${dan},Duo Dan,Folk songs,folk`,
  ].join("\r\n");

async function mapParticipants() {
  const field = (n: string) => page.getByTestId(`map-${n}`);
  await page.getByLabel("Key column").selectOption("ID");
  // Name: English from "Name", French from "Nom".
  const name = field("name");
  if ((await name.getByLabel("Column").count()) === 0)
    await name.getByRole("button", { name: "Add a source" }).click();
  await name.getByLabel("Column").first().selectOption("Name");
  if ((await name.getByLabel("Column").count()) < 2)
    await name.getByRole("button", { name: "Add a language" }).click();
  await name.getByLabel("Column").nth(1).selectOption("Nom");
  await name.getByLabel("Language").nth(1).selectOption({ label: "French" });
  // Kind: one value for every row.
  const kind = field("kind");
  if ((await kind.getByLabel("From").count()) === 0)
    await kind.getByRole("button", { name: "Add a source" }).click();
  await kind.getByLabel("From").selectOption({ label: "Fixed value" });
  await kind.getByLabel("Value").selectOption({ label: "Group" });
  // Tags: the "Genre" group, split on |, created when missing.
  const tags = field("tagIds");
  if ((await tags.getByLabel("Column").count()) === 0)
    await tags.getByRole("button", { name: "Add a source" }).click();
  await tags.getByLabel("Column").selectOption("Genre");
  await tags.getByLabel("Tag group").fill("genre");
  await tags.getByLabel("Separator in a cell").fill("|");
  await tags.getByRole("checkbox", { name: "Create the missing ones" }).check();
}

test.describe("import", () => {
  test("imports participants from CSV with languages and tags", async () => {
    await open("Content", "Import");
    await page.getByLabel("Import into").selectOption({ label: "Participants" });
    await page.locator("main input[type=file]").setInputFiles({
      name: "lineup.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(CSV("Dan Duo")),
    });
    await expect(page.getByText("Columns of the file")).toBeVisible();
    await expect(page.getByRole("row", { name: /^Name Carla Quartet/ })).toBeVisible();
    await mapParticipants();
    await page.getByRole("button", { name: "Preview" }).click();
    const totals = page.getByTestId("import-totals");
    await expect(totals).toContainText("New");
    await expect(totals.locator("dd").nth(1)).toHaveText("2");
    await expect(page.getByText(/Tags: 3/)).toBeVisible();
    await page.getByRole("button", { name: "Apply" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Apply" }).click();
    const result = page.getByTestId("import-result");
    await expect(result).toBeVisible({ timeout: 30_000 });
    await expect(result.locator("dd").first()).toHaveText("2");
    // Row by row: each row's item links to its editor, and the tags rows created are listed.
    const items = result.getByTestId("import-item");
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText("Created");
    await expect(items.first()).toContainText("p1");
    await result.getByLabel("Show").selectOption({ label: "Items created by name" });
    await expect(items).toHaveCount(3);
    await expect(result.getByRole("link", { name: "soul" })).toBeVisible();
    await result.getByLabel("Show").selectOption({ label: "Every row" });
    await result.getByRole("link", { name: "Carla Quartet" }).click();
    await expect(page).toHaveURL(/\/c\/participants\/[0-9a-f-]{36}$/);
    await page.goBack();
    await expect(result).toBeVisible();
    await result.getByRole("link", { name: "See the Participants" }).click();
    await expect(page.getByRole("row", { name: /Carla Quartet/ })).toBeVisible();
    // The list searches on the server, in every language: the French name finds it.
    const search = page.getByRole("searchbox", { name: "Search" });
    await search.fill("quatuor");
    await expect(page.getByRole("row", { name: /Dan Duo/ })).toHaveCount(0);
    await expect(page.getByRole("row", { name: /Carla Quartet/ })).toBeVisible();
    await search.fill("");
    await expect(page.getByRole("row", { name: /Dan Duo/ })).toBeVisible();
  });

  test("re-imports a changed file: rows update their items", async () => {
    await open("Content", "Import");
    await page.getByRole("row").filter({ hasText: "Applied" }).first().getByRole("link").click();
    const rerun = page.getByRole("region", { name: "Import a new version of this file" });
    await expect(rerun).toBeVisible();
    await rerun.locator("input[type=file]").setInputFiles({
      name: "lineup-v2.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(CSV("Dan Trio")),
    });
    await toast(page, "New import created with the same mapping.");
    await page.getByRole("button", { name: "Preview" }).click();
    const totals = page.getByTestId("import-totals");
    await expect(totals.locator("dd").nth(1)).toHaveText("0");
    await expect(totals.locator("dd").nth(2)).toHaveText("1");
    await expect(totals.locator("dd").nth(3)).toHaveText("1");
    await page.getByRole("button", { name: "Apply" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Apply" }).click();
    const result = page.getByTestId("import-result");
    await expect(result).toBeVisible({ timeout: 30_000 });
    await result.getByLabel("Show").selectOption({ label: "Updated" });
    await expect(result.getByTestId("import-item")).toHaveCount(1);
    await expect(result.getByRole("link", { name: "Dan Trio" })).toBeVisible();
    const list = await (
      await page.request.get(`${api()}/v1/participants?event=${eventId}&limit=500`)
    ).json();
    const names = list.items.map((p: { name: { en?: string } }) => p.name.en);
    expect(names).toContain("Dan Trio");
    expect(names).not.toContain("Dan Duo");
  });

  test("imports an ICS calendar with its fixed mapping", async () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:talk-1@example.test",
      "SUMMARY:Opening talk",
      "DTSTART:20270709T160000Z",
      "DTEND:20270709T170000Z",
      "LOCATION:Main stage",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:talk-2@example.test",
      "SUMMARY:Closing talk",
      "DTSTART:20270711T160000Z",
      "DTEND:20270711T170000Z",
      "LOCATION:Main stage",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    await open("Content", "Import");
    await page.getByLabel("Import into").selectOption({ label: "Sessions" });
    await page.locator("main input[type=file]").setInputFiles({
      name: "talks.ics",
      mimeType: "text/calendar",
      buffer: Buffer.from(ics),
    });
    await expect(page.getByLabel("Key column")).toHaveValue("UID");
    await page.getByRole("button", { name: "Preview" }).click();
    await expect(page.getByTestId("import-totals").locator("dd").nth(1)).toHaveText("2");
    await page.getByRole("button", { name: "Apply" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Apply" }).click();
    await expect(page.getByTestId("import-result")).toBeVisible({ timeout: 30_000 });
    await open("Content", "Import");
    await expect(page.getByRole("row", { name: /ics/i }).first()).toContainText("Applied");
  });
});

test.describe("translations", () => {
  test("a glossary term, and the tester", async () => {
    await open("Content", "Glossary");
    await page.getByRole("button", { name: "New term" }).click();
    const d = page.getByRole("dialog");
    await d.getByRole("textbox", { name: /^Term/ }).fill("Quartet");
    await d.getByRole("checkbox", { name: "French" }).check();
    await d.getByLabel("Note for translators").fill("Band name");
    await d.getByRole("button", { name: "Create" }).click();
    await toast(page, "Saved.");
    await expect(page.getByTestId("glossary-term")).toContainText("Quartet");
    await page.getByLabel("Text", { exact: true }).fill("The Carla Quartet plays tonight.");
    await page.getByRole("button", { name: "Find terms" }).click();
    await expect(page.getByTestId("glossary-matches")).toContainText("Keep “Quartet” as it is");
  });

  test("translates missing units, with the glossary term marked", async () => {
    await open("Content", "Translations");
    await expect(page.getByTestId("progress-fr")).toBeVisible();
    await page.getByLabel("Kind of item").selectOption({ label: "Participant" });
    const unit = page
      .getByTestId("unit")
      .filter({ has: page.getByTestId("unit-source").filter({ hasText: "Jazz from Lyon" }) });
    await expect(unit.locator("mark", { hasText: "Quartet" })).toBeVisible();
    await expect(unit.getByTestId("glossary-hit")).toContainText("Keep “Quartet” as it is");
    await unit.getByRole("textbox").fill("Du jazz de Lyon avec le Carla Quartet");
    await unit.getByRole("button", { name: "Save" }).click();
    await expect(unit.locator("[data-result=written]")).toBeVisible();
    // Keyboard: Ctrl+Enter saves and moves on.
    const next = page
      .getByTestId("unit")
      .filter({ has: page.getByTestId("unit-source").filter({ hasText: "Folk songs" }) });
    await next.getByRole("textbox").fill("Chansons folk");
    await next.getByRole("textbox").press("Control+Enter");
    await expect(next.locator("[data-result=written]")).toBeVisible();
  });

  test("an edited source makes its translation outdated; it can be confirmed", async () => {
    const list = await (
      await page.request.get(`${api()}/v1/participants?event=${eventId}&limit=500`)
    ).json();
    const carla = list.items.find((p: { name: { en?: string } }) => p.name.en === "Carla Quartet");
    // A field is written whole: the French text is sent unchanged, so it stays as it was.
    const res = await page.request.patch(`${api()}/v1/participants/${carla.id}`, {
      data: { bio: { ...carla.bio, en: "Jazz from Lyon with the Carla Quartet!" } },
    });
    expect(res.status()).toBe(200);
    await page.getByRole("button", { name: "Reload the list" }).click();
    await page.getByRole("radio", { name: "Outdated" }).click();
    const unit = page.getByTestId("unit").filter({ hasText: "Jazz from Lyon" });
    await expect(unit).toHaveAttribute("data-state", "outdated");
    await unit.getByRole("button", { name: "Still correct" }).click();
    await expect(unit.locator("[data-result=confirmed]")).toBeVisible();
  });

  test("exports XLIFF and imports it back", async () => {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export" }).click();
    await page.getByRole("menuitem", { name: "XLIFF 2.0, missing and outdated only" }).click();
    const file = await (await download).path();
    const xliff = readFileSync(file, "utf8");
    expect(xliff).toContain('trgLang="fr"');
    // Translate the first missing unit in the file, as an agency would.
    const filled = xliff.replace(
      /(<source xml:space="preserve">([^<]*)<\/source>)(\s*<\/segment>)/,
      (_m, src: string, text: string, end: string) =>
        `${src}<target xml:space="preserve">[fr] ${text}</target>${end}`,
    );
    expect(filled).not.toBe(xliff);
    const path = join(tmpdir(), `odeon-e2e-${Date.now()}.xlf`);
    writeFileSync(path, filled);
    await page.getByRole("button", { name: "Import a file" }).click();
    await page.getByRole("dialog").locator("input[type=file]").setInputFiles(path);
    const report = page.getByTestId("translation-report");
    await expect(report).toContainText("Import finished");
    await expect(report).toContainText("Saved 1");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
  });

  test("an interface string with a missing placeholder is refused", async () => {
    await open("Site", "Site texts");
    await page.getByLabel("Language", { exact: true }).selectOption({ label: "In French" });
    await page.getByPlaceholder("Search by text or id").fill("site.language.banner.text");
    const row = page.getByTestId("string-message");
    await expect(row).toHaveCount(1);
    await row.getByLabel("Your text").fill("Cette page existe aussi.");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(row.getByText(/Use exactly the placeholders/)).toBeVisible();
    await row.getByLabel("Your text").fill("Cette page se lit en {language}.");
    await row.getByRole("button", { name: "Save" }).click();
    await toast(page, "Saved.");
    await expect(row.getByText("Changed", { exact: true })).toBeVisible();
  });
});

test.describe("audit log", () => {
  test("lists what was done, with filters", async () => {
    await open("Organization", "Audit log");
    await expect(page.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible();
    await expect(page.getByTestId("audit-entry").first()).toBeVisible();
    await page.getByLabel("Kind of item").selectOption({ label: "Glossary term" });
    const entry = page.getByTestId("audit-entry").first();
    await expect(entry).toContainText("created");
    await expect(entry).toContainText("Quartet");
    await expect(entry).toContainText("Admin");
    await page.getByLabel("Kind of item").selectOption({ label: "Any kind" });
    await page.getByLabel("Source").selectOption({ label: "Job" });
    await expect(page.getByTestId("audit-entry").first()).toContainText("Job");
    await page.getByLabel("Source").selectOption({ label: "Any source" });
    await page.getByLabel("Action", { exact: true }).fill("media.update");
    await expect(page.getByTestId("audit-entry").first()).toContainText("Red square");
  });

  test("an item's page has its own audit log tab", async () => {
    const list = await (
      await page.request.get(`${api()}/v1/participants?event=${eventId}&limit=500`)
    ).json();
    const carla = list.items.find((p: { name: { en?: string } }) => p.name.en === "Carla Quartet");
    await page.goto(url(`${ed}/c/participants/${carla.id}`));
    await page.getByRole("tab", { name: "Audit log" }).click();
    const entries = page.getByTestId("audit-entry");
    await expect(entries.first()).toBeVisible();
    await expect(page.getByRole("tabpanel")).toContainText("translation confirmed");
    await expect(page.getByRole("tabpanel")).toContainText("Biography");
  });
});

test("a translator uses the translation view only", async () => {
  await page.goto(url(`/o/${org()}/members`));
  await page.getByLabel("Email address").fill("translator@e2e.test");
  await page.getByLabel("Role", { exact: true }).selectOption({ label: "Translator" });
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await toast(page, "Invitation created for translator@e2e.test.");
  const tr = await (
    await page
      .context()
      .browser()!
      .newContext({ viewport: { width: 1280, height: 860 } })
  ).newPage();
  await signIn(tr, "translator@e2e.test");
  await tr.getByRole("button", { name: "Accept" }).click();
  await expect(tr).toHaveURL(new RegExp(`/o/${org()}$`));
  await tr.getByRole("link", { name: /^Summer Fest\b/ }).click();
  // The edition's overview sends a translator to the translation view.
  await expect(tr).toHaveURL(/\/translations$/);
  await expect(tr.getByRole("heading", { level: 1, name: "Translations" })).toBeVisible();
  const nav = tr.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Import" })).toHaveCount(0);
  const sections = tr.getByRole("navigation", { name: "Sections" });
  await sections.getByRole("link", { name: "Organization", exact: true }).click();
  await expect(nav.getByRole("link", { name: "Members" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await sections.getByRole("link", { name: "Content", exact: true }).click();
  await nav.getByRole("link", { name: "Translations" }).click();
  const unit = tr.getByTestId("unit").first();
  await unit.getByRole("textbox").fill("Traduction");
  await unit.getByRole("button", { name: "Save" }).click();
  await expect(unit.locator("[data-result]")).toBeVisible();
  // Content and media are read-only for a translator.
  await tr.goto(url(`${ed}/media`));
  await expect(tr.getByText("Your role can view media but not change it.")).toBeVisible();
  await expect(tr.locator("main input[type=file]")).toHaveCount(0);
  await tr.goto(url(`${ed}/import`));
  await expect(tr.getByText("Your role does not run imports.")).toBeVisible();
  await tr.context().close();
});
