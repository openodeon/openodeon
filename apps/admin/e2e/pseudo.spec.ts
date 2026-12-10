// The main screens in the en-XA pseudo-locale: every interface string comes from the
// catalog (en-XA marks each one) and nothing overflows.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { base, orgActive, ownerEmail, signIn, turnOn, url } from "./helpers.ts";
import { createSite, openOrg } from "./site.ts";
import { repo } from "./stack.ts";

/** Words of the English admin catalog: an unmarked text using them is an untranslated string. */
function catalogWords(): Set<string> {
  const po = readFileSync(join(repo, "packages/i18n/catalogs/admin/en.po"), "utf8");
  const words = new Set<string>();
  for (const m of po.matchAll(/^msgstr "(.*)"$/gm)) {
    for (const w of m[1]!.replace(/\{[^}]*\}/g, " ").split(/[^A-Za-z]+/))
      if (w.length >= 4) words.add(w.toLowerCase());
  }
  return words;
}

/** Visible text nodes of the page, outside form values. */
async function texts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      const text = n.textContent?.trim() ?? "";
      if (!el || !text || el.closest("script,style,option,textarea,[aria-hidden=true],.sr-only"))
        continue;
      // Content marked with its own language (a source text, a catalog's default) is not interface.
      const lang = el.closest("[lang]")?.getAttribute("lang");
      if (lang && lang !== document.documentElement.lang) continue;
      // Identifiers, recorded data (an audit entry's values) and Intl's dates are not catalog text.
      if (el.closest("code,time,[data-content]")) continue;
      const style = getComputedStyle(el);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        el.getClientRects().length === 0
      )
        continue;
      out.push(text);
    }
    return out;
  });
}

/**
 * How far the page runs past the window, and how far an element of the main area runs past its
 * edge, in pixels. What a scrolling box inside the main area holds is that box's to scroll, and a
 * filter bar's edge, drawn past the main column on purpose (`FilterBar`), is a pseudo-element the
 * shell clips: neither counts, so the main area is measured by its elements, not its scroll width.
 */
async function overflow(page: Page) {
  return page.evaluate(() => {
    const doc = document.scrollingElement!;
    const main = document.querySelector("main");
    let past = 0;
    if (main) {
      const edge = main.getBoundingClientRect().right;
      // Whether an element is inside a box that scrolls or clips it, below the main area.
      const inside = new Map<Element, boolean>([[main, false]]);
      const scrolled = (el: Element): boolean => {
        const p = el.parentElement;
        if (!p) return false;
        let v = inside.get(p);
        if (v === undefined) {
          v = getComputedStyle(p).overflowX !== "visible" || scrolled(p);
          inside.set(p, v);
        }
        return v;
      };
      for (const el of main.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.width && r.right > edge && !scrolled(el)) past = Math.max(past, r.right - edge);
      }
    }
    return { page: doc.scrollWidth - window.innerWidth, main: past };
  });
}

