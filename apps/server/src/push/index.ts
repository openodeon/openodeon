/**
 * Push transports: `direct` calls APNs and FCM with the event's credentials, `fake`
 * sends nothing, needs no credentials and logs each message (the demo and tests). The send job and
 * test sends only see `PushTransport`.
 */
import type {
  DeliveryResult,
  PushCredential,
  PushMessage,
  PushTarget,
  PushTransport,
} from "@openodeon/core";
import type { Logger } from "../log.ts";
import { ApnsTransport, type ApnsOptions } from "./apns.ts";
import { FcmTransport, type FcmOptions } from "./fcm.ts";

export const PUSH_TRANSPORTS = ["direct", "fake"] as const;
export type PushTransportKind = (typeof PUSH_TRANSPORTS)[number];

/** APNs for iOS installs, FCM for Android ones. */
export function directTransport(o: { apns?: ApnsOptions; fcm?: FcmOptions } = {}): PushTransport {
  const apns = new ApnsTransport(o.apns);
  const fcm = new FcmTransport(o.fcm);
  return {
    needsCredentials: true,
    async send(credential, target, message) {
      if (target.platform === "ios") {
        if (credential?.platform !== "ios") return missing();
        return apns.send(credential, target, message);
      }
      if (credential?.platform !== "android") return missing();
      return fcm.send(credential, target, message);
    },
    close: () => apns.close(),
  };
}

const missing = (): DeliveryResult => ({ status: "failed", error: "push_credentials_missing" });

export interface FakeSend {
  credential: PushCredential | null;
  target: PushTarget;
  message: PushMessage;
}

/**
 * Sends nothing. Every message is kept in `sent` (tests) and logged as `push.fake_send` with ids,
 * platform, locale and title, never the token. `respond` decides the result (default `sent`).
 */
export function fakeTransport(
  log?: Logger,
  respond: (s: FakeSend) => DeliveryResult = () => ({ status: "sent" }),
): PushTransport & { sent: FakeSend[] } {
  const sent: FakeSend[] = [];
  return {
    needsCredentials: false,
    sent,
    async send(credential, target, message) {
      const s = { credential, target, message };
      sent.push(s);
      const result = respond(s);
      log?.info("push.fake_send", {
        notificationId: message.payload.notificationId,
        platform: target.platform,
        title: message.title,
        status: result.status,
        ...(message.payload.test ? { test: true } : {}),
      });
      return result;
    },
  };
}

export function createPushTransport(kind: PushTransportKind, log: Logger): PushTransport {
  return kind === "fake" ? fakeTransport(log) : directTransport();
}
