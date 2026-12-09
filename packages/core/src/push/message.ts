/**
 * What a push transport sends, and how one install's message is made: the title and
 * body along the install's locale chain from the Rust core, and the `odeon` payload apps read.
 * The transports themselves (APNs, FCM, a fake) are the server's: they talk to the network.
 */
import type { PushLink, PushPlatform } from "@openodeon/schema";
import type { CoreBinding } from "../binding.ts";

/** Version of the `odeon` payload apps receive. */
export const PUSH_PAYLOAD_VERSION = 1;

/** The app-facing part of a notification, as `odeon` in APNs and as a JSON string in FCM data. */
export interface PushPayload {
  v: typeof PUSH_PAYLOAD_VERSION;
  notificationId: string;
  eventId: string;
  link?: Omit<PushLink, "label">;
  test?: true;
}

export interface PushMessage {
  title: string;
  body?: string;
  payload: PushPayload;
  /** Replaces an earlier notification with the same id on screen: the notification's id. */
  collapseId: string;
}

export interface PushTarget {
  platform: PushPlatform;
  token: string;
  /** iOS: which APNs host the build talks to. */
  apnsEnvironment: "production" | "sandbox" | null;
}

export interface ApnsCredential {
  platform: "ios";
  keyId: string;
  teamId: string;
  bundleId: string;
  /** The `.p8` key, PEM. */
  p8: string;
}

export interface FcmCredential {
  platform: "android";
  projectId: string;
  clientEmail: string;
  /** The service account's private key, PEM. */
  privateKey: string;
}

export type PushCredential = ApnsCredential | FcmCredential;

/**
 * What a transport made of one send:
 *
 * - `sent`: accepted by APNs or FCM;
 * - `invalid`: the token is dead (uninstalled, expired, another app's): the install loses it;
 * - `retry`: worth trying again later (429, 5xx, network), after `retryAfterMs` when known;
 * - `failed`: refused for good (bad credentials, a payload refused).
 *
 * `error` is a short code (`BadDeviceToken`, `UNREGISTERED`, `http_500`, `network`).
 */
export type DeliveryResult =
  | { status: "sent" }
  | { status: "invalid"; error: string }
  | { status: "retry"; error: string; retryAfterMs?: number }
  | { status: "failed"; error: string };

export interface PushTransport {
  /** False for the fake transport, which sends nothing and needs no credentials. */
  readonly needsCredentials: boolean;
  send(
    credential: PushCredential | null,
    target: PushTarget,
    message: PushMessage,
  ): Promise<DeliveryResult>;
  close?(): void | Promise<void>;
}

/** What a notification says, as stored. */
export interface PushText {
  title?: Record<string, string>;
  body?: Record<string, string>;
  link?: PushLink;
}

export interface PushLocales {
  defaultLocale: string;
  enabledLocales: readonly string[];
}

/**
 * An install's locale chain: the locale, its prefixes and the event's default locale (the Rust
 * core's chain), then the event's other locales.
 */
export function pushLocaleChain(
  core: Pick<CoreBinding, "localeChain">,
  locale: string,
  locales: PushLocales,
): string[] {
  const chain = core.localeChain(locale, locales.defaultLocale);
  for (const l of locales.enabledLocales) if (!chain.includes(l)) chain.push(l);
  return chain;
}

const first = (map: Record<string, string> | undefined, chain: readonly string[]) => {
  for (const l of chain) {
    const v = map?.[l];
    if (v) return { locale: l, text: v };
  }
  return null;
};

/**
 * The message one install gets, in the first locale of its chain that has a title, or null when
 * none has one. `locale` is the title's locale.
 */
export function pushMessage(
  core: Pick<CoreBinding, "localeChain">,
  n: { id: string; eventId: string } & PushText,
  locale: string,
  locales: PushLocales,
  test = false,
): { message: PushMessage; locale: string } | null {
  const chain = pushLocaleChain(core, locale, locales);
  const title = first(n.title, chain);
  if (!title) return null;
  const body = first(n.body, chain);
  let link: PushPayload["link"];
  if (n.link?.kind === "screen") link = n.link;
  else if (n.link) {
    const { label: _label, ...rest } = n.link;
    link = rest;
  }
  return {
    locale: title.locale,
    message: {
      title: title.text,
      ...(body ? { body: body.text } : {}),
      payload: {
        v: PUSH_PAYLOAD_VERSION,
        notificationId: n.id,
        eventId: n.eventId,
        ...(link ? { link } : {}),
        ...(test ? { test: true as const } : {}),
      },
      collapseId: n.id,
    },
  };
}
