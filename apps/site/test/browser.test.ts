// The real thing in a browser: the API server on a port (Postgres in Docker, or
// ODEON_TEST_PG_URL), the site as its own process (`src/main.ts`), and Chromium through
// Playwright on the event's platform hostname, with the site's real security headers. Needs
// `pnpm --filter @openodeon/site exec playwright install chromium` once.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { createInterface } from "node:readline";
import { serve, type ServerType } from "@hono/node-server";
import { chromium, type Browser, type Page } from "@playwright/test";
import { loadClientAssets } from "@openodeon/renderer-web/client-assets";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedSettled } from "../../server/test/v1/helpers.ts";
import { BASE_DOMAIN, server, type TestServer } from "./helpers.ts";

// Page functions (`page.evaluate`, `addInitScript`) run in the browser. The DOM lib would apply
// to the whole program, the server's and the core's sources included, and type them against
// the browser's fetch and crypto: the few globals the page functions use are declared here,
// for this module only.
interface PageElement {
  tagName: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
}
declare const document: {
  activeElement: PageElement | null;
  documentElement: { className: string };
  addEventListener(
    type: "securitypolicyviolation",
    listener: (e: { violatedDirective: string; blockedURI: string }) => void,
  ): void;
};
declare const localStorage: { getItem(key: string): string | null };

const HOST = `festival-demo.${BASE_DOMAIN}`;
const MOBILE = { width: 390, height: 844 };
/** How long a condition in the page may take: a page fires `load` after its images. */
const WAIT = { timeout: 10_000 };

let s: TestServer;
let api: ServerType;
let site: ChildProcess;
let browser: Browser;
let origin: string;
let formId: string;
let forwardingId: string;
/** Where the second form sends its visitors once it is sent. */
const ONWARD = "https://tickets.example/thanks?from=form";

/** The site process, started on a free port; resolves with that port once it listens. */
async function startSite(apiUrl: string): Promise<number> {
  site = spawn(process.execPath, ["src/main.ts"], {
    cwd: new URL("..", import.meta.url),
    env: {
      PATH: process.env.PATH,
      ODEON_API_URL: apiUrl,
      ODEON_SITE_PORT: "0",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  // Every line is read, so the pipe never fills; the first `site.listening` gives the port.
  const lines = createInterface({ input: site.stdout! });
  return new Promise((resolve, reject) => {
    lines.on("line", (line) => {
      const entry = JSON.parse(line) as { event: string; port?: number };
      if (entry.event === "site.listening") resolve(entry.port!);
      if (entry.event === "site.config_invalid") reject(new Error(line));
    });
    site.once("exit", (code) => reject(new Error(`the site exited with ${code}`)));
  });
}

beforeAll(async () => {
  s = await server("browser-org");
  formId = (
    await s.api<{ id: string }>("POST", `/v1/forms?event=${s.seed.eventId}`, {
      key: "contact",
      name: "Contact",
      fields: [
        { key: "name", type: "text", label: { en: "Your name", fr: "Votre nom" }, required: true },
        { key: "email", type: "email", label: { en: "Email", fr: "E-mail" }, required: true },
      ],
      consentText: { en: "I accept.", fr: "J'accepte." },
      submitLabel: { en: "Send", fr: "Envoyer" },
      successMessage: { en: "Thank you.", fr: "Merci." },
      status: "published",
    })
  ).id;
  forwardingId = (
    await s.api<{ id: string }>("POST", `/v1/forms?event=${s.seed.eventId}`, {
      key: "signup",
      name: "Sign-up",
      fields: [{ key: "name", type: "text", label: { en: "Your name" }, required: true }],
      successMessage: { en: "You are in." },
      redirectUrl: ONWARD,
      status: "published",
    })
  ).id;
  await s.api("POST", `/v1/pages?event=${s.seed.eventId}`, {
    slug: { en: "signup" },
    title: { en: "Sign up" },
    status: "published",
    blocks: [{ id: "signup-form", type: "form@1", props: { formId: forwardingId } }],
  });
  await s.api("POST", `/v1/pages?event=${s.seed.eventId}`, {
    slug: { en: "contact", fr: "nous-ecrire" },
    title: { en: "Contact", fr: "Contact" },
    status: "published",
    blocks: [{ id: "contact-form", type: "form@1", props: { formId } }],
  });
  await s.api("POST", `/v1/site/publish?event=${s.seed.eventId}`, {});
  await feedSettled(s.pool);

  api = serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req, env) => {
      const { pathname } = new URL(req.url);
      return (pathname === "/v1/live" ? s.liveApp : s.app).fetch(req, env);
    },
  });
  await once(api, "listening");
  const sitePort = await startSite(`http://127.0.0.1:${(api.address() as AddressInfo).port}`);
  origin = `http://${HOST}:${sitePort}`;
  // Every name under the test domain is this machine: the site routes by the Host header.
  browser = await chromium.launch({
    args: [`--host-resolver-rules=MAP *.odeon.test 127.0.0.1`],
  });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  site?.kill("SIGTERM");
  api?.close();
  await s?.close();
});

