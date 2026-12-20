/**
 * Native ticket sales on the website: `tickets@1`'s `sale` style, a session's ticket button when
 * it sells natively, the link to the checkout, and the checkout, order and ticket pages.
 */
import type { SessionItem, TicketTypeItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../src/blocks/index.tsx";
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
