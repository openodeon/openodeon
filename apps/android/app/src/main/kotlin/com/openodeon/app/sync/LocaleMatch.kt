package com.openodeon.app.sync

import com.openodeon.core.localeChain

/**
 * Picks the content locale: the device languages, in order, matched against the event's enabled
 * locales. For each language: its fallback chain from the core (`pt-BR`, then `pt`),
 * then another region of the same language (`pt-PT` for `pt-BR`). Nothing matches: the event's
 * default. Tags compare without case.
 */
object LocaleMatch {
    fun pick(preferred: List<String>, enabled: List<String>, defaultLocale: String): String {
        fun find(tag: String): String? = enabled.firstOrNull { it.equals(tag, ignoreCase = true) }
        fun language(tag: String) = tag.substringBefore('-').lowercase()
        for (raw in preferred) {
            // Java writes `en_US` in some places; BCP 47 uses `-`.
            val tag = raw.replace('_', '-')
            if (tag.isBlank()) continue
            // No default: the chain is the tag and its prefixes only.
            for (candidate in localeChain(tag, "")) find(candidate)?.let { return it }
            enabled.firstOrNull { language(it) == language(tag) }?.let { return it }
        }
        return defaultLocale
    }
}
