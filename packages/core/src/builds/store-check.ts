/**
 * Before a build is queued, the store is asked what only it knows: whether it takes the event's
 * credential, and whether it has the app the build is for. A build that would fail on a build
 * machine for one of these is refused at its start instead, with what the organizer has to fix.
 *
 * The check refuses with `409 store_refused`, carrying `store` (`apple` or `play`) and `reason`:
 * `key` (the store does not take the credential: revoked, removed, or not the one it issued),
 * `access` (it takes the credential, which may not do this: a role or an invitation is missing),
 * `bundle_id` (Apple has no identifier with the app's bundle id), or `app` (the store has no app
 * with this id). A store that does not answer, or answers anything else, refuses nothing: the
 * check finds the organizer's mistakes, and is not one more thing that can be down.
 */
import type { StoreCredentialKind } from "@openodeon/schema";
import { ServiceError } from "../errors.ts";

export type StoreCheckInput =
  | {
      platform: "ios";
      /** The bundle id. */
      appId: string;
      /** Whether the build goes to the store. A build kept as a file is only signed. */
      uploads: boolean;
      key: { issuerId: string; keyId: string; p8: string };
    }
  | {
      platform: "android";
      /** The application id. Asked only for a build that goes to the store. */
      appId: string;
      /** The service account's JSON key file, as stored. */
      serviceAccount: string;
    };

export type StoreCheck = (input: StoreCheckInput) => Promise<void>;

export type StoreRefusal = "key" | "access" | "bundle_id" | "app";

export const storeRefused = (store: "apple" | "play", reason: StoreRefusal) =>
  new ServiceError("store_refused", 409, { store, reason });

/** What the store is asked with, from the credentials opened for a build. */
export function storeCheckInput(
  platform: "ios" | "android",
  appId: string,
  uploads: boolean,
  credentials: readonly { kind: StoreCredentialKind; values: Record<string, string> }[],
): StoreCheckInput | null {
  const of = (kind: StoreCredentialKind) => credentials.find((c) => c.kind === kind)?.values;
  if (platform === "ios") {
    const key = of("asc_api_key");
    if (!key) return null;
    return {
      platform,
      appId,
      uploads,
      key: { issuerId: key.issuerId!, keyId: key.keyId!, p8: key.p8! },
    };
  }
  const account = of("play_service_account");
  // A file to download is signed with the upload key and reaches no store.
  if (!account || !uploads) return null;
  return { platform, appId, serviceAccount: account.serviceAccount! };
}
