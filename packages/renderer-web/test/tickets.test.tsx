/**
 * Native ticket sales on the website: `tickets@1`'s `sale` style, a session's ticket button when
 * it sells natively, the link to the checkout, and the checkout, order and ticket pages.
 */
import type { SessionItem, TicketTypeItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../src/blocks/index.tsx";
import { TicketButton } from "../src/sessions.tsx";
import { renderCheckoutPage, renderOrderPage, renderTicketPage } from "../src/index.ts";
import type { RenderContext, SiteData, TicketCatalog } from "../src/types.ts";
import {
  fixtureContext,
  fixtureFeeds,
  fixtureSnapshot,
  NOW,
  resolver,
  translator,
  URLS,
} from "./harness.ts";
import { goApp } from "../client/tickets/go-app.ts";
import {
  claimCode,
  forgetClaimCode,
  takeClaimCode,
  type ClaimPage,
} from "../client/tickets/claim.ts";
import { memoryData } from "./memory-data.ts";

const PASS = "7e000000-0000-4000-8000-000000000001";
const DAY = "7e000000-0000-4000-8000-000000000002";
const SOON = "7e000000-0000-4000-8000-000000000003";
const OVER = "7e000000-0000-4000-8000-000000000004";
const CODED = "7e000000-0000-4000-8000-000000000005";
const ADULT = "7e000000-0000-4000-8000-000000000006";

const type = (id: string, rest: Partial<TicketTypeItem>): TicketTypeItem =>
  ({
    id,
    name: `Type ${id.slice(-1)}`,
    kind: "admission",
    scope: "edition",
    price: 1000,
    position: Number(id.slice(-1)),
    status: "published",
    schemaVersion: 1,
    updatedAt: "2027-01-01T00:00:00Z",
    ...rest,
  }) as TicketTypeItem;

const TYPES = [
  type(PASS, { name: "Festival pass", price: 12050, maxPerOrder: 4 }),
  type(DAY, { name: "Friday", scope: "days", days: ["2027-07-09"], price: 4500 }),
  type(SOON, { name: "Late pass", saleFrom: "2027-08-01T00:00:00Z" }),
  type(OVER, { name: "Early bird", saleUntil: "2027-01-01T00:00:00Z" }),
  type(CODED, { name: "Friends", requiresCode: true }),
  type(ADULT, { name: "Adult", scope: "session", price: 900 }),
];

function data(locale = "en"): SiteData {
  return memoryData({
    feeds: { ...fixtureFeeds(locale), "ticket-types": TYPES },
    resolve: resolver(NOW),
  });
}

function catalog(ctx: RenderContext, open = true): TicketCatalog {
  const session = (ctx.data.query({ source: "sessions" }) as SessionItem[])[0]!;
  return {
    eventId: ctx.event.id,
    editionId: ctx.event.editionId,
    open,
    locale: ctx.locale,
    ...(open ? { currency: "EUR", terms: "No refunds.", orderButtonLabel: "Buy now" } : {}),
    questions: open
      ? [
          {
            key: "heard",
            type: "select",
            label: "How did you hear of us?",
            options: [
              { value: "friends", label: "Friends" },
              { value: "other", label: "Other" },
            ],
          },
          {
            key: "where",
            type: "text",
            label: "Where?",
            required: true,
            showIf: { field: "heard", in: ["other"] },
          },
        ]
      : [],
    sessions: open ? { [session.id]: [{ ticketTypeId: ADULT, price: 900 }] } : {},
  } as TicketCatalog;
}

function context(open = true): RenderContext {
  const ctx = fixtureContext("en");
  ctx.data = data();
  ctx.tickets = catalog(ctx, open);
  return ctx;
}

const sale = (ctx: RenderContext) =>
  renderBlock(ctx, {
    id: "sale",
    type: "tickets@1",
    variant: "sale",
    props: { heading: "Passes", items: [] },
  });

describe("tickets@1 sale", () => {
  it("lists the passes and day tickets as a GET form to the checkout, a quantity each", () => {
    const html = sale(context());
    expect(html).toContain(
      '<form method="get" action="/tickets" class="tickets-sale" data-odeon-sale="e7e00000-0000-4000-8000-000000000001" data-odeon-currency="EUR">',
    );
    // The total and Clear show with JavaScript, while something is chosen.
    expect(html).toMatch(/<p class="tickets-sale-sum" data-odeon-sale-sum[^>]* hidden/);
    expect(html).toContain("data-odeon-sale-clear");
    expect(html).toContain('data-odeon-price="12050"');
    expect(html).toContain(`name="${PASS}"`);
    expect(html).toContain(`name="${DAY}"`);
    expect(html).toContain('max="4"');
    expect(html).toContain("€120.50");
    expect(html).toContain("Valid on");
    // Not sold here: a session's type, one that needs a code, one whose sale ended.
    for (const id of [ADULT, CODED, OVER]) expect(html).not.toContain(id);
    // One whose sale has not started says when, and takes no quantity.
    expect(html).toContain("Late pass");
    expect(html).not.toContain(`name="${SOON}"`);
    expect(html).toContain("On sale from");
  });

  it("is left out while the edition does not sell natively", () => {
    expect(sale(context(false))).toBe("");
    const ctx = context();
    delete ctx.tickets;
    expect(sale(ctx)).toBe("");
  });

  it("tells the page when a pass's sale opens", () => {
    const ctx = context();
    const at: number[] = [];
    ctx.changesAt = (instant) => at.push(instant);
    sale(ctx);
    expect(at).toContain(Date.parse("2027-08-01T00:00:00Z"));
  });
});

describe("a session that sells natively", () => {
  const link = { kind: "tickets", url: "https://shop.example/t/1" };
  const sessionOf = (ctx: RenderContext, rest: Partial<SessionItem>) =>
    ({
      ...(ctx.data.query({ source: "sessions" }) as SessionItem[])[0]!,
      links: [link],
      ...rest,
    }) as SessionItem;

  it("leads its ticket button to the checkout, which puts it in the basket, as its item says", () => {
    const ctx = context();
    // The item says so: the catalog is not asked.
    delete ctx.tickets;
    const session = sessionOf(ctx, { sellsNatively: true });
    const html = String(<TicketButton ctx={ctx} item={session} class="row-ticket" />);
    expect(html).toContain(`href="/tickets?session=${session.id}"`);
    expect(html).not.toContain("shop.example");
    const other = sessionOf(ctx, { sellsNatively: false });
    const elsewhere = String(<TicketButton ctx={ctx} item={other} class="row-ticket" />);
    expect(elsewhere).not.toContain("/tickets?session");
    expect(elsewhere).toContain("shop.example");
  });

  it("has no ticket button once its sale ended, and tells the page when it ends", () => {
    const ctx = context();
    const at: number[] = [];
    ctx.changesAt = (instant) => at.push(instant);
    const until = new Date(NOW.getTime() + 3600_000).toISOString();
    const open = sessionOf(ctx, { sellsNatively: true, saleUntil: until });
    expect(String(<TicketButton ctx={ctx} item={open} class="row-ticket" />)).toContain(
      "/tickets?session",
    );
    expect(at).toContain(Date.parse(until));
    const ended = sessionOf(ctx, { sellsNatively: true, saleUntil: "2000-01-01T00:00:00Z" });
    expect(String(<TicketButton ctx={ctx} item={ended} class="row-ticket" />)).toBe("");
  });
});

const pageInput = (locale = "en") => {
  const snapshot = fixtureSnapshot(locale, (s) => {
    s.event.name = "Fest";
  });
  const d = data(locale);
  const ctx = context();
  return {
    snapshot,
    data: d,
    api: `/_/api/v1/events/${snapshot.event.id}`,
    orderBase: "/order",
    ticketBase: "/ticket",
    checkout: "/tickets",
    now: NOW,
    urls: URLS,
    assets: { checkout: "checkout.abc.js", tickets: "tickets.abc.js" },
    t: translator(locale),
    catalog: catalog(ctx),
  };
};

describe("the checkout page", () => {
  it("holds the passes, the buyer's form, the legal texts and the script's data", () => {
    const { html } = renderCheckoutPage(pageInput());
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).toContain("<noscript>");
    expect(html).toContain('<script type="module" src="/_/assets/checkout.abc.js">');
    expect(html).not.toContain("tickets.abc.js");
    expect(html).toContain(`data-tp-qty="${PASS}"`);
    // The quantity is a stepper: − and + buttons named after the type, around the number input.
    expect(html).toContain(`aria-controls="tp-q-${PASS}"`);
    expect(html).toContain('aria-label="One more: Festival pass"');
    expect(html).not.toContain(`data-tp-qty="${ADULT}"`);
    expect(html).toContain('id="tp-email"');
    expect(html).toContain('id="tp-question-heard"');
    expect(html).toContain('data-odeon-show-if="heard"');
    expect(html).toContain("No refunds.");
    expect(html).toContain("no 14-day right of withdrawal");
    expect(html).toContain("Buy now");
    expect(html).not.toContain("data-odeon-menu");
    const data = JSON.parse(/id="odeon-checkout">(.*?)<\/script>/s.exec(html)![1]!);
    expect(data.types[ADULT]).toMatchObject({ scope: "session", price: 900 });
    // A type that needs a code is not on the page, the same for every visitor: the code's check
    // names it to the script.
    expect(data.types[CODED]).toBeUndefined();
    expect(html).not.toContain(CODED);
    expect(Object.values(data.sessions)).toHaveLength(1);
    expect(data.strings.heldFor).toContain("{time}");
    expect(data.questions[1]).toEqual({
      key: "where",
      type: "text",
      required: true,
      showIf: { field: "heard", in: ["other"] },
    });
  });

  it("holds one code field, which the script shows, and none of what a code unlocks", () => {
    const { html } = renderCheckoutPage(pageInput());
    expect(html).toMatch(/<section class="tp-code" data-tp-code-box[^>]* hidden/);
    // A disclosure: one line until the buyer opens it.
    expect(html).toMatch(/<details class="tp-code-details"[^>]*><summary>Have a code\?<\/summary>/);
    expect(html).toContain('<label for="tp-code">Promo or access code</label>');
    expect(html).toContain('aria-describedby="tp-code-help"');
    expect(html).toContain('autocomplete="off"');
    expect(html).toContain("data-tp-unlocked-list");
    const data = JSON.parse(/id="odeon-checkout">(.*?)<\/script>/s.exec(html)![1]!);
    expect(data.strings.codeApplied).toBe("Code {code} applied.");
    expect(data.strings.priceWas).toBe("Regular price:");
  });

  it("says sales are closed, and holds no form, when the edition does not sell", () => {
    const input = pageInput();
    input.catalog = { ...input.catalog, open: false, sessions: {} };
    const { html } = renderCheckoutPage(input);
    expect(html).toContain("not on sale here right now");
    expect(html).not.toContain("data-tp-form");
  });
});

