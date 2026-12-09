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
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.CollectionBlockView
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.generated.BlockSerializer
import com.openodeon.generated.CollectionBlock
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId

/**
 * `collection@1` over a collection with every role and kind of field (`collections/exhibitors.json`),
 * which the schema's fixtures do not have: the `grid` and `list` variants in English, and at the
 * largest font size the shell allows. `scripts/test.sh --record` writes
 * src/test/snapshots/collection/. The schema's own fixtures are in BlockGoldenTest.
 */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class)
class CollectionGoldenTest {
    @get:Rule val compose = createComposeRule()

    private fun block(name: String): CollectionBlock {
        val entry = SchemaFixtures.exhibitors["blocks"]!!.jsonArray.map { it.jsonObject }.first { it["name"]!!.jsonPrimitive.content == name }
        return OpenodeonJson.decodeFromJsonElement(BlockSerializer, entry["block"]!!) as CollectionBlock
    }

    private fun render(variant: String, name: String) {
        val block = block(variant)
        compose.setContent {
            val env = BlockEnv(
                content = SchemaFixtures.content(SchemaFixtures.exhibitorFeeds),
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
                    Surface(Modifier.fillMaxWidth().testTag("golden"), color = MaterialTheme.colorScheme.background) {
                        Column(Modifier.padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                            CollectionBlockView(block)
                        }
                    }
                }
            }
        }
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/collection/$name.png", roborazziOptions = goldenOptions)
    }

    @Test
    @Config(qualifiers = "en-w411dp-h2000dp-xhdpi")
    fun grid() = render("grid", "grid-en")

    @Test
    @Config(qualifiers = "en-w411dp-h2000dp-xhdpi")
    fun list() = render("list", "list-en")

    @Test
    @Config(qualifiers = "en-w411dp-h2000dp-xhdpi", fontScale = 1.3f)
    fun gridLargeText() = render("grid", "grid-en-large-text")
}
