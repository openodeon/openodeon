// The site editor's preview frame, in WebKit (site.spec.ts draws it in Chromium): preview.html in
// `<iframe sandbox="allow-scripts">` has an opaque origin, which each engine treats its own way.
// It loads its module script, stylesheet and fonts from /admin/assets/ in CORS mode and images
// from the media route, cannot use storage, and talks to the editor through postMessage both
// ways. The admin compiles WebAssembly under its policy.
import { expect, test } from "@playwright/test";
import { base, createEvent, ok, previewFrame, url } from "./helpers.ts";

test("the sandboxed preview frame renders, loads its assets and talks to the editor", async ({
  page,
}) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    const text = m.text();
    // Only refusals count.
    if (m.type() !== "error") return;
    if (/Content[- ]Security[- ]Policy|CSP/i.test(text)) violations.push(text);
  });
  // A home page with a hero and an image, written through the API.
  const event = await createEvent(page, "frame");
  // 2x2 opaque pixels.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==",
    "base64",
  );
  const image = await ok<{ id: string }>(
    await page.request.post(`${base()}/v1/media/upload`, {
      multipart: { file: { name: "pixel.png", mimeType: "image/png", buffer: png } },
    }),
  );
  const home = await ok<{ id: string }>(
    await page.request.post(`${base()}/v1/pages?event=${event.eventId}`, {
      data: {
        slug: { en: "home" },
        title: { en: "Home" },
        blocks: [
          {
            id: "hero1",
            type: "hero@1",
            variant: "minimal",
            props: { heading: { en: "Frame check" } },
          },
          { id: "image1", type: "image@1", props: { items: [{ id: "i1", imageId: image.id }] } },
        ],
      },
    }),
  );
  await ok(
    await page.request.patch(`${base()}/v1/site?event=${event.eventId}`, {
      data: { title: { en: "Fest" }, homePageId: home.id },
    }),
  );
  await page.goto(url(`${event.path}/site/pages/${home.id}`));
  const frame = previewFrame(page);
  await expect(frame.locator("h1")).toHaveText("Frame check", { timeout: 30_000 });

  const doc = page.frames().find((f) => f.url().endsWith("/admin/preview.html"))!;
  const inside = await doc.evaluate(async () => {
    await document.fonts.ready;
    const img = document.querySelector<HTMLImageElement>('[data-block-id="image1"] img');
    if (img && !img.complete)
      await new Promise((r) => {
        img.addEventListener("load", r);
        img.addEventListener("error", r);
      });
    const storage = (s: () => Storage) => {
      try {
        s().getItem("x");
        return "ok";
      } catch {
        return "throws";
      }
    };
    return {
      origin: self.origin,
      image: img?.naturalWidth ?? -1,
      fonts: [...document.fonts].filter((f) => f.status === "loaded").length,
      sheet: getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() !== "",
      localStorage: storage(() => localStorage),
      sessionStorage: storage(() => sessionStorage),
      scripts: [...document.scripts].filter((s) => s.src).map((s) => new URL(s.src).pathname),
    };
  });
  expect(inside.origin).toBe("null");
  expect(inside.image).toBeGreaterThan(0);
  expect(inside.fonts).toBeGreaterThan(0);
  expect(inside.sheet).toBe(true);
  expect(inside.localStorage).toBe("throws");
  expect(inside.sessionStorage).toBe("throws");
  expect(inside.scripts).toEqual([
    expect.stringMatching(/^\/admin\/assets\/site\/preview\.\w+\.js$/),
  ]);
  // The editor cannot reach into the frame.
  expect(
    await page.evaluate(
      () => document.querySelector<HTMLIFrameElement>("iframe[sandbox]")!.contentDocument,
    ),
  ).toBeNull();

  // Frame to editor: a click selects the block in the outline. Editor to frame: the outline
  // reveals the block it selects.
  await frame.locator('[data-block-id="hero1"]').click();
  const outline = page.getByRole("region", { name: "Blocks of the page" });
  await expect(outline.locator("[role=treeitem][aria-selected=true]")).toContainText("Hero");
  await outline.getByRole("treeitem", { name: /Images/ }).click();
  await expect(frame.locator('[data-block-id="image1"][data-odeon-revealed]')).toHaveCount(1);
  expect(violations).toEqual([]);
});
