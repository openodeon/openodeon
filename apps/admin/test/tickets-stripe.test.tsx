/**
 * A payment account's guided connection to Stripe: the key saved alone and checked at once, the
 * webhook made by openodeon or by hand, the check, the connected state with its actions, picking
 * up where the server's state stands, and what members who may not enter keys see. And, on an
 * install with a Stripe App, the one button in its place, what coming back from Stripe says, and
 * an account connected that way.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { StripeConnection } from "../src/tickets/stripe-connection.tsx";
import { keyChecklist, stripeDashboard } from "../src/tickets/stripe-connection/model.ts";
import { renderInApp } from "./render.tsx";

const ACCOUNT = "00000000-0000-4000-8000-0000000000f1";
const account = {
  id: ACCOUNT,
  schemaVersion: 1 as const,
  name: "Main",
  mode: "test" as const,
  provider: "stripe" as const,
  legalName: "Fest SL",
  streetAddress: "Calle Mayor 1",
  connected: false,
  createdAt: "2027-01-01T00:00:00Z",
  updatedAt: "2027-01-01T00:00:00Z",
};
const EVENTS = ["checkout.session.completed", "charge.refunded"];

type Creds = Record<string, unknown>;
type Check = Record<string, unknown>;

const check = (
  o: Partial<{ problems: string[]; webhookWrite: boolean | null; notes: string[] }>,
) => {
  const problems = o.problems ?? [];
  return {
    ok: problems.length === 0,
    problems,
    notes: o.notes ?? [],
    livemode: false,
    webhook: { url: "https://x.test/hook", found: true, missingEvents: [] },
    permissions: { missing: [], unchecked: [], webhookWrite: o.webhookWrite ?? true },
  };
};

/** The account's credentials API, in memory, and what was sent to it. */
function serve(start: Creds, o: { checks?: Check[]; setup?: { status: number; error: Creds } }) {
  let creds: Creds = {
    connected: false,
    connection: "none",
    stripeApp: false,
    keySet: false,
    webhook: "none",
    webhookUrl: `https://x.test/v1/webhooks/stripe/${ACCOUNT}`,
    webhookEvents: EVENTS,
    ...start,
  };
  const checks = [...(o.checks ?? [])];
  const sent: { method: string; path: string; body: unknown }[] = [];
  const base = `/v1/payment-accounts/${ACCOUNT}`;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (method !== "GET") sent.push({ method, path: url.pathname, body });
    const json = (v: unknown, status = 200) =>
      new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    const p = url.pathname;
    if (p === `${base}/credentials` && method === "GET") return json(creds);
    if (p === `${base}/credentials` && method === "PUT") {
      creds = {
        ...creds,
        ...(body.restrictedKey
          ? {
              keySet: true,
              connection: "key",
              keyLast4: body.restrictedKey.slice(-4),
              keyMode: "test",
            }
          : {}),
        ...(body.webhookSecret ? { webhook: "manual", connected: true } : {}),
      };
      delete creds.lastCheck;
      return json(creds);
    }
    if (p === `${base}/credentials` && method === "DELETE") {
      creds = { ...creds, keySet: false, connected: false, connection: "none", webhook: "none" };
      return new Response(null, { status: 204 });
    }
    if (p === `${base}/stripe-app` && method === "POST") {
      return json({ url: `${window.location.origin}${window.location.pathname}#stripe` });
    }
    if (p === `${base}/webhook` && method === "POST") {
      if (o.setup) return json({ error: o.setup.error }, o.setup.status);
      creds = { ...creds, webhook: "automatic", webhookEndpointId: "we_1", connected: true };
      delete creds.lastCheck;
      return json(creds);
    }
    if (p === `${base}/webhook` && method === "DELETE") {
      creds = { ...creds, webhook: "none", connected: false };
      return json(creds);
    }
    if (p === `${base}/verify`) {
      const r = checks.shift() ?? check({});
      creds = { ...creds, lastCheck: { at: "2027-01-02T10:00:00Z", ok: r.ok } };
      return json(r);
    }
    return json({ items: [], nextCursor: null });
  }) as typeof fetch;
  return { sent, creds: () => creds };
}

const paste = async (label: string, text: string) => {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText(label), text);
  return user;
};

