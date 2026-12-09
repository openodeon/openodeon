// The site editor's preview frame, in Chromium, Firefox and WebKit: preview.html in
// `<iframe sandbox="allow-scripts">` has an opaque origin, loads its module script, stylesheet and
// fonts from /admin/assets/ in CORS mode and images from the media route, cannot use storage,
// and talks to the editor through postMessage both ways. The admin compiles WebAssembly under
// its policy. Started as the frame spike of the foundation; kept as the regression test of it.
import { expect, test } from "@playwright/test";
import { ownerEmail, signIn, url } from "./helpers.ts";
import { createSite, openOrg, previewFrame, uploadImage } from "./site.ts";

test("the sandboxed preview frame renders, loads its assets and talks to the editor", async ({
  page,
  browserName,
}) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    const text = m.text();
    // Firefox warns that X-Frame-Options yields to frame-ancestors, which is the point of sending
    // both. Only refusals count.
    if (m.type() !== "error") return;
    // zod probes `new Function` once to pick its fast path; the admin's policy refuses it, as it
    // should, and Firefox reports that probe.
    if (/eval/i.test(text)) return;
    if (/Content[- ]Security[- ]Policy|CSP/i.test(text)) violations.push(text);
  });
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const imageId = await uploadImage(page);
  const site = await createSite(page, {
    slug: `frame-${browserName}-${Date.now().toString(36)}`,
    heading: "Frame check",
    imageId,
  });
  await page.goto(url(site.editorPath));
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
