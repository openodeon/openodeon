// Loads the admin and signs in. Also run by the Compose test against a Compose install.
import { expect, test } from "@playwright/test";
import { base, ownerEmail, signIn, url } from "./helpers.ts";

test("the admin loads and the owner signs in", async ({ page, request }) => {
  const res = await request.get(url("/"));
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-cache");
  expect(res.headers()["content-security-policy"]).toContain("script-src 'self'");
  const asset = /assets\/[^"]+\.js/.exec(await res.text())![0];
  const js = await request.get(`${base()}/admin/${asset}`);
  expect(js.headers()["cache-control"]).toContain("immutable");
  // A deep link falls back to the app.
  expect((await request.get(url("/o/anything/members"))).headers()["content-type"]).toContain(
    "text/html",
  );

  await signIn(page, ownerEmail());
  await expect(page.locator("h1").first()).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/o\//);
});