/** A page of summer-fest for the site editor's screens, made once. */
async function siteFixture(page: Page, eventId: string): Promise<string> {
  const api = base();
  const found = await (
    await page.request.get(`${api}/v1/pages?event=${eventId}&q=summer-welcome`)
  ).json();
  if (found.items[0]) return found.items[0].id as string;
  const created = await page.request.post(`${api}/v1/pages?event=${eventId}`, {
    data: {
      slug: { en: "summer-welcome" },
      title: { en: "Summer welcome" },
      blocks: [
        { id: "pseudo-hero", type: "hero@1", props: { heading: { en: "Summer" } } },
        {
          id: "pseudo-cards",
          type: "cards@1",
          props: {
            items: [
              {
                id: "c1",
                heading: { en: "Summer camp" },
                link: { kind: "url", url: "https://summer.example" },
              },
            ],
          },
        },
        {
          id: "pseudo-lineup",
          type: "lineup@1",
          props: { query: { source: "participants", sort: "rank" } },
          moments: ["before"],
        },
      ],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  return ((await created.json()) as { id: string }).id;
}

/** Accented letters or the brackets en-XA wraps every message in. */
const PSEUDO_MARK = /[À-ɏḀ-ỿ[\]]/;
const locale = "en-XA";

test.describe(`in ${locale}`, () => {
  test("main screens are translated and do not overflow", async ({ page }) => {
    // About fifty screens, each loaded at two widths until the network is idle.
    test.setTimeout(300_000);
    const words = catalogWords();
    // Content the tests wrote (program.spec.ts's activities and sessions among it; the slugs of the other specs' events end in a time in base 36), the
    // organization, and values that are not interface strings.
    const content =
      /summer|fest|alice|band|bob|trio|concert|secret|drum|workshop|gates|short[ -]film|red[ -]film|beginner|advanced|teacher|acme|stands|exhibitors|company|booth|e2e|owner|viewer|translator|english|french|carla|quartet|jazz|folk|lyon|square|green|field|talk|stage|genre|soul|traduction|chansons|heure|lieu|\.png|\.csv|\.ics|image\/|odeon mcp|openodeon|^[a-z]{2}(-[A-Z]{2})?$|^[a-z_]+(\.[a-z_]+)+$|^[a-z]+:[a-z]+$|^[a-z]+(-[a-z]+)*-[0-9a-z]{6,}$/i;
    await signIn(page, ownerEmail(), `?lang=${locale}`);
    await expect(page).toHaveURL(/\/admin\/o\//);
    await expect(page.locator("h1").first()).toBeVisible();
    await orgActive(page);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    const org = process.env.ADMIN_E2E_ORG ?? "e2e-fest";
    const events = await (await page.request.get(`${base()}/v1/events`)).json();
    const event = events.items.find((e: { slug: string }) => e.slug === "summer-fest");
    await turnOn(page, event.id);
    const editions = await (
      await page.request.get(`${base()}/v1/editions?event=${event.id}`)
    ).json();
    const ed = `/o/${org}/e/summer-fest/ed/${editions.items[0].id}`;
    const sessions = await (
      await page.request.get(`${base()}/v1/sessions?edition=${editions.items[0].id}`)
    ).json();
    const get = async (path: string) => (await page.request.get(`${base()}${path}`)).json();
    const media = (await get("/v1/media")).items;
    const imports = (await get(`/v1/imports?event=${event.id}`)).items;
    const participants = (await get(`/v1/participants?event=${event.id}`)).items;
    // A page of the site, with blocks whose forms show most of the editor's widgets.
    const sitePage = await siteFixture(page, event.id);
    // A website form for the site screens: made once, reused on a retry.
    let form = (await get(`/v1/forms?event=${event.id}`)).items[0];
    if (!form) {
      form = await (
        await page.request.post(`${base()}/v1/forms?event=${event.id}`, {
          data: {
            key: "pseudo",
            name: "Pseudo",
            fields: [
              { key: "zorblat", type: "text", label: { en: "Zorblat" }, required: true },
              {
                key: "topic",
                type: "select",
                label: { en: "Quixel" },
                options: [{ value: "a", label: { en: "A" } }],
              },
            ],
          },
        })
      ).json();
    }
    // A map of the edition with one shape, for the map screens: made once.
    const editionId = editions.items[0].id as string;
    let map = (await get(`/v1/maps?edition=${editionId}`)).items[0];
    if (!map) {
      map = await (
        await page.request.post(`${base()}/v1/maps`, {
          data: { editionId, name: { en: "Square" }, basemap: "none" },
        })
      ).json();
      await page.request.post(`${base()}/v1/map-features`, {
        data: {
          editionId,
          mapId: map.id,
          name: { en: "Green" },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [6.13, 45.9],
                [6.131, 45.9],
                [6.131, 45.901],
                [6.13, 45.9],
              ],
            ],
          },
        },
      });
    }
    const places = (await get(`/v1/places?edition=${editionId}`)).items;
    const screens = [
      `/o/${org}`,
      `/o/${org}/members`,
      `/o/${org}/jobs`,
      ed,
      `${ed}/c/sessions`,
      `${ed}/c/sessions/new`,
      `${ed}/c/sessions/${sessions.items[0].id}`,
      `${ed}/c/participants/new`,
      `${ed}/lineup`,
      `${ed}/activities`,
      `${ed}/c/activities`,
      `${ed}/c/activities/new`,
      `/o/${org}/e/summer-fest/settings/activities`,
      `/o/${org}/e/summer-fest/settings/activities/new`,
      `${ed}/maps`,
      `${ed}/maps/${map.id}`,
      ...(places[0] ? [`${ed}/c/places/${places[0].id}`] : []),
      `${ed}/collections`,
      `${ed}/collections/new`,
      `${ed}/settings`,
      `/o/${org}/e/summer-fest/settings`,
      `/o/${org}/e/summer-fest/settings/domains`,
      `${ed}/media`,
      // The organizer spec's image, whose alternative text this spec knows as content.
      `${ed}/media/${media.find((m: { alt?: { en?: string } }) => m.alt?.en === "Red square").id}`,
      `${ed}/import`,
      `${ed}/import/${imports[0].id}`,
      `${ed}/translations`,
      `${ed}/glossary`,
      `${ed}/strings/site`,
      `${ed}/strings/app`,
      `${ed}/c/participants/${participants[0].id}`,
      `/o/${org}/audit`,
      `/o/${org}/mcp`,
      `${ed}/site/pages`,
      `${ed}/site/pages/${sitePage}`,
      `${ed}/site/pages/${sitePage}?block=pseudo-cards`,
      `${ed}/site/pages/${sitePage}?block=pseudo-lineup`,
      `${ed}/site/versions`,
      `${ed}/forms`,
      `${ed}/forms/${form.id}`,
      `${ed}/forms/${form.id}?tab=settings`,
      `${ed}/forms/${form.id}?tab=results`,
      `${ed}/forms/${form.id}?tab=share`,
      `${ed}/promos`,
      `${ed}/promos?tab=all`,
      `${ed}/promos/new`,
      `${ed}/app/notifications`,
      `${ed}/app/notifications/new`,
      `${ed}/app/builds`,
      `${ed}/app/builds/new`,
      `${ed}/app/settings`,
      `${ed}/app/settings/store`,
      `${ed}/app/settings/push`,
      `/o/${org}/build-agents`,
    ];
    // Four pages of the one session at once: each width, and each half of the screens.
    const half = Math.ceil(screens.length / 2);
    const runs = [1280, 820].flatMap((width) =>
      [screens.slice(0, half), screens.slice(half)].map((part) => ({ width, part })),
    );
    await Promise.all(
      runs.map(async ({ width, part }) => {
        const tab = await page.context().newPage();
        await tab.setViewportSize({ width, height: 900 });
        for (const screen of part) {
          await tab.goto(url(screen));
          await tab.waitForLoadState("networkidle");
          await expect(tab.locator("h1").first()).toBeVisible();
          const untranslated = (await texts(tab)).filter(
            (t) =>
              !PSEUDO_MARK.test(t) &&
              !content.test(t) &&
              t.split(/[^A-Za-z]+/).some((w) => w.length >= 4 && words.has(w.toLowerCase())),
          );
          expect(untranslated, `${screen} at ${width}px`).toEqual([]);
          const o = await overflow(tab);
          expect(o.page, `${screen} overflows the page at ${width}px`).toBeLessThanOrEqual(1);
          expect(o.main, `${screen} overflows its main area at ${width}px`).toBeLessThanOrEqual(1);
        }
        await tab.close();
      }),
    );
  });
});

// The site's settings screens after every main screen: the sites they create show in the
// audit log, whose recorded field names are not interface text.
test.describe(`site settings in ${locale}`, () => {
  test("the site's settings screens are translated and do not overflow", async ({ page }) => {
    const words = catalogWords();
    await signIn(page, ownerEmail(), `?lang=${locale}`);
    await openOrg(page);
    const site = await createSite(page, {
      slug: `pseudo-${locale.toLowerCase()}-${Date.now().toString(36)}`,
      heading: "Lake Fest",
    });
    const base = site.editorPath.replace(/\/site\/pages\/.*$/, "/site");
    // Content the test wrote: the site's name, a page title, hostnames and paths.
    const content =
      /^(site )?pseudo-|lake fest|english|french|^home$|^[a-z0-9.-]+\.[a-z]{2,}$|^\//i;
    for (const width of [1280, 820]) {
      await page.setViewportSize({ width, height: 900 });
      for (const screen of ["theme", "navigation", "settings", "redirects"]) {
        await page.goto(url(`${base}/${screen}`));
        await expect(page.locator("#site-screen-title")).toBeVisible({ timeout: 30_000 });
        await page.waitForLoadState("networkidle");
        const untranslated = (await texts(page)).filter(
          (t) =>
            !PSEUDO_MARK.test(t) &&
            !content.test(t) &&
            t.split(/[^A-Za-z]+/).some((w) => w.length >= 4 && words.has(w.toLowerCase())),
        );
        expect(untranslated, `${screen} at ${width}px`).toEqual([]);
        const o = await overflow(page);
        expect(o.page, `${screen} overflows the page at ${width}px`).toBeLessThanOrEqual(1);
        expect(o.main, `${screen} overflows its main area at ${width}px`).toBeLessThanOrEqual(1);
      }
    }
  });
});
