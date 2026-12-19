/**
 * The app identity and store credential routes, in one place: the screens call these and
 * never the SDK group directly, so a move of the routes changes this file only.
 */
import type { AppIdentity, AppIdentityInput, StoreCredentialInput } from "@openodeon/sdk";
import { api } from "../../api/client.ts";

export type StoreCredentialKind =
  | "asc_api_key"
  | "android_upload_key"
  | "play_service_account"
  | "apple_dist_cert";

export const identityApi = {
  get: (eventId: string): Promise<AppIdentity> => api.appIdentity.get({ event: eventId }),
  update: (eventId: string, body: AppIdentityInput): Promise<AppIdentity> =>
    api.appIdentity.update(body, { event: eventId }),
  credentials: (eventId: string) => api.appIdentity.credentials({ event: eventId }),
  putCredential: (eventId: string, kind: StoreCredentialKind, body: StoreCredentialInput) =>
    api.appIdentity.putCredential(kind, body, { event: eventId }),
  deleteCredential: (eventId: string, kind: StoreCredentialKind) =>
    api.appIdentity.deleteCredential(kind, { event: eventId }),
  /** Registers the iOS bundle id at Apple with the stored App Store Connect API key. */
  registerAppleBundleId: (eventId: string) =>
    api.appIdentity.registerAppleBundleId({ event: eventId }),
  /** The operator's: moves the event's app to another rollout ring (an instance admin only). */
  setRing: (eventId: string, ring: AppIdentity["ring"]) =>
    api.instance.setAppRing({ ring }, { event: eventId }),
};
