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
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.Fixtures
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.ui.CollectionItemDetail
import com.openodeon.generated.Moment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId

/**
 * A custom item's screen for the exhibitors of `collections/exhibitors.json`: an item
 * with every role and kind of field, a map feature standing for it ("See on map") and a contact
 * the app holds; one with a contact it does not hold and no picture; and an item that is not in
 * the store. In English, and at twice the font size. `scripts/test.sh --record`
 * writes src/test/snapshots/collection-item/.
 */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class)
class CollectionItemGoldenTest {
    @get:Rule val compose = createComposeRule()

    /** A point standing for the first exhibitor on the fixture map. */
    private val feature = Fixtures.obj(
        "id" to "fea70000-0000-4000-8000-0000000000e1",
        "mapId" to "3a900000-0000-4000-8000-000000000001",
        "geometry" to mapOf("type" to "Point", "coordinates" to listOf(4.8320, 45.7575)),
        "target" to mapOf("entity" to "collection:exhibitors", "id" to ATELIER),
        "position" to 3,
        "status" to "published",
        "schemaVersion" to 1,
        "updatedAt" to "2027-07-01T00:00:00Z",
    )

    private fun render(name: String, id: String) {
        val extra = SchemaFixtures.exhibitorFeeds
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
                maps = SchemaFixtures.maps(listOf(feature), extra),
            )
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    Surface(Modifier.fillMaxSize().testTag("golden"), color = MaterialTheme.colorScheme.background) {
                        CollectionItemDetail("exhibitors", id, PaddingValues())
                    }
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/collection-item/$name.png", roborazziOptions = goldenOptions)
    }

    @Test
    @Config(qualifiers = "en-w411dp-h1400dp-xhdpi")
    fun item() = render("item-en", ATELIER)

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun withoutPicture() = render("plain-en", "e0000000-0000-4000-8000-000000000002")

    @Test
    @Config(qualifiers = "en-w411dp-h2400dp-xhdpi", fontScale = 2f)
    fun itemLargeText() = render("item-en-large-text", ATELIER)

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun missing() = render("missing-en", "e0000000-0000-4000-8000-0000000000ff")

    private companion object {
        const val ATELIER = "e0000000-0000-4000-8000-000000000001"
    }
}
