/**
 * Open in openodeon Go against a fake API: only `app:write` sees it; the
 * link is made with the chosen lifetime after pending edits are sent, and shows as a QR code and as
 * text to copy; a refusal says why; edits that could not be saved are named.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { OpenInGo } from "../../src/app/preview/open-in-go.tsx";
import { event } from "../render.tsx";
import { serve, type Served } from "../site/publish/serve.ts";
import { fakeApp, renderAppScreen } from "./fakes.tsx";

const LINKS = /^\/v1\/app\/preview-links$/;
const answer = {
  url: "https://odeon.example.org/go/tok.1800000000.sig",
  token: "tok.1800000000.sig",
  expiresAt: "2027-01-01T01:00:00Z",
};

let api: Served;
beforeEach(() => {
  api = serve();
});

async function openDialog(role = "owner") {
  const app = await fakeApp();
  const user = userEvent.setup();
  renderAppScreen(<OpenInGo />, { store: app.store, role });
  await user.click(await screen.findByRole("button", { name: "Open in openodeon Go" }));
  const dialog = await screen.findByRole("dialog", { name: "Open in openodeon Go" });
  return { ...app, user, d: within(dialog) };
}

describe("open in openodeon Go", () => {
  it("is not offered without app:write", async () => {
    for (const role of ["editor", "translator", "viewer"]) {
      const { store } = await fakeApp();
      const { unmount } = renderAppScreen(<OpenInGo />, { store, role });
      expect(screen.queryByRole("button", { name: "Open in openodeon Go" })).toBeNull();
      unmount();
    }
  });

  it("makes a link with the chosen lifetime, shows it as a QR code and as text, and copies it", async () => {
    api.on("POST", LINKS, answer);
    const { d, user } = await openDialog();
    expect(d.getByText(/items that are not published do not show/)).toBeTruthy();
    expect(d.getByText(/needs the openodeon Go app installed/)).toBeTruthy();
    expect(d.getByRole("combobox", { name: "Works for" })).toHaveProperty("value", "86400");
    await user.selectOptions(d.getByRole("combobox", { name: "Works for" }), "3600");
    await user.click(d.getByRole("button", { name: "Create the link" }));

    const qr = await d.findByRole("img", { name: "QR code of the link for openodeon Go" });
    expect(qr.querySelector("path")?.getAttribute("d")).toMatch(/^M/);
    expect(d.getByTestId("go-link")).toHaveProperty("value", answer.url);
    const made = api.calls.find((c) => LINKS.test(c.path));
    expect(made?.body).toEqual({ expiresIn: 3600 });
    expect(made?.search.get("event")).toBe(event.id);
    expect(d.getByText(/^Works until/)).toBeTruthy();
    expect(d.getByText(/cannot be taken back/)).toBeTruthy();

    await user.click(d.getByRole("button", { name: "Copy" }));
    expect(await navigator.clipboard.readText()).toBe(answer.url);
    expect(d.getAllByText("Copied").length).toBeGreaterThan(0);

    await user.click(d.getByRole("button", { name: "Create another link" }));
    expect(d.getByRole("button", { name: "Create the link" })).toBeTruthy();
  });

  it("sends pending edits before making the link", async () => {
    let sentFirst = -1;
    const app = await fakeApp();
    api.handle("POST", LINKS, () => {
      sentFirst = app.source.sent.length;
      return answer;
    });
    app.store.apply({ kind: "screen.update", screenId: "home", title: { en: "Start" } });
    const user = userEvent.setup();
    renderAppScreen(<OpenInGo />, { store: app.store });
    await user.click(await screen.findByRole("button", { name: "Open in openodeon Go" }));
    const d = within(await screen.findByRole("dialog", { name: "Open in openodeon Go" }));
    await user.click(d.getByRole("button", { name: "Create the link" }));
    await d.findByTestId("go-link");
    expect(sentFirst).toBe(1);
    expect(d.queryByText(/not saved yet/)).toBeNull();
  });

  it("says when edits could not be saved, so the phone lacks them", async () => {
    api.on("POST", LINKS, answer);
    const app = await fakeApp();
    app.source.others((doc) => ({
      ...doc,
      screens: doc.screens.map((s) => (s.id === "home" ? { ...s, title: { en: "Theirs" } } : s)),
    }));
    app.store.apply({ kind: "screen.update", screenId: "home", title: { en: "Mine" } });
    const user = userEvent.setup();
    renderAppScreen(<OpenInGo />, { store: app.store });
    await user.click(await screen.findByRole("button", { name: "Open in openodeon Go" }));
    const d = within(await screen.findByRole("dialog", { name: "Open in openodeon Go" }));
    await user.click(d.getByRole("button", { name: "Create the link" }));
    await d.findByTestId("go-link");
    expect(app.store.hasUnsaved()).toBe(true);
    expect(d.getByText(/not saved yet/)).toBeTruthy();
  });

  it("says why a link was refused, and lets the person try again", async () => {
    api.on("POST", LINKS, { status: 403, code: "forbidden" });
    const { d, user } = await openDialog();
    await user.click(d.getByRole("button", { name: "Create the link" }));
    await waitFor(() => expect(d.getByRole("alert")).toBeTruthy());
    expect(d.queryByTestId("go-link")).toBeNull();
    expect(d.getByRole("button", { name: "Create the link" })).toHaveProperty("disabled", false);
  });
});
