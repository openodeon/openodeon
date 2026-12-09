import { setupI18n, type Messages } from "@lingui/core";
import {
  LAUNCH_LOCALES,
  localeChain,
  PSEUDO_LOCALES,
  type MessageDescriptor,
  type Values,
} from "@openodeon/i18n";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import english from "virtual:odeon-admin-catalog/en";
import loaders from "virtual:odeon-admin-catalogs";

/**
 * The admin language, one per user and separate from the event's content locales. It is kept on
 * the user's account (`adminLocale`, read with the session) and in this browser (localStorage),
 * which is what applies before signing in. The pseudo-locales are listed in development, and any
 * build accepts `?lang=en-XA` for tests, which then wins over the account's.
 */
const STORAGE_KEY = "odeon.admin.locale";

export const ADMIN_LOCALES: readonly string[] = import.meta.env.DEV
  ? [...LAUNCH_LOCALES, ...PSEUDO_LOCALES]
  : LAUNCH_LOCALES;
const KNOWN: readonly string[] = [...LAUNCH_LOCALES, ...PSEUDO_LOCALES];

function pick(candidates: readonly string[]): string | undefined {
  for (const c of candidates) {
    if (KNOWN.includes(c)) return c;
    const base = c.split("-")[0]!;
    if ((LAUNCH_LOCALES as readonly string[]).includes(base)) return base;
  }
  return undefined;
}

/** `?lang=` named the language of this page load: the account's choice does not replace it. */
let forcedByUrl = false;

/** Whether a language is one the admin has a catalog for. */
export const isAdminLocale = (l: string | null | undefined): l is string =>
  !!l && KNOWN.includes(l);

function initialLocale(): string {
  try {
    const param = new URLSearchParams(window.location.search).get("lang");
    forcedByUrl = Boolean(param && KNOWN.includes(param));
    if (param && KNOWN.includes(param)) {
      localStorage.setItem(STORAGE_KEY, param);
      return param;
    }
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && KNOWN.includes(saved)) return saved;
  } catch {
    // Storage may be unavailable (private mode): fall through to the browser's languages.
  }
  return pick(navigator.languages ?? [navigator.language]) ?? "en";
}

/** The locale Intl formats with: pseudo-locales format as their base language. */
export function intlLocale(locale: string): string {
  if (locale === "en-XA") return "en";
  return locale;
}

export type T = (message: MessageDescriptor | string, values?: Values) => string;

interface I18nValue {
  locale: string;
  setLocale: (locale: string) => void;
  /** Applies the language kept on the account, unless `?lang=` chose this page's. */
  adoptAccountLocale: (locale: string | null | undefined) => void;
  t: T;
}

const Ctx = createContext<I18nValue | null>(null);

const loaded: Record<string, Messages> = { en: english };

/** The compiled messages of `locale` and the locales it falls back to (`fr-CA`, `fr`, `en`). */
async function loadChain(locale: string): Promise<Messages> {
  const chain = localeChain(locale).toReversed();
  await Promise.all(
    chain
      .filter((l) => !loaded[l] && loaders[l])
      .map(async (l) => {
        loaded[l] = (await loaders[l]!()).default;
      }),
  );
  return Object.assign({}, ...chain.map((l) => loaded[l] ?? {}));
}

/**
 * Translates with the admin catalog, as `createI18n("admin", locale)` would, but loads only the
 * catalogs of the admin language's chain: English is in the bundle, the others load on demand.
 */
function translator(locale: string, messages: Messages): T {
  const i18n = setupI18n({ locale, messages: { [locale]: messages } });
  return (m, values) =>
    typeof m === "string" ? i18n._(m, values) : i18n._({ id: m.id, message: m.message, values });
}

/**
 * A translator of the admin catalog in a language other than the admin's: for texts written into
 * the event's content (a starting website's page titles), in each of the event's languages. A
 * language the admin has no catalog for reads as its chain says (`fr-CA`, `fr`, `en`).
 */
export async function translatorFor(locale: string): Promise<T> {
  return translator(locale, await loadChain(locale));
}

export function I18nProvider({
  children,
  locale: forced,
}: {
  children: ReactNode;
  locale?: string;
}) {
  const [locale, setLocaleState] = useState(() => forced ?? initialLocale());
  const [messages, setMessages] = useState<{ locale: string; messages: Messages } | null>(() =>
    localeChain(locale).every((l) => l === "en" || !loaders[l])
      ? { locale, messages: english }
      : null,
  );
  useEffect(() => {
    let live = true;
    void loadChain(locale).then((m) => live && setMessages({ locale, messages: m }));
    return () => {
      live = false;
    };
  }, [locale]);
  const t = useMemo(
    () => (messages ? translator(messages.locale, messages.messages) : null),
    [messages],
  );
  const shown = messages?.locale ?? locale;
  useEffect(() => {
    document.documentElement.lang = shown;
  }, [shown]);
  const setLocale = useCallback((l: string) => {
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      // Not persisted; the choice still applies to this page.
    }
    setLocaleState(l);
  }, []);
  const adoptAccountLocale = useCallback(
    (l: string | null | undefined) => {
      if (forced || forcedByUrl || !isAdminLocale(l)) return;
      setLocale(l);
    },
    [forced, setLocale],
  );
  const value = useMemo<I18nValue | null>(
    () => (t ? { locale: shown, setLocale, adoptAccountLocale, t } : null),
    [shown, setLocale, adoptAccountLocale, t],
  );
  // Until the admin language's catalog has loaded (a few kilobytes), render nothing rather than English.
  if (!value) return null;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useI18n outside I18nProvider");
  return v;
}

/** Its children translate with `value` in place of the provider's (`VenueWords`). */
export function I18nOverride({ value, children }: { value: I18nValue; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useT(): T {
  return useI18n().t;
}

/** A language's name in that language, e.g. "français"; pseudo-locales show their tag. */
export function nativeLanguageName(tag: string): string {
  if ((PSEUDO_LOCALES as readonly string[]).includes(tag)) return tag;
  try {
    const name = new Intl.DisplayNames([tag], { type: "language" }).of(tag);
    return name ? name.charAt(0).toLocaleUpperCase(tag) + name.slice(1) : tag;
  } catch {
    return tag;
  }
}

/** A language's name in the admin language, e.g. "German" for `de`. */
export function languageName(tag: string, adminLocale: string): string {
  try {
    return new Intl.DisplayNames([intlLocale(adminLocale)], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}
