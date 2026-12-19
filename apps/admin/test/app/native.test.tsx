/**
 * The native apps' screens: what a notification falls back to and lacks, how much of
 * it phones show, its patch and its copy; the build number a start takes and a build's timeline;
 * the shape checks of pasted secrets; the identity's patch; and, rendered, a credential card that
 * never shows a secret, the send confirmation naming what is missing, and the send controls only
 * for a role that may send.
 */
import type { Build, PushNotificationResource } from "@openodeon/sdk";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  draftValues as buildDraftValues,
  draftErrors,
  draftUpdate,
  emptyDraft as emptyBuild,
  nextBuildNumber,
  timeline,
} from "../../src/app/builds/model.ts";
import { NotificationScreen } from "../../src/app/notifications/editor.tsx";
import {
  cleanAudience,
  copyAsDraft,
  credentialGaps,
  draftPatch,
  draftValues,
  localeChain,
  missingTranslations,
  overflow,
  textFor,
} from "../../src/app/notifications/model.ts";
import { SendDialog } from "../../src/app/notifications/send.tsx";
import { CredentialCard } from "../../src/app/settings/credential-card.tsx";
import { identityErrors, identityPatch } from "../../src/app/settings/identity.tsx";
import {
  checkKeystore,
  checkP8,
  keyIdFromFileName,
  readServiceAccount,
} from "../../src/app/settings/secrets.ts";
import { event, mockFetch, renderInApp } from "../render.tsx";

const notification = (over: Partial<PushNotificationResource> = {}): PushNotificationResource => ({
  id: "11111111-1111-4111-8111-111111111111",
  eventId: event.id,
  title: { en: "Doors open" },
  body: { en: "Gates A and B are open." },
  audience: {},
  state: "draft",
  schemaVersion: 1,
  createdAt: "2027-07-01T10:00:00Z",
  updatedAt: "2027-07-01T10:00:00Z",
  ...over,
});

describe("a notification's text", () => {
  it("walks a locale's chain to the default, then the others", () => {
    expect(localeChain("fr-CA", "en", ["en", "fr", "de"])).toEqual(["fr-CA", "fr", "en", "de"]);
    expect(textFor({ en: "Hi", fr: "Salut" }, "fr-CA", "en", ["en", "fr"])).toEqual({
      text: "Salut",
      locale: "fr",
    });
    expect(textFor({ en: "Hi" }, "de", "en", ["en", "de"])).toEqual({ text: "Hi", locale: "en" });
    expect(textFor({}, "de", "en", ["en", "de"])).toBeNull();
  });

  it("names the locales without a translation of what the default locale has", () => {
    const n = { title: { en: "Doors open", fr: "Portes" }, body: { en: "Gates" } };
    expect(missingTranslations(n, ["en", "fr", "de"], "en")).toEqual([
      { locale: "fr", title: false, body: true },
      { locale: "de", title: true, body: true },
    ]);
  });

  it("says which platforms cut a text", () => {
    expect(overflow("short", "title")).toEqual([]);
    expect(overflow("x".repeat(45), "title")).toEqual(["android"]);
    expect(overflow("x".repeat(200), "body")).toEqual(["ios", "android"]);
  });
});

describe("a notification's audience and credentials", () => {
  it("drops empty filters and both platforms", () => {
    expect(cleanAudience({ locales: [], platforms: ["ios", "android"], topics: [] })).toEqual({});
    expect(cleanAudience({ platforms: ["ios"] })).toEqual({ platforms: ["ios"] });
  });

  it("names the platforms the audience reaches without a usable credential", () => {
    const size = { total: 5, platforms: { ios: 3, android: 2 }, locales: {} };
    const creds = {
      eventId: event.id,
      ios: null,
      android: {
        updatedAt: "",
        readable: false,
        projectId: "p",
        clientEmail: "a@p.iam.gserviceaccount.com",
        appId: null,
      },
    };
    expect(credentialGaps({}, creds, size)).toEqual([
      { platform: "ios", phones: 3, unreadable: false },
      { platform: "android", phones: 2, unreadable: true },
    ]);
    expect(credentialGaps({ platforms: ["android"] }, creds, size)).toHaveLength(1);
    expect(credentialGaps({}, null, size)).toBeNull();
  });
});

