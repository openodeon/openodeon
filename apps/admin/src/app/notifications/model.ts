/**
 * What the notification screens compute without the network: the text a phone in a locale
 * gets, the translations a notification lacks, the platforms it reaches without a credential, how
 * much of its text phones show, the form a draft is edited as, and the copy of a notification as a
 * new draft.
 */
import type {
  PushAudienceSize,
  PushCredentials,
  PushNotificationCreate,
  PushNotificationResource,
} from "@openodeon/sdk";

export type Notification = PushNotificationResource;
export type Audience = Notification["audience"];
export type PushLink = NonNullable<Notification["link"]>;
export type Platform = "ios" | "android";
export const PLATFORMS: readonly Platform[] = ["ios", "android"];

/**
 * About how many characters of a title and a message a phone shows before cutting them: an iPhone
 * lock screen shows one line of title and four of message; Android's shade shows one of each until
 * the notification is expanded. Rough on purpose: fonts, screens and languages differ.
 */
export const SHOWN: Record<Platform, { title: number; body: number }> = {
  ios: { title: 50, body: 150 },
  android: { title: 40, body: 50 },
};

/** The locale's chain as the sender walks it: itself, its prefixes, the default, the rest. */
export function localeChain(locale: string, defaultLocale: string, locales: readonly string[]) {
  const out: string[] = [];
  const parts = locale.split("-");
  for (let i = parts.length; i > 0; i--) out.push(parts.slice(0, i).join("-"));
  out.push(defaultLocale, ...locales);
  return [...new Set(out)];
}

/** The text a phone in `locale` gets, and the locale it is written in. */
export function textFor(
  value: Record<string, string> | undefined,
  locale: string,
  defaultLocale: string,
  locales: readonly string[],
): { text: string; locale: string } | null {
  for (const l of localeChain(locale, defaultLocale, locales)) {
    const s = value?.[l]?.trim();
    if (s) return { text: s, locale: l };
  }
  return null;
}

/**
 * The event's locales a notification has no text for, while the default locale has one: phones
 * in them get the default locale's text instead.
 */
export function missingTranslations(
  n: Pick<Notification, "title" | "body">,
  locales: readonly string[],
  defaultLocale: string,
): { locale: string; title: boolean; body: boolean }[] {
  const has = (v: Record<string, string> | undefined, l: string) => !!v?.[l]?.trim();
  return locales
    .filter((l) => l !== defaultLocale)
    .map((l) => ({
      locale: l,
      title: has(n.title, defaultLocale) && !has(n.title, l),
      body: has(n.body, defaultLocale) && !has(n.body, l),
    }))
    .filter((m) => m.title || m.body);
}

/** The platforms an audience can reach: the ones it names, or both. */
export const audiencePlatforms = (a: Audience): Platform[] =>
  a.platforms?.length ? [...a.platforms] : [...PLATFORMS];

/**
 * The platforms the audience reaches that have no usable credential, with how many phones of the
 * audience are on each. `null` credentials: not known (the role cannot read them).
 */
export function credentialGaps(
  a: Audience,
  credentials: PushCredentials | null,
  size: PushAudienceSize | null,
): { platform: Platform; phones: number | null; unreadable: boolean }[] | null {
  if (!credentials) return null;
  return audiencePlatforms(a)
    .filter((p) => !credentials[p]?.readable)
    .map((p) => ({
      platform: p,
      phones: size ? size.platforms[p] : null,
      unreadable: !!credentials[p] && !credentials[p]!.readable,
    }))
    .filter((g) => g.phones === null || g.phones > 0);
}

/** How much longer than phones show a text is, per platform; empty when it fits. */
export function overflow(text: string, part: "title" | "body"): Platform[] {
  const n = [...text].length;
  return PLATFORMS.filter((p) => n > SHOWN[p][part]);
}

/** A draft as the editor holds it: every field present, the timing as a choice. */
export interface DraftValues {
  title: Record<string, string>;
  body: Record<string, string>;
  link: PushLink | undefined;
  audience: Audience;
  timing: "now" | "at";
  sendAt: string | undefined;
}

export const emptyDraft = (): DraftValues => ({
  title: {},
  body: {},
  link: undefined,
  audience: {},
  timing: "now",
  sendAt: undefined,
});

export function draftValues(n: Notification): DraftValues {
  return {
    title: { ...n.title },
    body: { ...n.body },
    link: n.link,
    audience: n.audience ?? {},
    timing: n.sendAt ? "at" : "now",
    sendAt: n.sendAt,
  };
}

const clean = (m: Record<string, string>) =>
  Object.fromEntries(Object.entries(m).filter(([, s]) => s.trim() !== ""));

/** An audience without empty filters: `{}` is everyone. */
export function cleanAudience(a: Audience): Audience {
  const out: Audience = {};
  if (a.favorited?.id) out.favorited = a.favorited;
  if (a.locales?.length) out.locales = a.locales;
  if (a.platforms?.length && a.platforms.length < PLATFORMS.length) out.platforms = a.platforms;
  if (a.topics?.length) out.topics = a.topics;
  return out;
}

/** The body of a create or an update from the editor's values. */
export function draftBody(v: DraftValues) {
  return {
    title: clean(v.title),
    body: clean(v.body),
    link: v.link,
    audience: cleanAudience(v.audience),
    sendAt: v.timing === "at" ? v.sendAt : undefined,
  };
}

/** The update from a stored notification to the editor's values: only what changed, `null` clears. */
export function draftPatch(stored: DraftValues, v: DraftValues): Record<string, unknown> {
  const before = draftBody(stored);
  const after = draftBody(v);
  const patch: Record<string, unknown> = {};
  for (const k of Object.keys(after) as (keyof typeof after)[]) {
    if (JSON.stringify(before[k] ?? null) === JSON.stringify(after[k] ?? null)) continue;
    const next = after[k];
    const empty =
      next === undefined || (typeof next === "object" && Object.keys(next).length === 0);
    patch[k] = empty && k !== "audience" ? null : next;
  }
  return patch;
}

/** A sent, failed or cancelled notification as a new draft: its text, link and audience. */
export function copyAsDraft(n: Notification): PushNotificationCreate {
  return {
    ...(n.title ? { title: { ...n.title } } : {}),
    ...(n.body ? { body: { ...n.body } } : {}),
    ...(n.link ? { link: n.link } : {}),
    audience: { ...n.audience },
  };
}

/** States that are over: nothing changes them any more. */
export const isFinal = (s: Notification["state"]) =>
  s === "sent" || s === "failed" || s === "cancelled";

/** How far sending is: done deliveries of the targeted ones (null while unknown). */
export function progress(n: Notification): { done: number; total: number | null } {
  const r = n.results;
  if (!r) return { done: 0, total: null };
  return { done: r.sent + r.failed + r.invalid, total: r.targeted ?? null };
}

/** A topic as the apps name them. */
export const TOPIC = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
