// @vitest-environment jsdom
// The order and ticket pages' "Save to the app" button (G3), drawn by the page's script from the
// order's `saveToApp`: the address for the phone's platform, none on a computer or without an
// app, first on the page with `?source=app` and after the tickets otherwise.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RETURN_AFTER_MS, startOrder } from "../tickets/order.ts";
import { renderOrderPage, renderTicketPage } from "../../src/index.ts";
import {
  fixtureFeeds,
  fixtureSnapshot,
  NOW,
  resolver,
  translator,
  URLS,
} from "../../test/harness.ts";
import { memoryData } from "../../test/memory-data.ts";

const TOKEN = "0b000000-0000-4000-8000-000000000001.AAAAAAAAAAAAAAAAAAAAAA";
const VIEW = "0b000000-0000-4000-8000-000000000002.v.AAAAAAAAAAAAAAAAAAAAAA";
const IOS = `odeonfest://order/${TOKEN}`;
const ANDROID = `intent://order/${TOKEN}#Intent;scheme=odeonfest;package=org.fest;S.browser_fallback_url=x;end`;
const UA = {
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  desktop:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

const ticket = {
  id: "0b000000-0000-4000-8000-000000000002",
  lineId: "0b000000-0000-4000-8000-000000000003",
  ticketTypeId: "0b000000-0000-4000-8000-000000000004",
  name: "Festival pass",
  state: "valid",
  test: false,
  price: 1000,
  secret: "ABC",
  shareToken: VIEW,
};

const order = (extra: Record<string, unknown> = {}) => ({
  id: "0b000000-0000-4000-8000-000000000001",
  eventId: "e",
  code: "ABC234",
  state: "paid",
  paymentStatus: "paid",
  test: false,
  answers: {},
  currency: "EUR",
  total: 1000,
  createdAt: "2026-01-01T00:00:00Z",
  canPay: false,
  settling: false,
  lines: [],
  tickets: [ticket],
  sessions: [],
  ...extra,
});

function page(kind: "order" | "ticket") {
  const snapshot = fixtureSnapshot("en", (s) => {
    s.event.name = "Fest";
  });
  const input = {
    snapshot,
    data: memoryData({ feeds: fixtureFeeds("en"), resolve: resolver(NOW) }),
    api: "/_/api/v1/events/e",
    orderBase: "/order",
    ticketBase: "/ticket",
    checkout: "/tickets",
    now: NOW,
    urls: URLS,
    t: translator("en"),
    token: kind === "order" ? TOKEN : VIEW,
    eventId: "e",
  };
  return (kind === "order" ? renderOrderPage(input) : renderTicketPage(input)).html;
}

/** The app addresses the page opened by itself. */
let opened: string[] = [];

/** Loads a page into the document as a phone of `ua` at `path`, answering its call with `body`. */
async function open(
  kind: "order" | "ticket",
  ua: string,
  body: unknown,
  path = `/${kind}/${kind === "order" ? TOKEN : VIEW}`,
) {
  document.documentElement.innerHTML = /<html[^>]*>([\s\S]*)<\/html>/.exec(page(kind))![1]!;
  window.history.replaceState(null, "", path);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
  );
  startOrder(document, (href) => opened.push(href));
  await vi.waitFor(() => {
    expect(document.querySelector("[data-tp-order]")!.getAttribute("aria-busy")).toBeNull();
  });
  return document.querySelector<HTMLElement>("[data-tp-order]")!;
}

const button = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLAnchorElement>("a")].find((a) =>
    /^(Save|Back) to the app$/.test(a.textContent ?? ""),
  );

