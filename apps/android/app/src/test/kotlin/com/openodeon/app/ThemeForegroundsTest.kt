package com.openodeon.app

import androidx.compose.ui.graphics.Color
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

    @Test
    fun theBrandColoursCarryTheForegroundsOfTheResolvedPalette() {
        val cream = palette(cases.first { it["name"]!!.jsonPrimitive.content == "light primary on a cream ground" }["palette"]!!.jsonObject)
        val brand = ThemeEngine.brand(cream)
        assertEquals(Color(0xFF00602B), brand.primaryText)
        assertEquals(Color(0xFF00602B), brand.primaryIcon)
        assertEquals(Color(0xFF00602B), brand.accentText)
        assertEquals(Color(0xFF00602B), brand.accentIcon)
        // A theme with no colours draws the shell's, which read as themselves.
        val shell = ThemeEngine.brand(null)
        assertEquals(Color(0xFF4F46E5), shell.primaryText)
        assertEquals(Color(0xFF4338CA), shell.accentText)
    }

    @Test
    fun thePaletteResolvesAsTheOtherClients() {
        val shell = ThemeEngine.palette(null)
        assertEquals(
            ThemeColors(
                background = "#FFFFFF", surface = "#F4F4F5", surfaceRaised = "#FFFFFF", border = "#E4E4E7", text = "#18181B",
                muted = "#52525B", primary = "#4F46E5", onPrimary = "#FFFFFF", accent = "#4338CA", onAccent = "#FFFFFF",
            ),
            shell,
        )
        // A raised surface without a colour is the surface.
        assertEquals("#ebdcb8", ThemeEngine.palette(ThemeColors(surface = "#ebdcb8")).surfaceRaised)
        assertEquals("#f8f1df", ThemeEngine.palette(ThemeColors(surface = "#ebdcb8", surfaceRaised = "#f8f1df")).surfaceRaised)
        // An accent without a colour is the primary, with the primary's text colour on it.
        val noAccent = ThemeEngine.palette(ThemeColors(primary = "#ffb800", onPrimary = "#000000"))
        assertEquals("#ffb800", noAccent.accent)
        assertEquals("#000000", noAccent.onAccent)
        // With an accent, a missing onAccent is the shell's, not the primary's.
        val accent = ThemeEngine.palette(ThemeColors(primary = "#ffb800", onPrimary = "#000000", accent = "#00602b"))
        assertEquals("#00602b", accent.accent)
        assertEquals(shell.onAccent, accent.onAccent)
        // An invalid colour is absent.
        val invalid = ThemeEngine.palette(ThemeColors(primary = "yellow", surface = "#12345", accent = "blue"))
        assertEquals(shell.primary, invalid.primary)
        assertEquals(shell.surfaceRaised, invalid.surfaceRaised)
        assertEquals(shell.accent, invalid.accent)
    }

    @Test
    fun textOnTheContainersAndTheOutlineRead() {
        for (c in cases) {
            val name = c["name"]!!.jsonPrimitive.content
            val scheme = ThemeEngine.colorScheme(palette(c["palette"]!!.jsonObject))
            assertTrue(name, ThemeEngine.contrast(scheme.onPrimaryContainer, scheme.primaryContainer) >= ThemeEngine.MIN_TEXT_CONTRAST)
            assertTrue(name, ThemeEngine.contrast(scheme.onSecondaryContainer, scheme.secondaryContainer) >= ThemeEngine.MIN_TEXT_CONTRAST)
            assertTrue(name, ThemeEngine.contrast(scheme.inversePrimary, scheme.inverseSurface) >= ThemeEngine.MIN_TEXT_CONTRAST)
            assertTrue(name, ThemeEngine.contrast(scheme.outline, scheme.background) >= ThemeEngine.MIN_NON_TEXT_CONTRAST)
        }
    }
}
