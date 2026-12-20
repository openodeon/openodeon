package com.openodeon.app.golden

import android.app.Application
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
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
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.FilterOption
import com.openodeon.app.blocks.FilterSheetContent
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.VisitorFilter
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.generated.Moment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId

/**
 * A visitor filter's sheet (CONTRACT.md, "Visitor filters") as a film festival's list draws it:
 * 40 options with their counts and the search, two picked. In English. `scripts/test.sh --record`
 * writes src/test/snapshots/filters/.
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

    private val country = VisitorFilter("tag.country", "Country", options(*countries.toTypedArray()))

    private fun render(name: String, body: @Composable () -> Unit) {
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
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    Surface(Modifier.fillMaxSize().testTag("golden"), color = MaterialTheme.colorScheme.background) { body() }
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/filters/$name.png", roborazziOptions = goldenOptions)
    }

    /** The countries, two picked, a few that would keep nothing: dimmed. */
    @Composable
    private fun Sheet() {
        val counts = country.options.mapIndexed { i, o -> o.value to listOf(3, 1, 0, 7, 2, 4, 5, 0, 1, 2)[i % 10] }.toMap()
        Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = MaterialTheme.shapes.extraLarge, modifier = Modifier.padding(top = 24.dp)) {
            FilterSheetContent(country, listOf("france", "japan"), counts, kept = 17, onToggle = {}, onClear = {}, onShow = {}, modifier = Modifier.padding(top = 16.dp))
        }
    }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun sheet() = render("sheet-en") { Sheet() }
}