describe("the Stripe connection", () => {
  it("lists the permissions for each way of making the webhook, in Stripe's words", () => {
    expect(keyChecklist("automatic")).toContain("Webhook Endpoints: Write");
    expect(keyChecklist("automatic")).not.toContain("Webhook Endpoints: Read");
    expect(keyChecklist("manual")).toContain("Webhook Endpoints: Read");
    expect(keyChecklist("manual")).not.toContain("Webhook Endpoints: Write");
    expect(keyChecklist("manual")).toContain("Checkout Sessions: Write");
    expect(stripeDashboard("test", "apikeys")).toBe("https://dashboard.stripe.com/test/apikeys");
    expect(stripeDashboard("live", "webhooks")).toBe("https://dashboard.stripe.com/webhooks");
  });

  it("saves the key alone, checks it at once, then sets the webhook up and checks again", async () => {
    const api = serve({}, { checks: [check({ problems: ["webhook_not_set_up"] }), check({})] });
    renderInApp(<StripeConnection account={account} />, { router: true });
    expect(await screen.findByRole("heading", { name: "Create a restricted key" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open API keys in Stripe/ }).getAttribute("href")).toBe(
      "https://dashboard.stripe.com/test/apikeys",
    );
    expect(screen.getByText("Webhook Endpoints: Write")).toBeTruthy();
    // The other mode's key is refused here, before anything is sent.
    const user = await paste("Restricted key", "rk_live_nope");
    await user.click(screen.getByRole("button", { name: "Save and check the key" }));
    expect(
      screen.getByText("A restricted key of this account's mode starts with rk_test_."),
    ).toBeTruthy();
    expect(api.sent).toEqual([]);
    await user.clear(screen.getByLabelText("Restricted key"));
    await user.type(screen.getByLabelText("Restricted key"), "rk_test_abcd1234");
    await user.click(screen.getByRole("button", { name: "Save and check the key" }));
    // Saved alone, checked, and on to the webhook, which takes the focus.
    const hook = await screen.findByRole("heading", { name: "Set up the webhook" });
    await waitFor(() => expect(document.activeElement).toBe(hook));
    expect(api.sent.slice(0, 2)).toEqual([
      {
        method: "PUT",
        path: `/v1/payment-accounts/${ACCOUNT}/credentials`,
        body: { restrictedKey: "rk_test_abcd1234" },
      },
      { method: "POST", path: `/v1/payment-accounts/${ACCOUNT}/verify`, body: null },
    ]);
    expect(
      (screen.getByRole("radio", { name: /Set it up for me/ }) as HTMLInputElement).checked,
    ).toBe(true);
    await user.click(screen.getByRole("button", { name: "Set up the webhook" }));
    expect(
      await screen.findByText(
        "Connected. Stripe takes the key, the key may do what it must, and the webhook sends every event.",
      ),
    ).toBeTruthy();
    expect(api.sent.map((x) => `${x.method} ${x.path.split("/").at(-1)}`)).toEqual([
      "PUT credentials",
      "POST verify",
      "POST webhook",
      "POST verify",
    ]);
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Set up by openodeon (we_1)")).toBeTruthy();
    expect(screen.getByText("Passed")).toBeTruthy();
  });

  it("shows the key's problems in place and stays on the key", async () => {
    serve({}, { checks: [check({ problems: ["key_invalid"] })] });
    renderInApp(<StripeConnection account={account} />, { router: true });
    const user = await paste("Restricted key", "rk_test_madeup0000");
    await user.click(screen.getByRole("button", { name: "Save and check the key" }));
    expect(
      await screen.findByText(
        "Stripe refused the key. Check that it was copied whole and has not been deleted.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Create a restricted key" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  });

  it("says when the key may not write webhook endpoints, and offers to check again or do it by hand", async () => {
    const api = serve(
      { keySet: true, keyLast4: "1234", keyMode: "test" },
      {
        setup: {
          status: 422,
          error: { code: "webhook_permission_missing", permission: "webhook_endpoints_write" },
        },
        checks: [check({ problems: ["webhook_not_set_up"], webhookWrite: false })],
      },
    );
    renderInApp(<StripeConnection account={account} />, { router: true });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Set up the webhook" }));
    expect(await screen.findByText(/The key may not write webhook endpoints/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "I added it, check again" }));
    await waitFor(() => expect(api.sent.at(-1)?.path).toContain("/verify"));
    await user.click(screen.getByRole("button", { name: "Create it myself instead" }));
    // By hand: the address, the events, and the secret.
    expect(screen.getByRole("link", { name: /Open Webhooks in Stripe/ }).getAttribute("href")).toBe(
      "https://dashboard.stripe.com/test/webhooks",
    );
    expect(screen.getByRole("button", { name: "Copy all events" })).toBeTruthy();
    expect((screen.getByLabelText("Endpoint address") as HTMLInputElement).value).toBe(
      `https://x.test/v1/webhooks/stripe/${ACCOUNT}`,
    );
    await user.type(screen.getByLabelText("Webhook signing secret"), "whsec_abc");
    await user.click(screen.getByRole("button", { name: "Save the signing secret" }));
    expect(await screen.findByRole("heading", { name: "Check the connection" })).toBeTruthy();
    expect(api.sent.find((x) => x.method === "PUT")?.body).toEqual({ webhookSecret: "whsec_abc" });
  });

  it("explains an endpoint that already sends to the address", async () => {
    serve(
      { keySet: true, keyLast4: "1234" },
      { setup: { status: 409, error: { code: "webhook_exists", endpointId: "we_theirs" } } },
    );
    renderInApp(<StripeConnection account={account} />, { router: true });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Set up the webhook" }));
    expect(await screen.findByText(/already has a webhook endpoint \(we_theirs\)/)).toBeTruthy();
  });

  it("picks up at the check, and once connected offers to redo the webhook or disconnect", async () => {
    const api = serve(
      { keySet: true, keyLast4: "1234", keyMode: "test", webhook: "manual", connected: true },
      { checks: [check({ notes: ["webhook_write_unneeded"] })] },
    );
    renderInApp(<StripeConnection account={account} />, { router: true });
    expect(await screen.findByRole("heading", { name: "Check the connection" })).toBeTruthy();
    expect(await screen.findByText(/which a webhook you made yourself does not need/)).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Created in Stripe by hand")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    await waitFor(() =>
      expect(api.sent.at(-1)).toMatchObject({
        method: "DELETE",
        path: `/v1/payment-accounts/${ACCOUNT}/credentials`,
      }),
    );
    expect(await screen.findByRole("heading", { name: "Create a restricted key" })).toBeTruthy();
  });

  it("tells members who may not enter keys to ask an owner or an admin", async () => {
    serve({}, {});
    renderInApp(<StripeConnection account={account} />, { role: "sales", router: true });
    expect(
      await screen.findByText(/Only the organization's owners and admins can enter or remove/),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Restricted key")).toBeNull();
  });

  it("offers one button on an install with a Stripe App, the key one click away", async () => {
    const api = serve({ stripeApp: true }, {});
    renderInApp(<StripeConnection account={account} />, { router: true });
    expect(await screen.findByRole("button", { name: "Connect with Stripe" })).toBeTruthy();
    expect(screen.queryByLabelText("Restricted key")).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Use a restricted key instead" }));
    expect(await screen.findByLabelText("Restricted key")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Back to Connect with Stripe" }));
    expect(screen.queryByLabelText("Restricted key")).toBeNull();
    // The address the server answers is opened: here one that changes only the fragment.
    await user.click(screen.getByRole("button", { name: "Connect with Stripe" }));
    await waitFor(() => expect(window.location.hash).toBe("#stripe"));
    expect(api.sent).toEqual([
      { method: "POST", path: `/v1/payment-accounts/${ACCOUNT}/stripe-app`, body: null },
    ]);
    window.location.hash = "";
  });

  it("says how coming back from Stripe ended, once", async () => {
    serve({ stripeApp: true }, {});
    window.history.replaceState(null, "", "?stripe=stripe_app_mode_mismatch");
    renderInApp(<StripeConnection account={account} />, { router: true });
    expect(await screen.findByText(/installed in the other mode than this account/)).toBeTruthy();
    expect(window.location.search).toBe("");
  });

  it("shows an account connected through the app, a lost access, and what disconnecting leaves in Stripe", async () => {
    const api = serve(
      { stripeApp: true, connection: "app", connected: true, stripeAccountId: "acct_1Fest" },
      { checks: [check({ problems: ["key_invalid"] })] },
    );
    renderInApp(<StripeConnection account={account} />, { router: true });
    expect(await screen.findByText("acct_1Fest")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Replace the key" })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Check the connection" }));
    expect(await screen.findByText(/no longer gives the app access to this account/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/uninstall it in Stripe's dashboard/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    await waitFor(() =>
      expect(api.sent.at(-1)).toMatchObject({
        method: "DELETE",
        path: `/v1/payment-accounts/${ACCOUNT}/credentials`,
      }),
    );
    expect(await screen.findByRole("button", { name: "Connect with Stripe" })).toBeTruthy();
  });

  it("lets an account connected with a key move to the Stripe App, or keep its key", async () => {
    serve(
      {
        stripeApp: true,
        connection: "key",
        keySet: true,
        keyLast4: "1234",
        keyMode: "test",
        webhook: "manual",
        connected: true,
        lastCheck: { at: "2027-01-02T10:00:00Z", ok: true },
      },
      {},
    );
    renderInApp(<StripeConnection account={account} />, { router: true });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Connect with Stripe" }));
    expect(await screen.findByRole("heading", { name: "Connect with Stripe" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep the current connection" }));
    expect(await screen.findByText("Created in Stripe by hand")).toBeTruthy();
  });

  it("offers the Stripe App from a key's unfinished steps too", async () => {
    serve(
      { stripeApp: true, connection: "key", keySet: true, webhook: "manual", connected: true },
      { checks: [check({ problems: ["key_invalid"] })] },
    );
    renderInApp(<StripeConnection account={account} />, { router: true });
    expect(await screen.findByRole("heading", { name: "Check the connection" })).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Connect with Stripe" }));
    expect(await screen.findByRole("heading", { name: "Connect with Stripe" })).toBeTruthy();
    expect(screen.getByTestId("stripe-app-connect")).toBeTruthy();
  });
});
