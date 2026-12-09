/**
 * The domains tab of the event's settings against a faked API: the platform label (and the hint without a base domain),
 * a pending name with its DNS records and status in words, check again, make primary only once
 * verified, removal, the limit error, the list read again while a name is pending, and the
 * explanation shown to roles without `settings:manage`, and the rename of the platform label,
 * which warns that app links on the old name stop working when the event has an app.
 */
import type { SiteDomain } from "@openodeon/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShareApp } from "../../src/app/settings/share-app.tsx";
import { DomainsScreen } from "../../src/event-settings/domains.tsx";
import { renderInApp } from "../render.tsx";

const EVENT = "00000000-0000-4000-8000-000000000001";

const row = (over: Partial<SiteDomain>): SiteDomain => ({
  id: "d0",
  eventId: EVENT,
  kind: "custom",
  hostname: "lakefest.example",
  host: "lakefest.example",
  isPrimary: false,
  status: "pending",
  statusDetail: null,
  verifiedAt: null,
  checkedAt: null,
  createdAt: "2027-01-01T00:00:00Z",
  updatedAt: "2027-01-01T00:00:00Z",
  dns: null,
  ...over,
});

const platform = (host: string | null = "lake.sites.example") =>
  row({ id: "p", kind: "platform", hostname: "lake", host, status: "verified" });

/** The `/v1/site-domains` routes in memory. */
function fakeDomains(
  items: SiteDomain[],
  appLink: string | null = null,
  { hold }: { hold?: () => Promise<void> } = {},
) {
  const calls: string[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fail = (status: number, code: string, details: Record<string, unknown> = {}) =>
    json({ error: { code, message: code, ...details } }, status);
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url.pathname}`);
    const [, , , id, action] = url.pathname.split("/");
    if (url.pathname === "/v1/app-identity") {
      await hold?.();
      // The link is on the primary name once there is one, as the server makes it.
      const primary = items.find((d) => d.isPrimary && d.status === "verified");
      const host = primary?.host ?? items.find((d) => d.kind === "platform")?.host;
      return json({
        iosBundleId: "org.lake.app",
        androidApplicationId: null,
        iosStoreListed: false,
        androidStoreListed: false,
        appLink: {
          url: appLink === null ? null : `https://${host}/app`,
          hosts: host ? [host] : [],
          path: "/app",
          claimed: { ios: null, android: null },
        },
      });
    }
    if (url.pathname === "/v1/site-domains" && method === "GET") return json({ items });
    if (url.pathname === "/v1/site-domains" && method === "POST") {
      const { hostname } = JSON.parse(String(init!.body)) as { hostname: string };
      if (hostname === "full.org") return fail(403, "limit_reached", { limit: "custom_domains" });
      if (hostname === "nope") return fail(400, "invalid_hostname", { reason: "single_label" });
      const added = [row({ id: `n${items.length}`, hostname, host: hostname })];
      items.push(...added);
      return json({ items: added }, 201);
    }
    const i = items.findIndex((d) => d.id === id);
    if (method === "DELETE") {
      items.splice(i, 1);
      return json(null, 204);
    }
    if (method === "PATCH") {
      const { hostname } = JSON.parse(String(init!.body)) as { hostname: string };
      items[i] = { ...items[i]!, hostname, host: `${hostname}.sites.example` };
      return json(items[i]);
    }
    if (action === "verify") {
      items[i] = {
        ...items[i]!,
        status: "verified",
        statusDetail: null,
        checkedAt: new Date().toISOString(),
      };
      return json(items[i]);
    }
    if (action === "primary") {
      if (items[i]!.status !== "verified") return fail(409, "not_verified");
      items[i] = { ...items[i]!, isPrimary: true };
      return json(items[i]);
    }
    return fail(404, "not_found");
  }) as typeof fetch;
  return { calls, items };
}

const render = async (role = "owner") => renderInApp(<DomainsScreen />, { router: true, role });

afterEach(() => vi.useRealTimers());

