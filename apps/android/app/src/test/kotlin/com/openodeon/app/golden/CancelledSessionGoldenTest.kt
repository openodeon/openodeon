package com.openodeon.app.golden

import android.app.Application
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.SessionRow
import com.openodeon.app.blocks.TimetableGrid
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeEach
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.ui.SessionDetail
import com.openodeon.generated.Moment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId

/**
 * A cancelled session: a schedule row and a timetable card next to one that is not
 * cancelled, and its detail screen, labelled "Cancelled" with the title struck through. The
 * fixture's first two timed sessions, the second cancelled here. `scripts/test.sh --record` writes
 * src/test/snapshots/cancelled-session/.
 */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class)
class CancelledSessionGoldenTest {
    @get:Rule val compose = createComposeRule()

    private val timed = SchemaFixtures.feeds["sessions"]!!.map { it as JsonObject }
        .filter { it["startsAt"] != null }
        .sortedBy { (it["startsAt"] as JsonPrimitive).content }
        .take(2)
    private val cancelled = JsonObject(timed[1] + ("cancelledAt" to JsonPrimitive("2026-11-28T09:00:00Z")))
    private val extra = mapOf("sessions" to JsonArray(listOf(cancelled)))
    private val sessions = JsonArray(listOf(timed[0], cancelled)).decodeEach(ItemTypes.sessions)

    private fun render(name: String, body: @Composable () -> Unit) {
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
            )
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    Surface(Modifier.fillMaxSize().testTag("golden"), color = MaterialTheme.colorScheme.background) { body() }
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/cancelled-session/$name.png", roborazziOptions = goldenOptions)
    }

    @Composable
    private fun Rows() {
        val env = LocalBlockEnv.current
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            sessions.forEach { SessionRow(it, {}) }
            TimetableGrid(sessions, Formats.of(env), isToday = false) {}
        }
    }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun rows() = render("rows-en") { Rows() }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun detail() = render("detail-en") { SessionDetail(cancelled["id"]!!.let { (it as JsonPrimitive).content }, PaddingValues()) }
}
