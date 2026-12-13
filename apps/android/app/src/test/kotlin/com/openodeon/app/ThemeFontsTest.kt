package com.openodeon.app

import android.app.Application
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.generated.AppFontDesign
import com.openodeon.generated.ThemeFont
import com.openodeon.generated.ThemeFonts

/**
 * The theme's families: titles are drawn in `fonts.display`, the rest in `fonts.body`, each from
 * its file among the assets; a role without a family keeps the system font in the theme's design.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class ThemeFontsTest {
    private val assets get() = ApplicationProvider.getApplicationContext<Application>().assets

    private val families = listOf(
        ThemeFont.Inter, ThemeFont.SpaceGrotesk, ThemeFont.DmSans, ThemeFont.Unbounded,
        ThemeFont.ArchivoBlack, ThemeFont.BebasNeue, ThemeFont.Fraunces, ThemeFont.PlayfairDisplay,
    )

    @Test
    fun everyFamilyHasItsFileAndItsLicenceAmongTheAssets() {
        val files = assets.list("fonts")!!.toSet()
        for (font in families) {
            val path = ThemeEngine.fontAsset(font)!!
            assertTrue("$path is not an asset", path.removePrefix("fonts/") in files)
            assertTrue("${font.wire} has no licence", path.removePrefix("fonts/").replace(".ttf", ".OFL.txt") in files)
            assertNotNull(ThemeEngine.fontFamily(font, assets))
        }
    }

    @Test
    fun aWeightIsHeldInsideAVariableFilesAxisAndAFileOfOneCutHasNone() {
        assertEquals(700, ThemeEngine.fontAxisWeight(ThemeFont.SpaceGrotesk, 900))
        assertEquals(300, ThemeEngine.fontAxisWeight(ThemeFont.SpaceGrotesk, 100))
        assertEquals(400, ThemeEngine.fontAxisWeight(ThemeFont.PlayfairDisplay, 100))
        assertEquals(400, ThemeEngine.fontAxisWeight(ThemeFont.Fraunces, 400))
        assertNull(ThemeEngine.fontAxisWeight(ThemeFont.ArchivoBlack, 700))
        assertNull(ThemeEngine.fontAxisWeight(ThemeFont.BebasNeue, 400))
    }

    @Test
    fun withoutFamiliesTheTypeScaleIsTheSystemFontsInTheThemesDesign() {
        for (design in listOf(AppFontDesign.Default, AppFontDesign.Rounded, AppFontDesign.Serif, AppFontDesign.Monospaced)) {
            val plain = ThemeEngine.typography(design)
            assertEquals(plain, ThemeEngine.typography(design, ThemeFonts(), assets))
            assertEquals(plain, ThemeEngine.typography(design, null, assets))
            // A family this build does not know is no family.
            assertEquals(plain, ThemeEngine.typography(design, ThemeFonts(display = ThemeFont.Unknown("comicSans")), assets))
            assertEquals(ThemeEngine.fontFamily(design), plain.titleLarge.fontFamily)
        }
        assertEquals(FontWeight.ExtraBold, ThemeEngine.typography(AppFontDesign.Rounded).titleLarge.fontWeight)
    }

    @Test
    fun titlesTakeTheDisplayFamilyAndTheRestTheBodyFamily() {
        val t = ThemeEngine.typography(AppFontDesign.Rounded, ThemeFonts(display = ThemeFont.Unbounded, body = ThemeFont.DmSans), assets)
        val display = listOf(t.displayLarge, t.displayMedium, t.displaySmall, t.headlineLarge, t.headlineMedium, t.headlineSmall, t.titleLarge)
        val body = listOf(t.titleMedium, t.titleSmall, t.bodyLarge, t.bodyMedium, t.bodySmall, t.labelLarge, t.labelMedium, t.labelSmall)
        val displayFamily = display.first().fontFamily
        val bodyFamily = body.first().fontFamily
        assertNotEquals(displayFamily, bodyFamily)
        assertTrue(display.all { it.fontFamily == displayFamily })
        assertTrue(body.all { it.fontFamily == bodyFamily })
        // A family takes the plain weights, not the rounded design's heavier ones.
        assertEquals(FontWeight.Bold, t.titleLarge.fontWeight)
        assertEquals(FontWeight.SemiBold, t.titleMedium.fontWeight)
    }

    @Test
    fun aRoleWithoutAFamilyKeepsTheSystemFont() {
        val t = ThemeEngine.typography(AppFontDesign.Serif, ThemeFonts(display = ThemeFont.ArchivoBlack), assets)
        assertNotEquals(FontFamily.Serif, t.titleLarge.fontFamily)
        assertEquals(FontFamily.Serif, t.bodyMedium.fontFamily)
        assertEquals(ThemeEngine.typography(AppFontDesign.Serif).bodyMedium, t.bodyMedium)
    }
}
