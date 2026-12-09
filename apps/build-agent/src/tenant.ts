/**
 * The tenant directory both native projects build from: apps/ios/scripts/apply-tenant.sh
 * and apps/android/app/tenant.gradle read it, and this module is the only one that writes it.
 *
 *   tenant.json   { appId, displayName, defaultLocale, version, buildNumber, urlScheme, splashColor,
 *                   linkHosts, linkPath, appStoreId, shellVersion }
 *   icon.png      the manifest's `icon` asset
 *   splash.png    the manifest's `splash` asset
 *   bundle/       the manifest's content files at their paths
 *   google-services.json   an Android build's Firebase client, when the manifest has one: with it
 *                 the Android project includes its push module
 *
 * Every file is checked against the manifest's sha256 before anything is written, so a mismatch
 * leaves no partial directory.
 */
import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { AndroidFirebase, BuildManifest } from "@openodeon/schema";

export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

export interface TenantJson {
  appId: string;
  displayName: Record<string, string>;
  defaultLocale: string;
  version: string;
  buildNumber: number;
  urlScheme: string | null;
  splashColor: string | null;
  /** The hostnames the app claims for its https links, the canonical one first. */
  linkHosts: string[];
  /** The path those links are under on every one of them. */
  linkPath: string;
  /** The app's id in App Store Connect, where the iOS update prompts send people. Null before it has one. */
  appStoreId: string | null;
  /** The openodeon release the shell is built from, which the app names in `X-Odeon-Client`. */
  shellVersion: string;
}

export function tenantJson(m: BuildManifest): TenantJson {
  return {
    appId: m.identity.appId,
    displayName: m.identity.displayName,
    defaultLocale: m.identity.defaultLocale,
    version: m.version,
    buildNumber: m.buildNumber,
    urlScheme: m.identity.urlScheme,
    splashColor: m.identity.splashColor,
    linkHosts: m.linkHosts,
    linkPath: m.linkPath,
    appStoreId: m.store.ios?.ascAppId ?? null,
    shellVersion: m.shellVersion,
  };
}

/**
 * The `google-services.json` of the app, in the parts apps/android/app/tenant.gradle reads: the
 * client of `packageName` in its Firebase project.
 */
export function googleServices(packageName: string, f: AndroidFirebase) {
  return {
    project_info: {
      project_number: f.projectNumber,
      project_id: f.projectId,
      ...(f.storageBucket ? { storage_bucket: f.storageBucket } : {}),
    },
    client: [
      {
        client_info: {
          mobilesdk_app_id: f.appId,
          android_client_info: { package_name: packageName },
        },
        api_key: [{ current_key: f.apiKey }],
      },
    ],
  };
}

/** Writes the tenant of `m` into `dir`, fetching each file by its sha256. Returns what it wrote. */
export async function writeTenant(
  dir: string,
  m: BuildManifest,
  fetchFile: (sha256: string) => Promise<Uint8Array>,
): Promise<string[]> {
  const files = new Map<string, Uint8Array>();
  const get = async (sha: string, what: string) => {
    const bytes = await fetchFile(sha);
    const got = sha256(bytes);
    if (got !== sha) throw new Error(`sha256 mismatch for ${what}: expected ${sha}, got ${got}`);
    return bytes;
  };
  for (const f of m.content.files) {
    // Paths come from the manifest's schema (`manifest.json`, `<locale>/<name>.json`, the maps'
    // `map-styles/`, `map-tiles/` and `media/` files); checked again here so nothing lands
    // outside the bundle.
    const target = resolve(dir, "bundle", f.path);
    if (!target.startsWith(resolve(dir, "bundle") + "/")) throw new Error(`bad path ${f.path}`);
    files.set(join("bundle", f.path), await get(f.sha256, f.path));
  }
  for (const a of m.assets) {
    if (a.contentType !== "image/png") {
      throw new Error(`${a.role} must be a PNG, the manifest has ${a.contentType}`);
    }
    files.set(`${a.role}.png`, await get(a.sha256, a.role));
  }
  const firebase = m.store.android?.firebase;
  if (m.platform === "android" && firebase) {
    files.set(
      "google-services.json",
      Buffer.from(JSON.stringify(googleServices(m.identity.appId, firebase), null, 2) + "\n"),
    );
  }
  files.set("tenant.json", Buffer.from(JSON.stringify(tenantJson(m), null, 2) + "\n"));
  files.set("build-manifest.json", Buffer.from(JSON.stringify(m, null, 2) + "\n"));

  await rm(dir, { recursive: true, force: true });
  for (const [name, bytes] of files) {
    const p = join(dir, name);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, bytes);
  }
  return [...files.keys()].sort();
}