describe("the order and ticket pages", () => {
  it("send no referrer, hold no order, and give the script its token and addresses", () => {
    const token = "0b000000-0000-4000-8000-000000000001.AAAAAAAAAAAAAAAAAAAAAA";
    for (const render of [renderOrderPage, renderTicketPage]) {
      const input = { ...pageInput(), token, eventId: "e" };
      const { html } = render(input);
      expect(html).toContain('<meta name="referrer" content="no-referrer"/>');
      expect(html).toContain('<meta name="robots" content="noindex"/>');
      expect(html).toContain("data-tp-find");
      const data = JSON.parse(/id="odeon-(?:order|ticket)">(.*?)<\/script>/s.exec(html)![1]!);
      expect(data).toMatchObject({ token, orderBase: "/order", ticketBase: "/ticket" });
      // The order names its sessions itself.
      expect(data.sessions).toBeUndefined();
    }
  });
});

describe("the attribution under the checkout, order and ticket pages", () => {
  const LINK = '<a href="https://openodeon.com" rel="noopener">Built with openodeon</a>';
  const token = "0b000000-0000-4000-8000-000000000001.AAAAAAAAAAAAAAAAAAAAAA";

  it("is the page's footer", () => {
    const { html } = renderCheckoutPage(pageInput());
    expect(html).toContain('<footer class="tp-built">');
    expect(html).toContain(LINK);
    for (const page of [renderOrderPage, renderTicketPage]) {
      expect(page({ ...pageInput(), token, eventId: "e" }).html).toContain(LINK);
    }
  });

  it("is left out for a white-labeled organization, and of an app's page", () => {
    for (const extra of [{ whiteLabel: true }, { fromApp: {} }]) {
      expect(renderCheckoutPage({ ...pageInput(), ...extra }).html).not.toContain("<footer");
      const order = renderOrderPage({ ...pageInput(), token, eventId: "e", ...extra }).html;
      expect(order).not.toContain("data-odeon-attribution");
    }
  });
});

