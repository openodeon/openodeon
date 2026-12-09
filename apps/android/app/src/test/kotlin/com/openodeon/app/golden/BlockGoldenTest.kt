package com.openodeon.app.golden

import android.app.Application
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.FavoriteSet
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.promos.PromoScope
import com.openodeon.app.promos.PromoSlots
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.generated.AppDensity
import com.openodeon.generated.AppFontDesign
import com.openodeon.generated.AppTheme
import com.openodeon.generated.Block
import com.openodeon.generated.BlockSerializer
import com.openodeon.app.ClientInfo
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.ThemeColors
import com.openodeon.generated.ThemeMotion
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Instant
import java.time.ZoneId

/**
 * Every block fixture of the schema (scripts/export-fixtures.ts), one image per block type with
 * all its fixtures (and one more with those marked `venue`, rendered with the event as a venue), in
 * the default locale and a long one (German), and with a dark palette in English. Content is the fixtures' English (as a
 * feed's locale chain falls back); interface strings and formats follow the device locale. Data
 * resolves through the core at the fixture's "now" (mid-festival); countdowns a week before.
 * Moments are not applied: every fixture shows. Images and video do not load, maps are not drawn.
 * The fixtures of a type are one screen for promos: one draw with a fixed seed over the fixture
 * `promos` feed, so `promo@1` shows its promo and a lineup's list its promos.
 *
 * `scripts/test.sh --record` writes the references in src/test/snapshots/blocks/.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class)
class BlockGoldenTest(private val type: String) {
    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun types(): List<Array<Any>> = ClientInfo.RENDERED.map { arrayOf(it) }
    }

    @get:Rule val compose = createComposeRule()

    /** A dark palette, every token set: the shell's own colours are light. */
    private val darkTheme = AppTheme(
        colors = ThemeColors(
            background = "#09090B", surface = "#18181B", surfaceRaised = "#27272A", border = "#3F3F46", text = "#FAFAFA",
            muted = "#A1A1AA", primary = "#818CF8", onPrimary = "#1E1B4B", accent = "#A5B4FC", onAccent = "#1E1B4B",
        ),
        density = AppDensity.Regular,
        fontDesign = AppFontDesign.Default,
        motion = ThemeMotion.Full,
    )

    /**
     * The fixtures of the type, those marked `venue` ([venue]) or the others, as one image. A
     * venue's fixtures render with the event as a venue and its shows beside the edition's.
     */
    private fun render(name: String, theme: AppTheme? = null, venue: Boolean = false) {
        val fixtures = SchemaFixtures.blocks.filter { it.second == type && (it.first in SchemaFixtures.venueBlocks) == venue }
        assumeTrue("no fixture of $type is a venue's", fixtures.isNotEmpty())
        val event = if (venue) SchemaFixtures.venueEvent else SchemaFixtures.event
        val blocks: List<Pair<String, Block?>> = fixtures.map { (n, _, json) ->
            n to runCatching { OpenodeonJson.decodeFromJsonElement(BlockSerializer, json) }.getOrNull()
        }
        val now = if (type == "countdown@1") Instant.parse("2027-07-01T10:00:00Z") else SchemaFixtures.now
        compose.setContent {
            val locale = LocalConfiguration.current.locales[0]
            val env = BlockEnv(
                content = if (venue) SchemaFixtures.content(SchemaFixtures.venueFeeds, event) else SchemaFixtures.content(),
                lookups = SchemaFixtures.lookups(),
                event = event,
                locale = locale,
                zone = ZoneId.of(SchemaFixtures.event.timeZone),
                moment = if (venue) Moment.Open else Moment.During,
                now = { now },
                live = false,
                loadImages = false,
                playVideo = false,
                drawMaps = false,
                maps = SchemaFixtures.maps(),
                use24h = true,
                favoriteSet = FavoriteSet(setOf("participant:" + SchemaFixtures.lookups().participants.keys.first())),
                formsUrl = SchemaFixtures.FORMS_URL,
            )
            OpenodeonTheme(theme = theme, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    PromoScope(PromoSlots.of(blocks.mapNotNull { it.second }, env)) {
                        Surface(Modifier.fillMaxWidth().testTag("golden"), color = MaterialTheme.colorScheme.background) {
                            Column(Modifier.padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                                blocks.forEachIndexed { i, (fixture, block) ->
                                    if (i > 0) HorizontalDivider()
                                    // The fixture's name, for whoever reviews the image; not app text.
                                    Text(fixture, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.outline, modifier = Modifier.padding(horizontal = 8.dp)) // i18n-ignore
                                    block?.let { BlockRegistry.views[it.type]?.invoke(it) }
                                }
                            }
                        }
                    }
                }
            }
        }
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/blocks/${type.substringBefore('@')}/$name.png", roborazziOptions = goldenOptions)
    }

    @Test
    @Config(qualifiers = "en-w411dp-h5000dp-xhdpi")
    fun en() = render("en")

    @Test
    @Config(qualifiers = "en-w411dp-h5000dp-night-xhdpi")
    fun enDark() = render("en-dark", theme = darkTheme)

    @Test
    @Config(qualifiers = "de-w411dp-h5000dp-xhdpi")
    fun de() = render("de")

    @Test
    @Config(qualifiers = "en-w411dp-h5000dp-xhdpi")
    fun enVenue() = render("en-venue", venue = true)

    @Test
    @Config(qualifiers = "en-w411dp-h5000dp-night-xhdpi")
    fun enDarkVenue() = render("en-dark-venue", theme = darkTheme, venue = true)

    @Test
    @Config(qualifiers = "de-w411dp-h5000dp-xhdpi")
    fun deVenue() = render("de-venue", venue = true)
}