beforeEach(() => {
  document.documentElement.innerHTML = "";
  opened = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Save to the app", () => {
  it("opens the app on an iPhone by its scheme and on Android by its intent", async () => {
    const app = { ios: IOS, android: ANDROID };
    expect(button(await open("order", UA.iphone, order({ saveToApp: app })))?.href).toBe(IOS);
    expect(
      button(await open("order", UA.android, order({ saveToApp: app })))?.getAttribute("href"),
    ).toBe(ANDROID);
  });

  it("is not offered on a computer, or without the app's address", async () => {
    const app = { ios: IOS, android: ANDROID };
    expect(button(await open("order", UA.desktop, order({ saveToApp: app })))).toBeUndefined();
    expect(button(await open("order", UA.iphone, order()))).toBeUndefined();
    expect(button(await open("order", UA.iphone, order({ saveToApp: { android: ANDROID } })))).toBe(
      undefined,
    );
    // Not for an order that holds no tickets and will hold none.
    expect(
      button(await open("order", UA.iphone, order({ state: "expired", saveToApp: app }))),
    ).toBeUndefined();
  });

  it("comes first with ?source=app, after the thanks, and after the tickets otherwise", async () => {
    const app = { ios: IOS };
    const first = (root: HTMLElement) =>
      root.firstElementChild?.querySelector("a")?.textContent ?? null;
    const plain = await open("order", UA.iphone, order({ saveToApp: app }));
    expect(button(plain)).toBeDefined();
    expect(first(plain)).not.toBe("Save to the app");
    const fromApp = await open(
      "order",
      UA.iphone,
      order({ saveToApp: app }),
      `/order/${TOKEN}?source=app`,
    );
    expect(first(fromApp)).toBe("Back to the app");
    // Paid in a checkout the app opened: the thanks first, then the way back to the app, and
    // no word of waiting for it.
    sessionStorage.setItem("odeon.claim.e", "A".repeat(43));
    const back = await open(
      "order",
      UA.iphone,
      order({ saveToApp: app, email: "ana@example.org" }),
      `/order/${TOKEN}?source=app`,
    );
    const texts = [...back.children].slice(0, 2).map((x) => x.textContent ?? "");
    expect(texts[0]).toMatch(/^Thank you\./);
    expect(texts[1]).toMatch(/^Back to the appOpens the app with your tickets/);
    expect(button(back)?.getAttribute("href")).toBe(IOS);
    // A pending order is saved too: its tickets come once it is paid.
    expect(
      button(
        await open("order", UA.iphone, order({ state: "pending", tickets: [], saveToApp: app })),
      ),
    ).toBeDefined();
  });

  it("opens the app by itself five seconds after a paid checkout the app opened", async () => {
    const app = { ios: IOS, android: ANDROID };
    const timers = vi.spyOn(globalThis, "setTimeout");
    const returns = () =>
      timers.mock.calls.filter((c) => c[1] === RETURN_AFTER_MS).map((c) => c[0] as () => void);
    // Without a claim code the app is not expected back: the button alone.
    await open("order", UA.android, order({ saveToApp: app }), `/order/${TOKEN}?source=app`);
    expect(returns()).toEqual([]);
    // With one, nothing at first, then the button's address.
    sessionStorage.setItem("odeon.claim.e", "A".repeat(43));
    await open("order", UA.android, order({ saveToApp: app }), `/order/${TOKEN}?source=app`);
    expect(RETURN_AFTER_MS).toBe(5000);
    expect(returns()).toHaveLength(1);
    expect(opened).toEqual([]);
    returns()[0]!();
    expect(opened).toEqual([ANDROID]);
    // Not from a page the person left behind.
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    returns()[0]!();
    expect(opened).toEqual([ANDROID]);
    // A pending order, or a computer, has nothing to open.
    sessionStorage.setItem("odeon.claim.e", "A".repeat(43));
    await open("order", UA.desktop, order({ saveToApp: app }), `/order/${TOKEN}?source=app`);
    expect(returns()).toHaveLength(1);
  });

  it("is on a ticket's page", async () => {
    const answer = {
      eventId: "e",
      capability: "view",
      ticket,
      personalized: false,
      saveToApp: { ios: `odeonfest://ticket/${VIEW}` },
    };
    const root = await open("ticket", UA.iphone, answer, `/ticket/${VIEW}?source=app`);
    expect(button(root)?.href).toBe(`odeonfest://ticket/${VIEW}`);
    expect(root.firstElementChild?.querySelector("a")?.textContent).toBe("Back to the app");
  });
});
