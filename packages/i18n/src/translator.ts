import { setupI18n, type Messages } from "@lingui/core";
import { compileMessage } from "@lingui/message-utils/compileMessage";

import { localeChain } from "./locales.ts";

/** A user-facing string: an explicit catalog id plus its English source text. */
export interface MessageDescriptor {
  readonly id: string;
  readonly message: string;
}

export type Values = Record<string, unknown>;

export interface Translator {
  readonly locale: string;
  /** Format a message by descriptor or id, with ICU values. An unknown id comes back as the id. */
  t(message: MessageDescriptor | string, values?: Values): string;
}

/** Compiled messages of one catalog, by locale. */
export type CompiledCatalog = Record<string, Messages>;

export function createTranslator(
  compiled: CompiledCatalog,
  locale: string,
  overrides: Record<string, string> = {},
): Translator {
  const messages: Messages = {};
  for (const tag of localeChain(locale).toReversed()) Object.assign(messages, compiled[tag]);
  // Catalogs are compiled ahead of time. An organizer's overrides arrive as ICU text and are
  // compiled here, which is why the ICU parser is in the bundle.
  for (const [id, text] of Object.entries(overrides)) {
    if (text) messages[id] = compileMessage(text);
  }
  const i18n = setupI18n({ locale, messages: { [locale]: messages } });
  return {
    locale,
    t: (message, values) =>
      typeof message === "string"
        ? i18n._(message, values)
        : i18n._({ id: message.id, message: message.message, values }),
  };
}
