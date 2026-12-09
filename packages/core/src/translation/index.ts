/**
 * Translation: the per-locale view with outdated tracking, bulk writes, the glossary,
 * interface string overrides, and XLIFF 2.0 and CSV export and import.
 */
import type { Db } from "@openodeon/db";
import type { TranslationServices } from "../operation.ts";
import { createGlossaryService } from "./glossary.ts";
import { createStringOverrideService } from "./overrides.ts";
import { createTranslationService, type TranslationHooks } from "./service.ts";

export function createTranslationServices(
  db: Db,
  hooks: TranslationHooks = {},
): TranslationServices {
  return {
    translations: createTranslationService(db, hooks),
    glossary: createGlossaryService(db),
    stringOverrides: createStringOverrideService(db),
  };
}
