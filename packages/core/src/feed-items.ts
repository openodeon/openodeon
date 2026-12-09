/**
 * Flattening stored documents to the one locale a feed is read in: along the chain `locale`, its
 * prefixes, then the event's default locale, and for a required value none of those holds, the
 * event's other enabled locales, in order. No SQL: the feed and the resources' feed hooks
 * (`resources/feeds.ts`) call these on the rows they read.
 */
import { flattenCollectionItem } from "@openodeon/schema";
import type { CoreBinding } from "./binding.ts";
import { translatableProps } from "./resources/collections.ts";

export interface FeedEvent {
  defaultLocale: string;
  enabledLocales: string[];
}

/**
 * Flatten stored documents to one locale through the Rust core. A required field none of the
 * chain holds is taken from the event's other enabled locales.
 */
export function flattenDocs<T extends Record<string, unknown>>(
  core: CoreBinding,
  docs: readonly T[],
  fields: readonly string[],
  required: readonly string[],
  locale: string,
  event: FeedEvent,
): Record<string, unknown>[] {
  if (!docs.length) return [];
  const chain = core.localeChain(locale, event.defaultLocale);
  const flat = JSON.parse(core.flatten(JSON.stringify(docs), [...fields], chain)) as Record<
    string,
    unknown
  >[];
  const missing = flat.some((item) => required.some((f) => item[f] === undefined));
  if (!missing) return flat;
  const wider = [...chain, ...event.enabledLocales.filter((l) => !chain.includes(l))];
  const fallback = JSON.parse(core.flatten(JSON.stringify(docs), [...required], wider)) as Record<
    string,
    unknown
  >[];
  return flat.map((item, i) => {
    const out = { ...item };
    for (const f of required) out[f] ??= fallback[i]![f];
    return out;
  });
}

/** The locales a value is looked for in: the chain, and the chain then every other enabled one. */
export interface Picker {
  chain: string[];
  wider: string[];
  /** A required text: the chain's, else any enabled locale's, else empty. */
  required(map: unknown): string;
}

/** A translatable value in the chain's first locale that has it, else in any enabled locale. */
export function picker(core: CoreBinding, locale: string, event: FeedEvent): Picker {
  const chain = core.localeChain(locale, event.defaultLocale);
  const wider = [...chain, ...event.enabledLocales.filter((l) => !chain.includes(l))];
  return {
    chain,
    wider,
    required(map: unknown): string {
      if (!map || typeof map !== "object") return "";
      for (const l of wider) {
        const v = (map as Record<string, unknown>)[l];
        if (typeof v === "string" && v) return v;
      }
      return "";
    },
  };
}

/**
 * A translatable value in the first locale of `chain` that holds one: a non-empty string, or a
 * non-empty list taken whole (a credits field's), never the lists of two locales merged.
 */
export function pickValue(value: Record<string, unknown>, chain: readonly string[]): unknown {
  for (const locale of chain) {
    const v = value[locale];
    if ((typeof v === "string" || Array.isArray(v)) && v.length) return v;
  }
  return undefined;
}

/**
 * A custom item's or an activity's `data` flattened against `schema`, along the chain; a required
 * translatable value no locale of the chain holds falls back to the event's other enabled locales.
 */
export function flattenData(
  schema: Record<string, unknown> | null,
  data: Record<string, unknown>,
  text: Pick<Picker, "chain" | "wider">,
): Record<string, unknown> {
  const props = translatableProps(schema);
  const required = ((schema?.required as string[] | undefined) ?? []).filter((p) =>
    props.includes(p),
  );
  const out = flattenCollectionItem(schema, data, (v) => pickValue(v, text.chain));
  for (const p of required) {
    const v = data[p];
    if (out[p] === undefined && v && typeof v === "object") {
      const picked = pickValue(v as Record<string, unknown>, text.wider);
      if (picked !== undefined) out[p] = picked;
    }
  }
  return out;
}
