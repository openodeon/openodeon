/**
 * App links in the admin against a fake API: the identity's store switches,
 * off and disabled without the store's id and switched off when it is cleared, a refusal of the
 * server shown on its switch; the Play signing certificate fingerprints, normalised from what
 * people paste and checked as the server checks them; and "Share the app" with its link, copy,
 * QR code, stores, the hosts the latest builds claim, and the event without an app.
 */
import type { AppIdentity } from "@openodeon/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import {
  AppIdentityScreen,
  fingerprintList,
  identityErrors,
  identityPatch,
} from "../../src/app/settings/identity.tsx";
import { ShareApp } from "../../src/app/settings/share-app.tsx";
import { ApiAddressNotice, ApiDomainRefusal } from "../../src/app/builds/list.tsx";
import { renderInApp } from "../render.tsx";
import { serve, type Served } from "../site/publish/serve.ts";

const FP =
  "14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5";
const FP2 = FP.replace(/^14/, "15");

const identity = (over: Partial<AppIdentity> = {}): AppIdentity =>
  ({
    eventId: "00000000-0000-4000-8000-000000000001",
    iosBundleId: "org.lake.app",
    androidApplicationId: "org.lake.app",
    displayName: { en: "Lake" },
    urlScheme: "lake",
    iconId: null,
    splashId: null,
    appVersion: null,
    splashColor: null,
    version: "1.0.0",
    appleTeamId: null,
    ascAppId: null,
    playTrack: "internal",
    iosStoreListed: false,
    androidStoreListed: false,
    androidCertFingerprints: [],
    ring: "general",
    updatedAt: "2027-01-01T00:00:00Z",
    missing: { ios: [], android: [] },
    appLink: {
      url: "https://lake.sites.example/app",
      hosts: ["lake.sites.example"],
      path: "/app",
      claimed: { ios: null, android: null },
    },
    ...over,
  }) as AppIdentity;

let api: Served;
beforeEach(() => {
  api = serve();
});

const stored = {
  iosBundleId: "org.lake.app",
  androidApplicationId: "org.lake.app",
  displayName: { en: "Lake" },
  urlScheme: "",
  version: "1.0.0",
  appleTeamId: "",
  ascAppId: "123",
  playTrack: "internal" as const,
  iosStoreListed: false,
  androidStoreListed: false,
  androidCertFingerprints: "",
};

describe("the Play signing certificate fingerprints", () => {
  it("are normalised from what people paste", () => {
    expect(fingerprintList(`  ${FP.toLowerCase()}  \n\n${FP2.replaceAll(":", "")}\n`)).toEqual([
      FP,
      FP2,
    ]);
    expect(
      identityPatch(stored, { ...stored, androidCertFingerprints: ` ${FP.toLowerCase()} ` }),
    ).toEqual({ androidCertFingerprints: [FP] });
    // What keytool and other tools print, and what a list in a mail carries.
    const pairs = FP.split(":");
    for (const pasted of [
      `SHA256: ${FP}`,
      `sha-256:${FP.toLowerCase()}`,
      `\tSHA256 : ${FP},`,
      `${FP};`,
      pairs.join(" "),
      pairs.join("-"),
      pairs.join("  ").toLowerCase(),
      `SHA-256: ${pairs.join("-")},`,
    ])
      expect(fingerprintList(pasted), pasted).toEqual([FP]);
    // The same list, written differently, changes nothing.
    expect(
      identityPatch(
        { ...stored, androidCertFingerprints: FP },
        { ...stored, androidCertFingerprints: `${FP.toLowerCase()}\n` },
      ),
    ).toEqual({});
  });

  it("are checked as the server checks them", () => {
    const check = (text: string) =>
      identityErrors({ ...stored, androidCertFingerprints: text }).androidCertFingerprints;
    expect(check("")).toBeUndefined();
    expect(check(FP)).toBeUndefined();
    expect(check("14:6D:E9")).toBe("fingerprint");
    expect(check(FP.replace("14", "1G"))).toBe("fingerprint");
    // Not 32 bytes, however it is written.
    expect(check(`SHA256: ${FP.slice(3)}`)).toBe("fingerprint");
    expect(check(`${FP}:AB`)).toBe("fingerprint");
    expect(check(FP.split(":").join(" ").slice(0, -3))).toBe("fingerprint");
    expect(check(`SHA1: ${FP.slice(0, 59)}`)).toBe("fingerprint");
    expect(check(`${FP},,`)).toBe("fingerprint");
    expect(check(`${FP}\n${FP.toLowerCase()}`)).toBe("fingerprintTwice");
    const five = ["10", "11", "12", "13", "14"].map((b) => FP.replace(/^14/, b)).join("\n");
    expect(check(five)).toBe("fingerprints");
  });
});

