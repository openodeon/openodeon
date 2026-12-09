package com.openodeon.app.golden

import android.app.Application
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.github.takahirom.roborazzi.captureRoboImage
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.generated.BlockSerializer
import com.openodeon.generated.OpenodeonJson
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.FilterBar
import com.openodeon.app.blocks.FilterEmptyState
import com.openodeon.app.blocks.FilterOption
import com.openodeon.app.blocks.FilterSheetContent
import com.openodeon.app.blocks.FilterStatus
import com.openodeon.app.blocks.FilterToggleChips
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.VisitorFilter
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.generated.AppDensity
import com.openodeon.generated.AppFontDesign
import com.openodeon.generated.AppTheme
import com.openodeon.generated.Moment
import com.openodeon.generated.ThemeColors
import com.openodeon.generated.ThemeMotion
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId

/**
 * Visitor filters (CONTRACT.md, "Visitor filters") as a film festival's list draws them: the bar of
 * six filters with and without picks and the count line, a filter's sheet of 40 options with its
 * counts and search, the chips of a block's one small filter, and the empty list. In English, dark,
 * right to left and at twice the font size. The blocks themselves are in `BlockGoldenTest`.
 * `scripts/test.sh --record` writes src/test/snapshots/filters/.
 */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class)
class FilterGoldenTest {
    @get:Rule val compose = createComposeRule()

    private fun options(vararg labels: String) = labels.map { FilterOption(it.lowercase(), it) }

    private val countries = listOf(
        "Argentina", "Australia", "Austria", "Belgium", "Bosnia and Herzegovina", "Brazil", "Canada", "Chile", "China", "Colombia",
        "Côte d'Ivoire", "Czech Republic", "Denmark", "Egypt", "Finland", "France", "Germany", "Greece", "Hungary", "India",
        "Iran", "Ireland", "Israel", "Italy", "Japan", "Lebanon", "Mexico", "Morocco", "Netherlands", "Norway",
        "Palestine", "Poland", "Portugal", "Romania", "Senegal", "South Korea", "Spain", "Sweden", "Switzerland", "United Kingdom",
    )

    private val films = listOf(
        VisitorFilter("type", "Type", options("Feature", "Short", "Documentary")),
        VisitorFilter("tag.section", "Section", options("Competition", "Panorama", "Midnight", "Retrospective", "Kids", "Shorts", "Forum", "Encounters")),
        VisitorFilter("tag.genre", "Genre", options("Drama", "Comedy", "Thriller", "Horror", "Animation", "Musical")),
        VisitorFilter("tag.country", "Country", options(*countries.toTypedArray())),
        VisitorFilter("day", "Day", options("Thu 9", "Fri 10", "Sat 11", "Sun 12")),
        VisitorFilter("place", "Place", options("Grand Théâtre", "Salle Lumière", "Studio 3")),
    )

    private val dark = AppTheme(
        colors = ThemeColors(
            background = "#09090B", surface = "#18181B", surfaceRaised = "#27272A", border = "#3F3F46", text = "#FAFAFA",
            muted = "#A1A1AA", primary = "#818CF8", onPrimary = "#1E1B4B", accent = "#A5B4FC", onAccent = "#1E1B4B",
        ),
        density = AppDensity.Regular,
        fontDesign = AppFontDesign.Default,
        motion = ThemeMotion.Full,
    )

    private fun render(name: String, theme: AppTheme? = null, fill: Boolean = false, rtl: Boolean = false, body: @Composable () -> Unit) {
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
            )
            OpenodeonTheme(theme = theme, animatorScale = 0f) {
                // Robolectric's application does not declare right-to-left support: the direction is set here.
                CompositionLocalProvider(LocalBlockEnv provides env, LocalLayoutDirection provides if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr) {
                    Surface(
                        (if (fill) Modifier.fillMaxSize() else Modifier.fillMaxWidth()).testTag("golden"),
                        color = MaterialTheme.colorScheme.background,
                    ) { body() }
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/filters/$name.png", roborazziOptions = goldenOptions)
    }

    /** The bar without a pick; then with a section, two countries and a day picked, and the count line. */
    @Composable
    private fun Bars() {
        Column(Modifier.padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            FilterBar(films, emptyMap(), open = null) {}
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                FilterBar(films, mapOf("tag.section" to listOf("midnight"), "tag.country" to listOf("france", "japan"), "day" to listOf("sat 11")), open = null) {}
                FilterStatus(42) {}
            }
        }
    }