describe("the domains tab", () => {
  it("shows a pending name with its records and its status in words", async () => {
    fakeDomains([
      platform(),
      row({
        statusDetail: "txt_missing",
        dns: {
          kind: "apex",
          records: [
            { type: "A", name: "@", value: "203.0.113.7" },
            { type: "TXT", name: "_openodeon", value: "openodeon-site-verification=abc" },
          ],
        },
      }),
    ]);
    await render();
    const item = await screen.findByTestId("custom-domain");
    expect(
      within(item).getByText("Waiting for DNS", { selector: "span:not(.sr-only)" }),
    ).toBeTruthy();
    expect(
      within(item).getByText(
        "The name reaches this install, but the TXT record that proves it is yours was not found.",
      ),
    ).toBeTruthy();
    const table = within(item).getByRole("table");
    expect(within(table).getByText("openodeon-site-verification=abc")).toBeTruthy();
    expect(within(table).getByRole("button", { name: "Copy Value 203.0.113.7" })).toBeTruthy();
    expect(within(item).getByRole("button", { name: "Make primary" })).toHaveProperty(
      "disabled",
      true,
    );
    const open = within(item).getByRole("link", { name: "Open https://lakefest.example" });
    expect(open.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("https://lake.sites.example")).toBeTruthy();
  });

  it("checks again, then makes the verified name primary", async () => {
    const api = fakeDomains([platform(), row({})]);
    await render();
    const item = await screen.findByTestId("custom-domain");
    await userEvent.click(within(item).getByRole("button", { name: "Check again" }));
    await waitFor(() =>
      expect(within(item).getByRole("button", { name: "Make primary" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    await userEvent.click(within(item).getByRole("button", { name: "Make primary" }));
    await waitFor(() => expect(within(item).getByText("Primary")).toBeTruthy());
    expect(api.calls).toContain("POST /v1/site-domains/d0/primary");
  });

  it("adds a name, explains a refusal, and removes a name after asking", async () => {
    const api = fakeDomains([platform()]);
    await render();
    const input = await screen.findByRole("textbox", { name: "Domain" });
    await userEvent.type(input, "full.org");
    await userEvent.click(screen.getByRole("button", { name: "Add the domain" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /used all the custom domains its plan allows/,
    );
    await userEvent.clear(input);
    await userEvent.type(input, "nope");
    await userEvent.click(screen.getByRole("button", { name: "Add the domain" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "A domain needs at least two parts, like myfestival.org.",
    );
    await userEvent.clear(input);
    await userEvent.type(input, "www.lake.org");
    await userEvent.click(screen.getByRole("button", { name: "Add the domain" }));
    await screen.findByTestId("custom-domain");
    await userEvent.click(screen.getByRole("button", { name: "Remove www.lake.org" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByTestId("custom-domain")).toBeNull());
    expect(api.items.map((d) => d.hostname)).toEqual(["lake"]);
  });

  it("reads the list again while a name is pending", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeDomains([platform(), row({})]);
    await render();
    await screen.findByTestId("custom-domain");
    const reads = () => api.calls.filter((c) => c === "GET /v1/site-domains").length;
    const before = reads();
    await vi.advanceTimersByTimeAsync(10_500);
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("asks the operator for a base domain when the platform name has no host", async () => {
    fakeDomains([platform(null)]);
    await render();
    expect(await screen.findByText(/This install has no base domain/)).toBeTruthy();
  });

  it("explains instead of listing for a role without settings:manage", async () => {
    const api = fakeDomains([platform()]);
    await render("editor");
    expect(
      await screen.findByText("Domains are managed by the organization's admins"),
    ).toBeTruthy();
    expect(api.calls.filter((c) => c.includes("site-domains"))).toEqual([]);
  });

  it("renames the label after asking, and warns that app links on the old name stop working", async () => {
    const api = fakeDomains([platform()], "https://lake.sites.example/app");
    await render();
    const label = await screen.findByRole("textbox", { name: "Label" });
    await userEvent.clear(label);
    await userEvent.type(label, "lakefest");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    const dialog = within(
      await screen.findByRole("alertdialog", { name: "Rename to lakefest.sites.example?" }),
    );
    expect(
      await dialog.findByText(
        /The event's app opens links on lake\.sites\.example\. Links and QR codes/,
      ),
    ).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(api.calls).toContain("PATCH /v1/site-domains/p"));
    expect(await screen.findByText("https://lakefest.sites.example")).toBeTruthy();
  });

  it("renames without the app warning when the event has no app", async () => {
    const api = fakeDomains([platform()], null);
    await render();
    await waitFor(() => expect(api.calls).toContain("GET /v1/app-identity"));
    const label = await screen.findByRole("textbox", { name: "Label" });
    await userEvent.clear(label);
    await userEvent.type(label, "lakefest");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/stops answering at once/)).toBeTruthy();
    expect(dialog.queryByText(/The event's app opens links/)).toBeNull();
  });

  it("gives the share dialog the link on the new primary name, never the old one", async () => {
    const held: (() => void)[] = [];
    let holding = false;
    const api = fakeDomains(
      [platform(), row({ status: "verified", host: "lakefest.example" })],
      "app",
      {
        hold: () =>
          holding ? new Promise<void>((resolve) => held.push(resolve)) : Promise.resolve(),
      },
    );
    renderInApp(
      <>
        <DomainsScreen />
        <ShareApp />
      </>,
      { router: true },
    );
    await waitFor(() => expect(api.calls).toContain("GET /v1/app-identity"));
    const item = await screen.findByTestId("custom-domain");
    // From here the identity answers only when released: the dialog must not show the cached link.
    holding = true;
    await userEvent.click(within(item).getByRole("button", { name: "Make primary" }));
    await waitFor(() => expect(api.calls).toContain("POST /v1/site-domains/d0/primary"));
    await userEvent.click(screen.getByRole("button", { name: "Share the app" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Share the app" }));
    expect(dialog.queryByTestId("app-share-link")).toBeNull();
    expect(document.body.textContent).not.toContain("https://lake.sites.example/app");
    holding = false;
    expect(held.length).toBeGreaterThan(0);
    for (const go of held) go();
    expect(await dialog.findByTestId("app-share-link")).toHaveProperty(
      "value",
      "https://lakefest.example/app",
    );
  });
});