describe("a page opened from an app", () => {
  const appTheme = {
    colors: {
      background: "#0b1d2a",
      text: "#f4f4f4",
      // Too dark to read on the ground: its text colour is worked out apart.
      primary: "#1d3b52",
      // Never a colour: never written.
      accent: "red;}body{background:url(x)",
    },
    density: "regular",
    fontDesign: "serif",
    motion: "reduced",
    radius: "large",
  } as const;

  it("is drawn in the app's palette, without the event's bar or web fonts", () => {
    const { html } = renderCheckoutPage({
      ...pageInput(),
      fromApp: { theme: appTheme as never },
    });
    expect(html).toContain('class="tickets-page from-app"');
    expect(html).not.toContain('<header class="bar');
    expect(html).toContain("--bg:#0b1d2a");
    expect(html).toContain('<meta name="theme-color" content="#0b1d2a"/>');
    expect(html).toContain('data-motion="reduced"');
    expect(html).toContain("color-scheme:dark");
    // The first paint is the app's ground: set in the head before any stylesheet is asked for.
    const head = html.slice(0, html.indexOf("<title>"));
    expect(head).toContain('<meta name="color-scheme" content="dark"/>');
    expect(head).toContain("<style>html{background:#0b1d2a;color-scheme:dark}</style>");
    expect(html.indexOf("html{background:#0b1d2a")).toBeLessThan(html.indexOf("--bg:#0b1d2a"));
    expect(html).toMatch(/\.from-app\{--font-display:ui-serif/);
    expect(html).not.toContain("@font-face");
    expect(html).not.toContain('rel="preload" as="font"');
    expect(html).not.toContain("url(x)");
    // The primary stays a fill; as text it takes a colour that reads on the ground (4.5:1).
    const text = /--primary-text:(#[0-9a-f]{6})/.exec(html)?.[1];
    expect(text).toBeDefined();
    expect(text).not.toBe("#1d3b52");
    // The test banner and the script's data are the same as the site's.
    expect(html).toContain("data-tp-test");
    const site = renderCheckoutPage(pageInput()).html;
    const dataOf = (h: string) => /id="odeon-checkout">(.*?)<\/script>/s.exec(h)![1];
    expect(dataOf(html)).toBe(dataOf(site));
    expect(site).not.toContain("from-app");
    expect(site).not.toContain('name="color-scheme"');
  });

  it("takes the apps' shell colours without an app theme, the order and ticket pages too", () => {
    const token = "0b000000-0000-4000-8000-000000000001.AAAAAAAAAAAAAAAAAAAAAA";
    for (const render of [renderOrderPage, renderTicketPage]) {
      const { html } = render({ ...pageInput(), token, eventId: "e", fromApp: {} });
      expect(html).toContain('class="tickets-page from-app"');
      expect(html).toContain("color-scheme:light");
      expect(html).toContain('<meta name="theme-color" content="#ffffff"/>');
      expect(html).toContain('<meta name="referrer" content="no-referrer"/>');
    }
  });
});

describe("an app's claim code", () => {
  const CODE = "A".repeat(21) + "_-" + "z".repeat(20);

  /** A document at `href` with a tab's storage and history. */
  function page(href: string) {
    const url = new URL(href);
    const store = new Map<string, string>();
    const doc = {
      location: {
        get hash() {
          return url.hash;
        },
        get pathname() {
          return url.pathname;
        },
        get search() {
          return url.search;
        },
      },
      defaultView: {
        sessionStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => void store.set(k, v),
          removeItem: (k: string) => void store.delete(k),
        },
        history: {
          state: null,
          replaceState: (_s: unknown, _t: string, next: string) => {
            const moved = new URL(next, url);
            url.hash = moved.hash;
            url.search = moved.search;
            url.pathname = moved.pathname;
          },
        },
      },
    } as ClaimPage;
    return { doc, url, store };
  }

  it("leaves the address at once and is kept for the tab of an app's checkout", () => {
    const { doc, url } = page(`https://fest.example/tickets?source=app&session=s#claim=${CODE}`);
    takeClaimCode(doc, "ev", true);
    expect(url.href).toBe("https://fest.example/tickets?source=app&session=s");
    expect(claimCode(doc, "ev")).toBe(CODE);
    expect(claimCode(doc, "other")).toBeNull();
    forgetClaimCode(doc, "ev");
    expect(claimCode(doc, "ev")).toBeNull();
  });

  it("is never kept for the website, nor when it is not one", () => {
    const web = page(`https://fest.example/tickets#claim=${CODE}`);
    takeClaimCode(web.doc, "ev", false);
    expect(web.url.hash).toBe("");
    expect(claimCode(web.doc, "ev")).toBeNull();
    const short = page("https://fest.example/tickets?source=app#claim=abc");
    takeClaimCode(short.doc, "ev", true);
    expect(short.url.hash).toBe("");
    expect(claimCode(short.doc, "ev")).toBeNull();
    const other = page("https://fest.example/tickets?source=app#top");
    takeClaimCode(other.doc, "ev", true);
    expect(other.url.hash).toBe("#top");
  });
});

describe("openodeon Go's Save to the app", () => {
  it("opens Go on its scheme, and on Android only Go's package, falling back to the page", () => {
    const page = "https://fest.example/order/o.k?source=go";
    expect(goApp("order", "o.k", page)).toEqual({
      ios: "openodeon-go://order/o.k",
      android: `intent://order/o.k#Intent;scheme=openodeon-go;package=com.openodeon.go;S.browser_fallback_url=${encodeURIComponent(page)};end`,
    });
    expect(goApp("ticket", "t.v.k", page).ios).toBe("openodeon-go://ticket/t.v.k");
  });
});
