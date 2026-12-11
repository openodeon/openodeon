/* oxlint-disable no-console -- CLI output */
/**
 * `pnpm admin:shot`: a picture of one of the admin's pages in a running demo install, signed in
 * as one of its people. It shows the admin as built (`apps/admin/dist`): build first.
 *
 *   pnpm admin:shot / shot.png                        # the page at /admin/
 *   pnpm admin:shot '{e}/app/screens' shot.png        # `{e}` is the event's part of an address,
 *                                                     # /o/demo/e/<slug>/ed/<its edition>
 *   pnpm admin:shot --event rocanrol '{e}/app/screens' shot.png   # that event (default chanclachella)
 *   pnpm admin:shot --port 51234 / shot.png           # the install on that port (a `--scratch` one)
 *   pnpm admin:shot --as viewer / shot.png            # as viewer@demo.test (default: owner)
 *   pnpm admin:shot --size 390x844 / shot.png         # the window (default 1440x900)
 *   pnpm admin:shot --full / shot.png                 # the whole page, not only the window
 *   pnpm admin:shot --wait 'text=Design' / shot.png   # once that element shows (a Playwright selector)
 *   pnpm admin:shot --click 'role=tab[name="Design"]' / shot.png   # after clicking it; may repeat
 *   pnpm admin:shot --hold '/orders' '{e}/tickets/orders' shot.png  # while the requests to the server whose
 *                                                     # address matches (a regular expression) stay
 *                                                     # unanswered: the screen's loading state
 *
 * A relative path is taken from where pnpm was run. Console errors of the page are printed.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { installOn, session } from "@openodeon/demo/session";
import { chromium } from "@playwright/test";

const { values, positionals } = parseArgs({
  options: {
    port: { type: "string", default: process.env.ODEON_DEMO_PORT || "3000" },
    as: { type: "string", default: "owner" },
    event: { type: "string", default: "chanclachella" },
    size: { type: "string", default: "1440x900" },
    full: { type: "boolean", default: false },
    wait: { type: "string" },
    click: { type: "string", multiple: true },
    hold: { type: "string" },
  },
  allowPositionals: true,
});
let [route, out] = positionals;
const size = /^(\d+)x(\d+)$/.exec(values.size);
if (!route || !/^(\/|\{e\})/.test(route) || !out || !size) {
  console.error(
    "usage: pnpm admin:shot [--port <port>] [--as <role>] [--event <slug>] [--size <w>x<h>] [--full] [--wait <selector>] [--click <selector>]... [--hold <pattern>] </route> <out.png>",
  );
  process.exit(2);
}

let install;
try {
  install = installOn(values.port);
} catch (e) {
  console.error(`admin:shot: ${(e as Error).message}`);
  process.exit(1);
}
const { api } = await session(install, values.as, "admin-shot/1.0 (proto 1)");

if (route.includes("{e}")) {
  const { items } = await api.json<{ items: { slug: string; resolvedEditionId: string }[] }>(
    "GET",
    "/v1/events",
  );
  const event = items.find((e) => e.slug === values.event);
  if (!event) {
    console.error(
      `admin:shot: no event ${values.event}; there is ${items.map((e) => e.slug).join(", ")}`,
    );
    process.exit(1);
  }
  route = route.replace("{e}", `/o/demo/e/${event.slug}/ed/${event.resolvedEditionId}`);
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: Number(size[1]), height: Number(size[2]) },
  });
  await context.addCookies(
    api.cookie.split("; ").map((pair) => {
      const at = pair.indexOf("=");
      return { name: pair.slice(0, at), value: pair.slice(at + 1), url: install.url };
    }),
  );
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") console.error(`admin:shot: console: ${m.text()}`);
  });
  page.on("pageerror", (e) => console.error(`admin:shot: error: ${e.message}`));
  if (values.hold) {
    // The held requests never answer, so the network never falls idle: the picture is taken once
    // the first of them has waited long enough for its placeholder to show.
    const held = new RegExp(values.hold);
    let first: (() => void) | undefined;
    const holding = new Promise<void>((done) => (first = done));
    await page.route(
      (url) => !url.pathname.startsWith("/admin") && held.test(url.pathname + url.search),
      (r) => {
        console.error(`admin:shot: held ${new URL(r.request().url()).pathname}`);
        first?.();
      },
    );
    await page.goto(`${install.url}/admin${route}`, { waitUntil: "commit" });
    const none = new Promise<never>((_, fail) =>
      setTimeout(() => fail(new Error(`no request matched --hold ${values.hold}`)), 15_000),
    );
    await Promise.race([holding, none]);
    await page.waitForTimeout(1000);
  } else {
    await page.goto(`${install.url}/admin${route}`, { waitUntil: "networkidle" });
  }
  if (new URL(page.url()).pathname.includes("/sign-in")) {
    throw new Error(`the admin sent ${route} to its sign-in page`);
  }
  for (const selector of values.click ?? []) {
    await page.locator(selector).first().click();
    if (!values.hold) await page.waitForLoadState("networkidle");
  }
  if (values.wait) await page.locator(values.wait).first().waitFor({ timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  // INIT_CWD: where pnpm was run, as it runs the script in the package's directory.
  const file = resolve(process.env.INIT_CWD ?? process.cwd(), out);
  await page.screenshot({ path: file, fullPage: values.full });
  console.log(file);
} catch (e) {
  console.error(`admin:shot: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
