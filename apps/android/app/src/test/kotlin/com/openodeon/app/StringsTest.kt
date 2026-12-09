package com.openodeon.app

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale

/** The lengths the platform writes without the catalog. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class StringsTest {
    @Test
    fun durationsAreThePlatformsAbbreviations() {
        val zone = java.time.ZoneId.of("Europe/Madrid")
        fun formats(tag: String) = com.openodeon.app.blocks.Formats(Locale.forLanguageTag(tag), zone, true, null)
        val en = formats("en")
        assertEquals(listOf("45 min", "1 hr 15 min", "6 hr"), listOf(45L, 75L, 360L).map(en::duration))
        assertEquals("1 hour, 15 minutes", en.spokenDuration(75))
        val es = formats("es")
        assertEquals(listOf("45 min", "1 h 15 min", "6 h"), listOf(45L, 75L, 360L).map(es::duration))
        assertEquals("1 hora y 15 minutos", es.spokenDuration(75))
        val d = java.time.LocalDate.parse("2026-11-15")
        assertEquals(listOf("Sun 15", "Sun 15", "dom 15"), listOf(en, formats("en-GB"), es).map { it.weekdayDay(d) })
    }
}