    /** The countries, two picked, a few that would keep nothing: dimmed, except on a timetable ([dimEmpty]). */
    @Composable
    private fun Sheet(dimEmpty: Boolean = true) {
        val country = films[3]
        val counts = country.options.mapIndexed { i, o -> o.value to listOf(3, 1, 0, 7, 2, 4, 5, 0, 1, 2)[i % 10] }.toMap()
        Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = MaterialTheme.shapes.extraLarge, modifier = Modifier.padding(top = 24.dp)) {
            FilterSheetContent(country, listOf("france", "japan"), counts, kept = 17, onToggle = {}, onClear = {}, onShow = {}, modifier = Modifier.padding(top = 16.dp), dimEmpty = dimEmpty)
        }
    }

    /** One small filter: chips, one picked, the count line; then a list the picks leave empty, its count line given way to the empty state. */
    @Composable
    private fun ChipsAndEmpty() {
        Column(Modifier.padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                FilterToggleChips(VisitorFilter("tag", "Genre", options("Reggae", "Dub", "Dancehall", "Roots")), listOf("dub")) {}
                FilterStatus(12) {}
            }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                FilterToggleChips(films[0], listOf("short")) {}
                FilterEmptyState({})
            }
        }
    }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun bar() = render("bar-en") { Bars() }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-night-xhdpi")
    fun barDark() = render("bar-en-dark", theme = dark) { Bars() }

    @Test
    @Config(qualifiers = "ar-w411dp-h891dp-xhdpi")
    fun barRtl() = render("bar-ar", rtl = true) { Bars() }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi", fontScale = 2f)
    fun barLargeText() = render("bar-en-large-text") { Bars() }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun sheet() = render("sheet-en", fill = true) { Sheet() }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-night-xhdpi")
    fun sheetDark() = render("sheet-en-dark", theme = dark, fill = true) { Sheet() }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun sheetTimetable() = render("sheet-en-timetable", fill = true) { Sheet(dimEmpty = false) }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi", fontScale = 2f)
    fun sheetLargeText() = render("sheet-en-large-text", fill = true) { Sheet() }

    @Test
    @Config(qualifiers = "ar-w411dp-h891dp-xhdpi")
    fun sheetRtl() = render("sheet-ar", fill = true, rtl = true) { Sheet() }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun chips() = render("chips-en") { ChipsAndEmpty() }

    /**
     * The fixture's activities with their filters: "Genre" opens its sheet, where a pick applies at
     * once (the list and the count line behind it follow); "Show 1 result" closes it and the control
     * says the genre picked; "Clear all" drops it. The sheet's own image is [sheet]'s.
     */
    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun activitiesSheet() {
        val json = SchemaFixtures.blocks.first { it.first == "filters" && it.second == "activities@1" }.third
        val block = OpenodeonJson.decodeFromJsonElement(BlockSerializer, json)
        render("activities-en", fill = true) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = 16.dp)) { BlockRegistry.views.getValue(block.type).invoke(block) }
        }
        compose.onNodeWithContentDescription("Genre").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Electronic").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("1 result").assertExists()
        compose.onNodeWithText("Show 1 result").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Show 1 result").assertDoesNotExist()
        compose.onNodeWithContentDescription("Genre, Electronic").assertExists()
        // Nothing kept: the count line gives way to the empty state.
        compose.onNodeWithText("Search by title").performTextInput("zzz")
        compose.waitForIdle()
        compose.onNodeWithText("0 results").assertDoesNotExist()
        compose.onNodeWithText("Nothing matches these filters.").assertExists()
        compose.onNodeWithText("Clear all").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Genre").assertExists()
        compose.onNodeWithText("1 result").assertDoesNotExist()
        compose.onNodeWithText("Nothing matches these filters.").assertDoesNotExist()
    }
}
