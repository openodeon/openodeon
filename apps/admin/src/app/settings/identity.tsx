/**
 * What the screens of the app's identity share: their words, and the reading of the Play signing
 * certificates as people paste them. The identity is set step by step on each platform's way to
 * its store (`builds/lanes.tsx`); the rollout ring is the operator's, on the rollouts page.
 */
import { msg } from "@openodeon/i18n";

export const AI = {
  iosBundleId: msg("admin.app.identity.ios_bundle_id", "iOS bundle id"),
  androidApplicationId: msg("admin.app.identity.android_application_id", "Android application id"),
  appIdHelp: msg("admin.app.identity.app_id_help", "Like org.myfestival.app."),
  displayName: msg("admin.app.identity.display_name", "Name under the icon"),
  displayNameHelp: msg(
    "admin.app.identity.display_name_help",
    "At most 30 characters; phones cut it shorter, about 12 fit under an icon.",
  ),
  urlScheme: msg("admin.app.identity.url_scheme", "URL scheme"),
  urlSchemeHelp: msg(
    "admin.app.identity.url_scheme_help",
    "Links starting with this open the app: myfest gives myfest://.",
  ),
  openDesign: msg("admin.app.identity.open_design", "Open Design"),
  iconSet: msg("admin.app.identity.icon_set", "Icon chosen"),
  iconMissing: msg("admin.app.identity.icon_missing", "No icon yet"),
  appleTeamId: msg("admin.app.identity.apple_team_id", "Apple team id"),
  ascAppId: msg("admin.app.identity.asc_app_id", "App Store Connect app id"),
  iosStoreListed: msg("admin.app.identity.ios_store_listed", "Listed on the App Store"),
  iosStoreListedHelp: msg(
    "admin.app.identity.ios_store_listed_help",
    "Turn this on once anyone can find the app in the App Store: the app's link then offers it to people who do not have the app.",
  ),
  iosStoreListedNeeds: msg(
    "admin.app.identity.ios_store_listed_needs",
    "Fill in the App Store Connect app id first.",
  ),
  androidStoreListed: msg("admin.app.identity.android_store_listed", "Listed on Google Play"),
  androidStoreListedHelp: msg(
    "admin.app.identity.android_store_listed_help",
    "Turn this on once anyone can find the app on Google Play: the app's link then offers it to people who do not have the app.",
  ),
  androidStoreListedNeeds: msg(
    "admin.app.identity.android_store_listed_needs",
    "Fill in the Android application id first.",
  ),
  certFingerprints: msg(
    "admin.app.identity.cert_fingerprints",
    "Play signing certificate fingerprints",
  ),
  certFingerprintsHelp: msg(
    "admin.app.identity.cert_fingerprints_help",
    "With them, a tap on the app's link opens the Android app directly, without the page in between. Copy the SHA-256 certificate fingerprint from Play Console > Test and release > App integrity > App signing. One per line, at most four.",
  ),
  ringName: {
    internal: msg("admin.app.identity.ring.internal", "Internal"),
    canary: msg("admin.app.identity.ring.canary", "Canary"),
    general: msg("admin.app.identity.ring.general", "General"),
  },
  ringSaved: msg("admin.app.identity.ring_saved", "The app is now in the {ring} ring."),
  save: msg("admin.app.identity.save", "Save"),
  saved: msg("admin.app.identity.saved", "Saved."),
  readOnly: msg(
    "admin.app.identity.read_only",
    "Only the organization's owners and admins can change the app's identity.",
  ),
  invalid: {
    appId: msg(
      "admin.app.identity.invalid.app_id",
      "A reverse domain name, like org.myfestival.app.",
    ),
    scheme: msg(
      "admin.app.identity.invalid.scheme",
      "Lowercase letters, digits, plus, dot and dash, starting with a letter.",
    ),
    team: msg("admin.app.identity.invalid.team", "Ten capital letters and digits."),
    asc: msg("admin.app.identity.invalid.asc", "Digits only."),
    fingerprint: msg(
      "admin.app.identity.invalid.fingerprint",
      "Each line is a SHA-256 fingerprint: 32 pairs of hex digits separated by colons, like 14:6D:E9:…",
    ),
    fingerprints: msg("admin.app.identity.invalid.fingerprints", "At most four fingerprints."),
    fingerprintTwice: msg(
      "admin.app.identity.invalid.fingerprint_twice",
      "The same fingerprint is on two lines.",
    ),
  },
};

/** Signing certificates the server takes at most. */
const FINGERPRINTS_MAX = 4;
/** A SHA-256 fingerprint as the server takes it: 32 uppercase hex pairs joined by `:`. */
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/** 32 bytes as hex pairs, each pair after the first preceded by `:`, `-`, white space or nothing. */
const PASTED_FINGERPRINT = /^[0-9A-F]{2}((?::|-|\s+)?[0-9A-F]{2}){31}$/;

/**
 * The fingerprints of the field, one per non-empty line, in the server's form. What people copy is
 * accepted: Play Console's form, keytool's with its `SHA256:` or `SHA-256:` label, pairs separated
 * by spaces or dashes or by nothing, lower case, a trailing comma or semicolon. A line that is not
 * 32 bytes stays as written, for the check to refuse.
 */
export function fingerprintList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) =>
      l
        .trim()
        .toUpperCase()
        .replace(/^SHA-?256\s*:\s*/, "")
        .replace(/[,;]$/, "")
        .trim(),
    )
    .filter(Boolean)
    .map((l) =>
      PASTED_FINGERPRINT.test(l)
        ? l
            .replace(/[\s:-]/g, "")
            .match(/../g)!
            .join(":")
        : l,
    );
}

/** What is wrong with the fingerprints as typed, if anything: the check the server makes. */
export function fingerprintError(
  text: string,
): "fingerprint" | "fingerprints" | "fingerprintTwice" | undefined {
  const prints = fingerprintList(text);
  if (prints.some((p) => !FINGERPRINT.test(p))) return "fingerprint";
  if (prints.length > FINGERPRINTS_MAX) return "fingerprints";
  if (new Set(prints).size !== prints.length) return "fingerprintTwice";
  return undefined;
}
