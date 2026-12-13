package com.openodeon.app.golden

import android.app.Application
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.FavoriteSet
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.promos.PromoScope
import com.openodeon.app.promos.PromoSlots
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.theme.RoleFontFiles
import com.openodeon.generated.AppDensity
import com.openodeon.generated.AppFontDesign
import com.openodeon.generated.AppTheme
import com.openodeon.generated.BlockSerializer
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.ThemeColors
import com.openodeon.generated.ThemeFont
import com.openodeon.generated.ThemeFonts
import com.openodeon.generated.ThemeMotion
import java.time.ZoneId

/**
 * A theme's families on a few blocks: the first fixture of a hero, a text, a lineup and a link
 * list, their titles in the `display` family and the rest in the `body` family, each read from
 * its file among the assets, or from a font file of the theme's own. References in
 * src/test/snapshots/fonts/.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class, qualifiers = "en-w411dp-h5000dp-xhdpi")
class FontGoldenTest {
    @get:Rule val compose = createComposeRule()

    private val types = listOf("hero@1", "richText@1", "lineup@1", "linkList@1")

    private fun render(name: String, fonts: ThemeFonts, design: AppFontDesign = AppFontDesign.Default, files: RoleFontFiles = RoleFontFiles.NONE) {
        val theme = AppTheme(colors = ThemeColors(), density = AppDensity.Regular, fonts = fonts, fontDesign = design, motion = ThemeMotion.Full)
        val blocks = types.mapNotNull { type ->
            SchemaFixtures.blocks.firstOrNull { it.second == type && it.first !in SchemaFixtures.venueBlocks }
                ?.let { runCatching { OpenodeonJson.decodeFromJsonElement(BlockSerializer, it.third) }.getOrNull() }
        }
        check(blocks.size == types.size) { "a fixture of $types is missing" }
        compose.setContent {
            val env = BlockEnv(
                content = SchemaFixtures.content(),
                lookups = SchemaFixtures.lookups(),
                event = SchemaFixtures.event,
                locale = LocalConfiguration.current.locales[0],
                zone = ZoneId.of(SchemaFixtures.event.timeZone),
                moment = Moment.During,
                now = { SchemaFixtures.now },
                live = false,
                loadImages = false,
                playVideo = false,
                drawMaps = false,
                maps = SchemaFixtures.maps(),
                use24h = true,
                favoriteSet = FavoriteSet(emptySet()),
                formsUrl = SchemaFixtures.FORMS_URL,
            )
            OpenodeonTheme(theme = theme, animatorScale = 0f, fontFiles = files) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    PromoScope(PromoSlots.of(blocks, env)) {
                        Surface(Modifier.fillMaxWidth().testTag("golden"), color = MaterialTheme.colorScheme.background) {
                            Column(Modifier.padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                                blocks.forEach { BlockRegistry.views[it.type]?.invoke(it) }
                            }
                        }
                    }
                }
            }
        }
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/fonts/$name.png", roborazziOptions = goldenOptions)
    }

    @Test
    fun unboundedAndSpaceGrotesk() = render("unbounded-space-grotesk", ThemeFonts(display = ThemeFont.Unbounded, body = ThemeFont.SpaceGrotesk))

    @Test
    fun archivoBlackAndInter() = render("archivo-black-inter", ThemeFonts(display = ThemeFont.ArchivoBlack, body = ThemeFont.Inter))

    /** Titles alone: the text keeps the system font in the theme's design. */
    @Test
    fun frauncesTitlesOverTheSerifDesign() = render("fraunces-serif", ThemeFonts(display = ThemeFont.Fraunces), AppFontDesign.Serif)

    /**
     * A font file of the theme's own for the titles, of one weight, over the family the theme also
     * names for them: the file draws, as it is at every weight. The text keeps its family.
     */
    @Test
    fun aFontFileForTheTitles() {
        val upload = java.io.File.createTempFile("upload", ".font").apply {
            writeBytes(java.io.File("../../fonts/bebas-neue.ttf").readBytes())
            deleteOnExit()
        }
        render("file-titles-inter", ThemeFonts(display = ThemeFont.Unbounded, body = ThemeFont.Inter, displayFileId = "upload"), files = RoleFontFiles(display = upload))
    }
}