/** A page that records console errors, uncaught errors and CSP violations. */
async function open(path: string, viewport = MOBILE) {
  const context = await browser.newContext({ viewport, locale: "en-GB" });
  // Other sites (the fixture's video and embed frames) get an empty page: the test stays offline
  // and their own scripts cannot log into it.
  await context.route(
    (url) => url.origin !== origin,
    (route) => route.fulfill({ status: 200, contentType: "text/html", body: "" }),
  );
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`error: ${err.message}`));
  // Runs in the page: a violation becomes a console error, which the listener above records.
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      // oxlint-disable-next-line no-console -- the page's console is the channel to the test
      console.error(`csp: ${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  const scripts: { url: string; status: number }[] = [];
  page.on("response", (r) => {
    if (r.request().resourceType() === "script") scripts.push({ url: r.url(), status: r.status() });
  });
  const res = await page.goto(`${origin}${path}`);
  return { page, res: res!, problems, scripts, close: () => context.close() };
}

const submissions = async () =>
  (
    await s.api<{ items: { data: Record<string, unknown>; locale: string; source: string }[] }>(
      "GET",
      `/v1/form-submissions?form=${formId}`,
    )
  ).items;

/** What has focus, as the selector of the form block's message it is, else its tag. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const sent = el?.getAttribute("data-odeon-form-sent");
    if (sent) return `[data-odeon-form-sent="${sent}"]`;
    return el?.hasAttribute("data-odeon-form-error") ? "[data-odeon-form-error]" : el?.tagName;
  });

async function enhanced(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.className), WAIT)
    .toContain("js");
}

describe("the site in a browser", () => {
  it("serves the home page with its headers, loads the client script and logs no error", async () => {
    const { page, res, problems, scripts, close } = await open("/", { width: 1280, height: 860 });
    try {
      expect(res.status()).toBe(200);
      const headers = res.headers();
      expect(headers["content-security-policy"]).toContain("script-src 'self'");
      expect(headers["x-frame-options"]).toBe("DENY");
      await enhanced(page);
      const { manifest } = loadClientAssets();
      expect(scripts).toContainEqual({ url: `${origin}/_/assets/${manifest.js}`, status: 200 });
      // Let late requests (images, fonts) land before looking.
      await page.waitForLoadState("networkidle");
      expect(problems).toEqual([]);
    } finally {
      await close();
    }
  });

  it("opens and closes the menu, and switches language", async () => {
    const { page, problems, close } = await open("/contact");
    try {
      await enhanced(page);
      const button = page.locator("button[data-odeon-menu]");
      await button.click();
      await expect.poll(() => button.getAttribute("aria-expanded"), WAIT).toBe("true");
      await expect
        .poll(() => page.locator("html").getAttribute("class"), WAIT)
        .toContain("nav-open");
      await page.keyboard.press("Escape");
      await expect.poll(() => button.getAttribute("aria-expanded"), WAIT).toBe("false");

      await button.click();
      await page.locator("details[data-odeon-languages] summary").first().click();
      await page.locator('details[data-odeon-languages] a[data-odeon-locale="fr"]').first().click();
      await page.waitForURL(`${origin}/fr/nous-ecrire`);
      expect(await page.locator("html").getAttribute("lang")).toBe("fr");
      expect(
        await page.evaluate(() => JSON.parse(localStorage.getItem("odeon.language") ?? "{}")),
      ).toMatchObject({ choice: "fr" });
      expect(problems).toEqual([]);
    } finally {
      await close();
    }
  });

  it("posts a form with the proof of work the client script solved, and it lands in the database", async () => {
    const { page, problems, close } = await open("/contact");
    try {
      await enhanced(page);
      const form = page.locator(`form[data-odeon-form="${formId}"]`);
      await form.locator('input[name="name"]').fill("Ada");
      await form.locator('input[name="email"]').fill("ada@example.org");
      await form.locator('input[name="_consent"]').check();
      await form.locator('button[type="submit"]').click();
      await page.waitForURL(/\?sent=contact#form-contact$/);
      await expect.poll(() => focused(page), WAIT).toBe(`[data-odeon-form-sent="${formId}"]`);
      const rows = await submissions();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ data: { name: "Ada", email: "ada@example.org" } });
      expect(rows[0]!.locale).toBe("en");
      expect(rows[0]!.source).toBe("web");
      expect(problems).toEqual([]);
    } finally {
      await close();
    }
  });

  it("comes back with the fields that failed, and the values typed are put back", async () => {
    const { page, problems, close } = await open("/contact");
    try {
      await enhanced(page);
      const form = page.locator(`form[data-odeon-form="${formId}"]`);
      await form.locator('input[name="email"]').fill("not an email");
      // The runtime refuses the post in place, with the server's words.
      await form.locator('button[type="submit"]').click();
      await expect
        .poll(() => page.locator("#form-contact-email-error").textContent(), WAIT)
        .toBe("Enter a valid email address.");
      expect(await page.evaluate(() => document.activeElement?.getAttribute("name"))).toBe("name");
      expect(new URL(page.url()).search).toBe("");
      // Without the runtime's checks the post goes out: the server's answer is under test.
      await form.evaluate((f: { removeAttribute(name: string): void }) =>
        f.removeAttribute("data-odeon-form-messages"),
      );
      await form.locator('button[type="submit"]').click();
      await page.waitForURL(/\?error=contact&fields=/);
      const url = new URL(page.url());
      expect(url.searchParams.get("fields")).toBe("name:required,email:email,_consent:consent");
      expect(url.href).not.toContain("not%20an%20email");
      await expect.poll(() => focused(page), WAIT).toBe("[data-odeon-form-error]");
      const email = page.locator(`form[data-odeon-form="${formId}"] input[name="email"]`);
      await expect.poll(() => email.inputValue(), WAIT).toBe("not an email");
      expect(await submissions()).toHaveLength(1);
      expect(problems).toEqual([]);
    } finally {
      await close();
    }
  });

  it("leaves for the form's redirectUrl once it is sent, under the site's own policy", async () => {
    const sentBy = async (name: string) =>
      (
        await s.api<{ items: { data: Record<string, unknown>; source: string }[] }>(
          "GET",
          `/v1/form-submissions?form=${forwardingId}`,
        )
      ).items.find((r) => r.data.name === name)?.source;
    // A block of a page, then the form's own page: the post comes back to the site, and the
    // sent page goes on. `form-action 'self'` is never in the way, and nothing is reported.
    for (const [path, name, source] of [
      ["/signup", "Ada", "web"],
      ["/form/signup", "Grace", "link"],
    ] as const) {
      const { page, res, problems, close } = await open(path);
      try {
        expect(res.headers()["content-security-policy"]).toContain("form-action 'self'");
        await enhanced(page);
        const seen: string[] = [];
        page.on("framenavigated", (f) => seen.push(f.url()));
        const form = page.locator(`form[data-odeon-form="${forwardingId}"]`);
        await form.locator('input[name="name"]').fill(name);
        await form.locator('button[type="submit"]').click();
        await page.waitForURL(ONWARD, WAIT);
        // Through the sent page of the site, which holds the message and the link.
        expect(seen.some((url) => url.startsWith(`${origin}${path}?sent=signup`))).toBe(true);
        expect(await sentBy(name)).toBe(source);
        expect(problems).toEqual([]);
      } finally {
        await close();
      }
    }
    // No parameter of the address names where to go: only the form's own.
    const tampered = await open(
      "/form/signup?sent=signup&redirectUrl=https://evil.example/&url=https://evil.example/",
    );
    try {
      await tampered.page.waitForURL(ONWARD, WAIT);
    } finally {
      await tampered.close();
    }
    // An app's web view stays on the message.
    const { page, problems, close } = await open("/form/signup?source=app");
    try {
      await enhanced(page);
      const form = page.locator(`form[data-odeon-form="${forwardingId}"]`);
      await form.locator('input[name="name"]').fill("Linus");
      await form.locator('button[type="submit"]').click();
      await page.waitForURL(/\/form\/signup\?source=app&sent=signup#form-signup$/);
      await page.waitForLoadState("networkidle");
      expect(await page.locator("[data-odeon-form-sent]").textContent()).toBe("You are in.");
      expect(new URL(page.url()).origin).toBe(origin);
      expect(await sentBy("Linus")).toBe("app");
      expect(problems).toEqual([]);
    } finally {
      await close();
    }
  });

  it("serves the form's own page without a published site, and its post lands as link", async () => {
    await s.api("PATCH", `/v1/forms/${formId}`, {
      title: { en: "Write to us" },
      intro: { en: "We answer **within a day**." },
    });
    await s.api("POST", `/v1/site/unpublish?event=${s.seed.eventId}`, {});
    await feedSettled(s.pool);
    try {
      // The site notices the unpublish at its next look at the pointer.
      const home = () =>
        new Promise<number>((resolve, reject) => {
          const { port } = new URL(origin);
          get({ host: "127.0.0.1", port, path: "/", headers: { host: HOST } }, (r) => {
            r.resume();
            resolve(r.statusCode ?? 0);
          }).on("error", reject);
        });
      await expect.poll(home, WAIT).not.toBe(200);
      const { page, res, problems, close } = await open("/form/contact");
      try {
        expect(res.status()).toBe(200);
        expect(res.headers()["x-robots-tag"]).toBe("noindex");
        await enhanced(page);
        expect(await page.locator("h1").textContent()).toBe("Write to us");
        expect(await page.locator("nav, footer").count()).toBe(0);
        const form = page.locator(`form[data-odeon-form="${formId}"]`);
        await form.locator('input[name="name"]').fill("Grace");
        await form.locator('input[name="email"]').fill("grace@example.org");
        await form.locator('input[name="_consent"]').check();
        await form.locator('button[type="submit"]').click();
        await page.waitForURL(/\/form\/contact\?sent=contact#form-contact$/);
        await expect.poll(() => focused(page), WAIT).toBe(`[data-odeon-form-sent="${formId}"]`);
        const row = (await submissions()).find((r) => r.data.name === "Grace");
        expect(row).toMatchObject({ source: "link", locale: "en" });
        await page.waitForLoadState("networkidle");
        expect(problems).toEqual([]);
      } finally {
        await close();
      }
    } finally {
      await s.api("POST", `/v1/site/publish?event=${s.seed.eventId}`, {});
    }
  });
});