describe("a notification draft", () => {
  it("patches only what changed, and clears with null", () => {
    const stored = draftValues(notification({ sendAt: "2027-07-10T16:00:00Z" }));
    const next = {
      ...stored,
      body: {},
      timing: "now" as const,
      audience: { platforms: ["ios" as const] },
    };
    expect(draftPatch(stored, next)).toEqual({
      body: null,
      sendAt: null,
      audience: { platforms: ["ios"] },
    });
    expect(draftPatch(stored, stored)).toEqual({});
  });

  it("copies the text, link and audience of a sent one, not its state or time", () => {
    const copy = copyAsDraft(
      notification({
        state: "sent",
        sendAt: "2027-07-10T16:00:00Z",
        audience: { topics: ["news"] },
      }),
    );
    expect(copy).toEqual({
      title: { en: "Doors open" },
      body: { en: "Gates A and B are open." },
      audience: { topics: ["news"] },
    });
  });
});

const build = (over: Partial<Build>): Build => ({
  id: "b",
  eventId: event.id,
  platform: "ios",
  state: "draft",
  shellVersion: "0.4.0",
  version: null,
  buildNumber: null,
  releaseNotes: {},
  target: "internal",
  dryRun: false,
  promotes: null,
  caps: null,
  rolloutId: null,
  manifestSha256: null,
  agent: null,
  attempts: 0,
  error: null,
  reviewStatus: null,
  reviewUpdatedAt: null,
  artifacts: [],
  createdBy: null,
  requestedBy: null,
  createdAt: "2027-07-01T10:00:00Z",
  updatedAt: "2027-07-01T10:00:00Z",
  requestedAt: null,
  claimedAt: null,
  finishedAt: null,
  ...over,
});

describe("builds", () => {
  it("take one more than the highest real build that was or may be uploaded", () => {
    const builds = [
      build({ state: "uploaded", buildNumber: 7 }),
      build({ state: "failed", buildNumber: 9 }),
      build({ state: "built", buildNumber: 12, dryRun: true }),
      build({ state: "requested", buildNumber: 8, platform: "android" }),
    ];
    expect(nextBuildNumber(builds, "ios")).toBe(8);
    expect(nextBuildNumber(builds, "android")).toBe(9);
    expect(nextBuildNumber([], "ios")).toBe(1);
  });

  it("show a build cancelled before an agent took it as never claimed", () => {
    const steps = timeline(
      build({
        state: "cancelled",
        requestedAt: "2027-07-01T10:01:00Z",
        finishedAt: "2027-07-01T10:02:00Z",
      }),
    );
    expect(steps.map((s) => [s.step, s.reached])).toEqual([
      ["draft", true],
      ["requested", true],
      ["claimed", false],
      ["building", false],
      ["end", true],
    ]);
  });

  it("check and patch a draft", () => {
    const stored = buildDraftValues(build({ releaseNotes: { en: "New" } }));
    expect(draftErrors({ ...emptyBuild(), shellVersion: "0.4" })).toEqual({
      shellVersion: "shell",
    });
    expect(draftErrors({ ...stored, buildNumber: "0" })).toEqual({ buildNumber: "number" });
    expect(draftUpdate(stored, { ...stored, buildNumber: "14", dryRun: true })).toEqual({
      dryRun: true,
      buildNumber: 14,
    });
  });
});

describe("pasted secrets", () => {
  it("tell a private key from a certificate and anything else", () => {
    expect(checkP8("")).toBe("empty");
    expect(checkP8("hello")).toBe("not_pem");
    expect(checkP8("-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----")).toBe(
      "not_private_key",
    );
    expect(
      checkP8("-----BEGIN PRIVATE KEY-----\nMIGHAgEA\n-----END PRIVATE KEY-----\n"),
    ).toBeNull();
    expect(keyIdFromFileName("AuthKey_ABC123DEFG.p8")).toBe("ABC123DEFG");
  });

  it("read a service account and refuse google-services.json", () => {
    expect(readServiceAccount('{"project_info":{}}')).toBe("not_service_account");
    expect(readServiceAccount("{")).toBe("not_json");
    expect(
      readServiceAccount(
        JSON.stringify({
          type: "service_account",
          project_id: "fest",
          client_email: "push@fest.iam.gserviceaccount.com",
          private_key: "-----BEGIN PRIVATE KEY-----\n…",
        }),
      ),
    ).toEqual({ projectId: "fest", clientEmail: "push@fest.iam.gserviceaccount.com" });
  });

  it("know a keystore by its first bytes", () => {
    expect(checkKeystore(new Uint8Array([0xfe, 0xed, 0xfe, 0xed, 0]))).toBeNull();
    expect(checkKeystore(new Uint8Array([0x30, 0x82, 0x0a, 0x0b]))).toBeNull();
    expect(checkKeystore(new Uint8Array([0x7b, 0x22, 0x61, 0x22]))).toBe("not_keystore");
  });
});

