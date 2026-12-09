/** The edition's overview: the published state of the website and the app, and the content by group with its drafts. */
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import "../src/shell/areas.ts";
import { EventProvider } from "../src/content/context.tsx";
import { EditionOverviewPage } from "../src/routes/edition.tsx";
import { eventCtx, mockFetch, renderInApp } from "./render.tsx";

const diff = (from: number | null, unchanged: boolean) => ({
  from,
  to: null,
  hash: "h",
  unchanged,
  nextVersion: (from ?? 0) + 1,
});

/** The API: a published site, an app never published, and sessions with a draft. */
function api(extra: Record<string, unknown> = {}) {
  return mockFetch({
    "/v1/site/diff": diff(3, true),
    "/v1/app/diff": diff(null, false),
    "/v1/sessions": { items: [{ id: "s1", status: "draft" }], nextCursor: null },
    ...extra,
  });
}

describe("EditionOverviewPage", () => {
  it("says the website is published and the app is not", async () => {
    api();
    renderInApp(<EditionOverviewPage />, { router: true });
    const site = await screen.findByTestId("status-site");
    await waitFor(() => expect(site.textContent).toContain("Published, version 3"));
    expect(site.textContent).toContain("Up to date");
    expect(site.getAttribute("href")).toMatch(/\/site\/versions$/);
    const app = screen.getByTestId("status-app");
    await waitFor(() => expect(app.textContent).toContain("Not published yet"));
    expect(app.getAttribute("href")).toMatch(/\/app\/versions$/);
  });

  it("names the edition once, in the header, with its settings as an action of it", async () => {
    api();
    renderInApp(<EditionOverviewPage />, { router: true });
    expect(await screen.findByRole("heading", { level: 1, name: "2027" })).toBeTruthy();
    expect(screen.getAllByText("2027")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Edition settings" }).getAttribute("href")).toMatch(
      /\/ed\/[^/]+\/settings$/,
    );
  });

  it("says a published site has changes the live version lacks", async () => {
    api({ "/v1/site/diff": diff(2, false) });
    renderInApp(<EditionOverviewPage />, { router: true });
    const site = await screen.findByTestId("status-site");
    await waitFor(() => expect(site.textContent).toContain("Published, version 2"));
    expect(site.textContent).toContain("Changes not published yet");
  });

  it("says when the website is off", async () => {
    api();
    const answer = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) =>
      new URL(String(input)).pathname === "/v1/site/diff"
        ? new Response(JSON.stringify({ error: { code: "site_not_found" } }), {
            status: 404,
            headers: { "content-type": "application/json" },
          })
        : answer(input, init)) as typeof fetch;
    renderInApp(<EditionOverviewPage />, { router: true });
    const site = await screen.findByTestId("status-site");
    await waitFor(() => expect(site.textContent).toContain("Off: not set up yet"));
  });

  it("says a product the event does not have is not in its plan, without asking its state", async () => {
    const calls = api();
    const ctx = {
      ...eventCtx,
      event: { ...eventCtx.event, products: { site: true, app: false, tickets: true } },
    };
    renderInApp(
      <EventProvider value={ctx}>
        <EditionOverviewPage />
      </EventProvider>,
      { router: true },
    );
    const app = await screen.findByTestId("status-app");
    expect(app.textContent).toContain("Not included in this event's plan");
    expect(app.textContent).not.toContain("Not published yet");
    const site = screen.getByTestId("status-site");
    await waitFor(() => expect(site.textContent).toContain("Published, version 3"));
    expect(calls.some((c) => c.url.includes("/v1/app/diff"))).toBe(false);
  });

  it("groups the content as the sidebar does and links a section with drafts to its drafts", async () => {
    const calls = api();
    renderInApp(<EditionOverviewPage />, { router: true });
    expect(await screen.findByRole("heading", { level: 2, name: "Program" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Editorial" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Data" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Translation" })).toBeTruthy();

    const sessions = await screen.findByRole("link", { name: /^Sessions\s*Has drafts$/ });
    expect(sessions.getAttribute("href")).toMatch(/\/c\/sessions\?status=draft$/);
    const faq = await screen.findByRole("link", { name: /^FAQ\s*Up to date$/ });
    expect(faq.getAttribute("href")).toMatch(/\/c\/faqs$/);
    // A screen without a publication status says nothing about drafts.
    expect(screen.getByRole("link", { name: "Glossary" })).toBeTruthy();
    expect(screen.getByTestId("sections-with-drafts").textContent).toBe("1 section has drafts");

    // One request per screen with a status, asking for one draft: of what the edition holds, for
    // the lineup, the places, the partners and the banners.
    const draftCalls = calls.filter((c) => new URL(c.url).searchParams.get("status") === "draft");
    expect(draftCalls.every((c) => new URL(c.url).searchParams.get("limit") === "1")).toBe(true);
    expect(draftCalls.map((c) => new URL(c.url).pathname).sort()).toEqual([
      "/v1/activity-entries",
      "/v1/articles",
      "/v1/faqs",
      "/v1/lineup-entries",
      "/v1/partner-entries",
      "/v1/place-entries",
      "/v1/promo-entries",
      "/v1/sessions",
    ]);
  });

  it("counts a banner whose entry in the edition is a draft", async () => {
    api({ "/v1/promo-entries": { items: [{ id: "pe1", status: "draft" }], nextCursor: null } });
    renderInApp(<EditionOverviewPage />, { router: true });
    const banners = await screen.findByRole("link", { name: /^Banners\s*Has drafts$/ });
    expect(banners.getAttribute("href")).toMatch(/\/promos$/);
    await waitFor(() =>
      expect(screen.getByTestId("sections-with-drafts").textContent).toBe("2 sections have drafts"),
    );
  });

  it("shows a viewer the screens of its role only", async () => {
    api();
    renderInApp(<EditionOverviewPage />, { router: true, role: "viewer" });
    const program = (await screen.findByRole("heading", { level: 2, name: "Program" }))
      .parentElement!;
    expect(within(program).getByRole("link", { name: /^Sessions/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Import/ })).toBeNull();
    // Both products can be read by every role.
    expect(screen.getByTestId("status-site")).toBeTruthy();
    expect(screen.getByTestId("status-app")).toBeTruthy();
  });
});