const IDENTITY = "/v1/app-identity";

async function renderForm(i: AppIdentity, role = "owner") {
  api.on("GET", IDENTITY, i);
  renderInApp(<AppIdentityScreen />, { router: true, role });
  return screen.findByRole("switch", { name: "Listed on the App Store" });
}

describe("the identity's store switches", () => {
  it("are disabled with the reason until the store's id is filled in", async () => {
    const ios = await renderForm(identity({ ascAppId: null, androidApplicationId: null }));
    expect(ios).toHaveProperty("disabled", true);
    expect(screen.getByText("Fill in the App Store Connect app id first.")).toBeTruthy();
    const android = screen.getByRole("switch", { name: "Listed on Google Play" });
    expect(android).toHaveProperty("disabled", true);
    expect(screen.getByText("Fill in the Android application id first.")).toBeTruthy();

    await userEvent.type(screen.getByRole("textbox", { name: "App Store Connect app id" }), "42");
    expect(ios).toHaveProperty("disabled", false);
    await userEvent.click(ios);
    expect(ios.getAttribute("aria-checked")).toBe("true");
  });

  it("switch off when the id is cleared, and save both", async () => {
    let sent: unknown;
    api.handle("PATCH", IDENTITY, ({ body }) => {
      sent = body;
      return identity({ ascAppId: null, iosStoreListed: false, updatedAt: "2027-01-02T00:00:00Z" });
    });
    const ios = await renderForm(identity({ ascAppId: "42", iosStoreListed: true }));
    expect(ios.getAttribute("aria-checked")).toBe("true");
    await userEvent.clear(screen.getByRole("textbox", { name: "App Store Connect app id" }));
    expect(ios.getAttribute("aria-checked")).toBe("false");
    expect(ios).toHaveProperty("disabled", true);
    await userEvent.click(screen.getByTestId("identity-save"));
    await waitFor(() => expect(sent).toEqual({ ascAppId: null, iosStoreListed: false }));
  });

  it("show the server's refusal on the switch it names", async () => {
    api.on("PATCH", IDENTITY, {
      status: 400,
      code: "invalid_body",
      details: { field: "androidStoreListed" },
    });
    await renderForm(identity());
    const android = screen.getByRole("switch", { name: "Listed on Google Play" });
    await userEvent.click(android);
    await userEvent.click(screen.getByTestId("identity-save"));
    const error = await screen.findByText(
      "A store can be marked as listed once the app's id there is filled in.",
    );
    expect(android.getAttribute("aria-describedby")).toContain(error.id);
  });
});

describe("the fingerprints field", () => {
  it("refuses a wrong line before saving, and sends the normalised list", async () => {
    let sent: unknown;
    api.handle("PATCH", IDENTITY, ({ body }) => {
      sent = body;
      return identity({ androidCertFingerprints: [FP], updatedAt: "2027-01-02T00:00:00Z" });
    });
    await renderForm(identity());
    const field = screen.getByRole("textbox", { name: "Play signing certificate fingerprints" });
    expect(screen.getByText(/Play Console > Test and release > App integrity/)).toBeTruthy();
    await userEvent.type(field, "14:6D");
    await userEvent.click(screen.getByTestId("identity-save"));
    expect(await screen.findByText(/Each line is a SHA-256 fingerprint/)).toBeTruthy();
    expect(api.calls.some((c) => c.method === "PATCH")).toBe(false);

    await userEvent.clear(field);
    await userEvent.type(field, `  ${FP.toLowerCase()} `);
    await userEvent.click(screen.getByTestId("identity-save"));
    await waitFor(() => expect(sent).toEqual({ androidCertFingerprints: [FP] }));
  });
});

async function openShare(i: AppIdentity) {
  api.on("GET", IDENTITY, i);
  const user = userEvent.setup();
  renderInApp(<ShareApp />, { router: true });
  await user.click(await screen.findByRole("button", { name: "Share the app" }));
  const dialog = await screen.findByRole("dialog", { name: "Share the app" });
  return { user, d: within(dialog) };
}

