/**
 * The languages a picker offers and a form accepts. The server takes any well-formed BCP 47 tag
 * (`klingon` and `xx` included), so the admin checks that a tag names a real language: one the
 * browser's Intl data has a name for. Tags are stored in their canonical form (`pt-BR`, `zh-Hant`).
 */

/** Shown first in a picker: the languages events are most often published in. */
const COMMON = [
  "en",
  "fr",
  "es",
  "de",
  "it",
  "nl",
  "pt",
  "pt-BR",
  "ca",
  "eu",
  "da",
  "sv",
  "nb",
  "fi",
  "pl",
  "cs",
  "el",
  "tr",
  "ar",
  "he",
  "ja",
  "ko",
  "zh-Hans",
  "zh-Hant",
];

/** Regional and script variants worth listing; any other one is found by typing its tag. */
const VARIANTS = [
  "en-GB",
  "en-US",
  "fr-CA",
  "fr-CH",
  "de-AT",
  "de-CH",
  "es-419",
  "es-MX",
  "nl-BE",
  "pt-PT",
  "sr-Cyrl",
  "sr-Latn",
];

/** Codes Intl names that are not a language to write in: undetermined, multiple, no content. */
const NOT_A_LANGUAGE = new Set(["und", "mul", "mis", "zxx"]);

type NameType = "language" | "script" | "region";

const displayNames = new Map<string, Intl.DisplayNames | null>();

/** The name of a code, or undefined when Intl has none (it would otherwise echo the code). */
function nameOf(type: NameType, code: string, locale = "en"): string | undefined {
  const key = `${type}:${locale}`;
  if (!displayNames.has(key)) {
    try {
      displayNames.set(key, new Intl.DisplayNames([locale], { type, fallback: "none" }));
    } catch {
      displayNames.set(key, null);
    }
  }
  try {
    return displayNames.get(key)?.of(code);
  } catch {
    return undefined;
  }
}

/** The canonical form of a tag (`pt-br` gives `pt-BR`, `iw` gives `he`), or null when it is malformed. */
export function canonicalLanguageTag(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag.trim())[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Whether a tag names a real language: well-formed, and its language, script and region are each
 * ones Intl has a name for. `fr`, `pt-BR` and `zh-Hant` are; `klingon`, `xx`, `french` and `fr-XX`
 * are not.
 */
export function isKnownLanguage(tag: string): boolean {
  const canonical = canonicalLanguageTag(tag);
  if (!canonical) return false;
  let parts: Intl.Locale;
  try {
    parts = new Intl.Locale(canonical);
  } catch {
    return false;
  }
  if (NOT_A_LANGUAGE.has(parts.language) || !nameOf("language", parts.language)) return false;
  if (parts.script && !nameOf("script", parts.script)) return false;
  if (parts.region && (parts.region === "ZZ" || !nameOf("region", parts.region))) return false;
  return true;
}

/** A language's name in the admin language, in English when that has none, else the tag itself. */
export function languageLabel(tag: string, adminLocale: string): string {
  return nameOf("language", tag, adminLocale) ?? nameOf("language", tag) ?? tag;
}

let baseCodes: string[] | null = null;

/** Every two- and three-letter language code Intl names, without the aliases of another code. */
function languageCodes(): string[] {
  if (baseCodes) return baseCodes;
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const out: string[] = [];
  const add = (code: string) => {
    // The name first: it is the cheap check, and most combinations have none.
    if (!nameOf("language", code) || NOT_A_LANGUAGE.has(code)) return;
    if (canonicalLanguageTag(code) === code) out.push(code);
  };
  for (const a of letters) {
    for (const b of letters) {
      add(a + b);
      for (const c of letters) add(a + b + c);
    }
  }
  baseCodes = out;
  return out;
}

export interface LanguageOption {
  /** The canonical tag. */
  value: string;
  /** The language's name in the admin language. */
  label: string;
}

const optionsByLocale = new Map<string, LanguageOption[]>();

/** The languages a picker lists: the common ones first, then the others by name. */
export function languageOptions(adminLocale: string): LanguageOption[] {
  const cached = optionsByLocale.get(adminLocale);
  if (cached) return cached;
  const option = (value: string) => ({ value, label: languageLabel(value, adminLocale) });
  const common = new Set(COMMON);
  let compare = (a: string, b: string) => a.localeCompare(b);
  try {
    compare = new Intl.Collator(adminLocale).compare;
  } catch {
    // An admin language Intl does not know sorts by code point.
  }
  const rest = [...languageCodes(), ...VARIANTS]
    .filter((code) => !common.has(code))
    .map(option)
    .sort((a, b) => compare(a.label, b.label));
  const options = [...COMMON.map(option), ...rest];
  optionsByLocale.set(adminLocale, options);
  return options;
}

/** Lowercase without accents, so "francais" finds "Français". */
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * The options matching what was typed: by name, or by the start of the tag, the closest first. A
 * tag typed in full that is a real language is offered even when the list does not hold it
 * (`fr-BE`, `en-AU`).
 */
export function searchLanguages(
  options: LanguageOption[],
  query: string,
  adminLocale: string,
): LanguageOption[] {
  const q = fold(query.trim());
  if (!q) return options;
  const rank = (o: LanguageOption): number => {
    const code = o.value.toLowerCase();
    const label = fold(o.label);
    if (code === q) return 0;
    if (label === q) return 1;
    if (code.startsWith(q)) return 2;
    if (label.startsWith(q)) return 3;
    return label.includes(q) ? 4 : -1;
  };
  const found = options
    .map((o) => ({ o, r: rank(o) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r)
    .map((x) => x.o);
  const typed = canonicalLanguageTag(query);
  if (typed && isKnownLanguage(typed) && !found.some((o) => o.value === typed)) {
    found.unshift({ value: typed, label: languageLabel(typed, adminLocale) });
  }
  return found;
}