describe("the app identity", () => {
  const stored = {
    iosBundleId: "org.fest.app",
    androidApplicationId: "",
    displayName: { en: "Fest" },
    urlScheme: "",
    version: "1.0.0",
    appleTeamId: "",
    ascAppId: "",
    playTrack: "internal" as const,
    iosStoreListed: false,
    androidStoreListed: false,
    androidCertFingerprints: "",
  };

  it("patches what changed, an emptied field as null", () => {
    expect(
      identityPatch(stored, {
        ...stored,
        iosBundleId: "",
        displayName: { en: "Fest", fr: " Fête " },
      }),
    ).toEqual({ iosBundleId: null, displayName: { en: "Fest", fr: "Fête" } });
  });

  it("checks the patterns the server applies", () => {
    expect(identityErrors({ ...stored, iosBundleId: "fest", version: "1.0" })).toEqual({
      iosBundleId: "appId",
      version: "version",
    });
  });
});

describe("a credential card", () => {
  it("shows the public parts, says the secret is never shown, and explains an unreadable one", async () => {
    renderInApp(
      <CredentialCard
        name="Apple Push Notification key"
        description="A .p8 key."
        canManage
        state={{
          updatedAt: "2027-07-01T10:00:00Z",
          readable: false,
          parts: [{ label: "Key id", value: "ABC123DEFG" }],
        }}
        renderForm={() => null}
        onRemove={async () => {}}
      />,
    );
    expect(screen.getByText("ABC123DEFG")).toBeTruthy();
    expect(screen.getByText("Must be entered again")).toBeTruthy();
    expect(screen.getByText("This install can no longer open this credential")).toBeTruthy();
    expect(screen.getByText(/never shown again/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
  });
});

describe("sending", () => {
  it("restates the text, the audience and the time, and names what is missing", async () => {
    renderInApp(
      <SendDialog
        open
        onOpenChange={() => {}}
        values={{ ...draftValues(notification()), timing: "now" }}
        size={{ total: 5, platforms: { ios: 3, android: 2 }, locales: { en: 5 } }}
        credentials={{ eventId: event.id, ios: null, android: null }}
        itemName={undefined}
        onConfirm={async () => {}}
      />,
      { router: true },
    );
    const dialog = await screen.findByRole("alertdialog", { name: "Send this notification now?" });
    expect(within(dialog).getByText("Doors open")).toBeTruthy();
    expect(within(dialog).getByText("5 phones now: 3 on iOS, 2 on Android.")).toBeTruthy();
    const warnings = within(dialog).getByTestId("send-warnings").textContent ?? "";
    expect(warnings).toContain("No French title or message");
    expect(warnings).toContain("iOS has no push credential: 3 phones on iOS get nothing.");
    expect(within(dialog).getByRole("button", { name: "Send to 5 phones" })).toBeTruthy();
  });

  it("shows send controls to a role that may send, and none to one that only reads", async () => {
    const routes = {
      "/v1/push-notifications": notification(),
      "/v1/push/audience": { total: 2, platforms: { ios: 1, android: 1 }, locales: {} },
      "/v1/app-identity": { displayName: {}, missing: { ios: [], android: [] } },
    };
    mockFetch(routes);
    const owner = renderInApp(<NotificationScreen id={notification().id} />, { router: true });
    expect(await screen.findByTestId("notification-send")).toBeTruthy();
    owner.unmount();
    mockFetch(routes);
    renderInApp(<NotificationScreen id={notification().id} />, { router: true, role: "viewer" });
    expect(
      await screen.findByText("Your role can read notifications but not write them."),
    ).toBeTruthy();
    expect(screen.queryByTestId("notification-send")).toBeNull();
  });
});