describe("share the app", () => {
  it("shows the link, copies it, and draws its QR code", async () => {
    const { d, user } = await openShare(identity());
    expect(await d.findByTestId("app-share-link")).toHaveProperty(
      "value",
      "https://lake.sites.example/app",
    );
    expect(d.getByText(/On a phone with the app, the link opens the app/)).toBeTruthy();
    const qr = await d.findByRole("img", { name: "QR code of the app's link" });
    expect(qr.querySelector("path")?.getAttribute("d")).toMatch(/^M/);
    await user.click(d.getByRole("button", { name: "Copy" }));
    expect(await navigator.clipboard.readText()).toBe("https://lake.sites.example/app");
    expect(d.getAllByText("Copied").length).toBeGreaterThan(0);
  });

  it("says no store is offered until one is marked as listed, and leads to the identity", async () => {
    const { d } = await openShare(identity());
    const stores = await d.findByTestId("app-share-stores");
    expect(
      within(stores).getByText(/offers no store until the app is marked as listed/),
    ).toBeTruthy();
    expect(within(stores).getByRole("link", { name: "Open the app's identity" })).toBeTruthy();
  });

  it("names the listed stores", async () => {
    const { d } = await openShare(
      identity({ ascAppId: "42", iosStoreListed: true, androidStoreListed: true }),
    );
    const stores = await d.findByTestId("app-share-stores");
    expect(stores.textContent).toContain("The page offers the App Store and Google Play.");
    expect(within(stores).queryByRole("link")).toBeNull();
  });

  it("names the App Store alone", async () => {
    const { d } = await openShare(identity({ ascAppId: "42", iosStoreListed: true }));
    const stores = await d.findByTestId("app-share-stores");
    expect(stores.textContent).toContain("The page offers the App Store.");
  });

  it("names Google Play alone", async () => {
    const { d } = await openShare(identity({ androidStoreListed: true }));
    const stores = await d.findByTestId("app-share-stores");
    expect(stores.textContent).toContain("The page offers Google Play.");
  });

  it("says per platform whether the latest build claims each host", async () => {
    const { d } = await openShare(
      identity({
        appLink: {
          url: "https://lakefest.example/app",
          hosts: ["lakefest.example", "lake.sites.example"],
          path: "/app",
          claimed: { ios: ["lake.sites.example"], android: null },
        },
      }),
    );
    const rows = await d.findAllByTestId("app-share-host");
    const cell = (host: string, platform: string) =>
      rows.find((r) => r.dataset.host === host)!.querySelector(`[data-platform="${platform}"]`)!
        .textContent;
    expect(cell("lakefest.example", "ios")).toBe("Page until the next build");
    expect(cell("lake.sites.example", "ios")).toBe("Opens the app");
    expect(cell("lakefest.example", "android")).toBe("No build uploaded");
    expect(d.getByText(/the page shows first until a newer build is installed/)).toBeTruthy();
  });

  it("explains that an event without an app has no link, and leads to the identity", async () => {
    const { d } = await openShare(
      identity({
        iosBundleId: null,
        androidApplicationId: null,
        appLink: { url: null, hosts: [], path: "/app", claimed: { ios: null, android: null } },
      }),
    );
    expect(await d.findByText(/The event has no app yet/)).toBeTruthy();
    expect(d.getByRole("link", { name: "Open the app's identity" })).toBeTruthy();
    expect(d.queryByTestId("app-share-link")).toBeNull();
    expect(d.queryByRole("img")).toBeNull();
  });
});

describe("where a build's app reaches the API", () => {
  const address = (over: Partial<AppIdentity["api"]> = {}): AppIdentity["api"] => ({
    url: "https://odeon.example",
    onDomain: false,
    built: { ios: null, android: null },
    ...over,
  });

  it("asks for a domain before the first store build while the event has none", async () => {
    renderInApp(<ApiAddressNotice api={address()} />, { router: true });
    expect(await screen.findByText("Add a domain before the first store build")).toBeTruthy();
    expect(screen.getByText(/calls this install at https:\/\/odeon\.example/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add a domain" }).getAttribute("href")).toMatch(
      /\/settings\/domains$/,
    );
  });

  it("says why a build on the domain did not start, and how to fix it", async () => {
    renderInApp(
      <ApiDomainRefusal
        details={{ url: "https://lakefest.example/_/api", reason: "status", status: 404 }}
      />,
      { router: true },
    );
    expect((await screen.findByTestId("build-api-refused")).textContent).toBe(
      "The app would call https://lakefest.example/_/api, which answered 404 instead of the event.",
    );
    expect(screen.getByText(/passes \/_\/api on to this install/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the domains" }).getAttribute("href")).toMatch(
      /\/settings\/domains$/,
    );
  });

  it("says nothing on the event's domain, and notes builds made before it", async () => {
    const onDomain = address({ url: "https://lakefest.example/_/api", onDomain: true });
    const { unmount } = renderInApp(<ApiAddressNotice api={onDomain} />, { router: true });
    await waitFor(() => expect(screen.queryByText(/Add a domain/)).toBeNull());
    unmount();
    renderInApp(
      <ApiAddressNotice
        api={{ ...onDomain, built: { ios: "https://odeon.example", android: null } }}
      />,
      { router: true },
    );
    expect(
      await screen.findByText(
        "Apps already in stores were built on https://odeon.example. They move to https://lakefest.example/_/api by themselves once it answers there.",
      ),
    ).toBeTruthy();
  });
});
