package com.openodeon.app

import java.io.File
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.ThemeColors

/**
 * The colours the app draws where it shows the primary or the accent as a foreground (CONTRACT.md,
 * "Colours as foregrounds"): the shared vectors, the palette they are derived from, resolved as
 * iOS and the admin's preview resolve it, the text on the colour scheme's containers and its outline.
 */
class ThemeForegroundsTest {
    private val cases by lazy {
        val file = File(Fixtures.bundleDir, "../../../packages/schema/vectors/foregrounds.json")
        OpenodeonJson.parseToJsonElement(file.readText()).jsonObject["cases"]!!.jsonArray.map { it.jsonObject }
    }

    private fun palette(c: kotlinx.serialization.json.JsonObject): ThemeColors {
        fun k(key: String) = c[key]!!.jsonPrimitive.content
        return ThemeColors(
            background = k("background"), surface = k("surface"), surfaceRaised = k("surfaceRaised"), border = k("border"),
            text = k("text"), muted = k("muted"), primary = k("primary"), onPrimary = k("onPrimary"), accent = k("accent"), onAccent = k("onAccent"),
        )
    }

    @Test
    fun theForegroundsHoldTheSharedVectors() {
        assertTrue(cases.isNotEmpty())
        for (c in cases) {
            val name = c["name"]!!.jsonPrimitive.content
            val got = ThemeEngine.foregrounds(palette(c["palette"]!!.jsonObject))
            val want = c["expected"]!!.jsonObject.mapValues { it.value.jsonPrimitive.content }
            assertEquals(name, want["primaryText"], got.primaryText)
            assertEquals(name, want["primaryIcon"], got.primaryIcon)
            assertEquals(name, want["accentText"], got.accentText)
            assertEquals(name, want["accentIcon"], got.accentIcon)
        }
    }
}
