package com.openodeon.app.golden

import android.app.Application
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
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
import com.openodeon.app.Fixtures
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.map.MapScreen
import com.openodeon.app.map.SheetValue
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.generated.Moment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId

/**
 * The map screen's sheet over the flat stand-in of the map (golden tests draw no tiles): browsing
 * at half height with its search, chips and rows, a picked place, and a picked custom item (an
 * exhibitor of `collections/exhibitors.json`, presented from its collection's schema), in English.
 * `scripts/test.sh --record` writes src/test/snapshots/map/.
 */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class)
class MapGoldenTest {
    @get:Rule val compose = createComposeRule()

    /** A point standing for an exhibitor, beside the fixture map's own features. */
    private val exhibitorFeature = Fixtures.obj(
        "id" to EXHIBITOR_FEATURE,
        "mapId" to "3a900000-0000-4000-8000-000000000001",
        "geometry" to mapOf("type" to "Point", "coordinates" to listOf(4.8320, 45.7575)),
        "target" to mapOf("entity" to "collection:exhibitors", "id" to "e0000000-0000-4000-8000-000000000001"),
        "position" to 3,
        "status" to "published",
        "schemaVersion" to 1,
        "updatedAt" to "2027-07-01T00:00:00Z",
    )

    private fun render(name: String, feature: String?, sheet: SheetValue, custom: Boolean = false) {
        val extra = if (custom) SchemaFixtures.exhibitorFeeds else emptyMap()
        compose.setContent {
            val env = BlockEnv(
                content = SchemaFixtures.content(extra),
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
                maps = if (custom) SchemaFixtures.maps(listOf(exhibitorFeature), extra) else SchemaFixtures.maps(),
            )
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    Surface(Modifier.fillMaxSize().testTag("golden"), color = MaterialTheme.colorScheme.background) {
                        MapScreen(null, feature, "Map", isRoot = false, bottom = PaddingValues(bottom = 80.dp), sheetAt = sheet)
                    }
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/map/$name.png", roborazziOptions = goldenOptions)
    }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun browse() = render("browse-en", null, SheetValue.Half)

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun collapsed() = render("collapsed-en", null, SheetValue.Collapsed)

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun place() = render("place-en", "fea70000-0000-4000-8000-000000000002", SheetValue.Half)

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun browseCustom() = render("browse-custom-en", null, SheetValue.Half, custom = true)

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun customItem() = render("custom-en", EXHIBITOR_FEATURE, SheetValue.Expanded, custom = true)

    private companion object {
        const val EXHIBITOR_FEATURE = "fea70000-0000-4000-8000-0000000000e1"
    }
}
