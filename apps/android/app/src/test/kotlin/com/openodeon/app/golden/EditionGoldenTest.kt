package com.openodeon.app.golden

import android.app.Application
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
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.Fixtures
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.EditionScope
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.content.ContentSource
import com.openodeon.app.content.Editions
import com.openodeon.app.content.Located
import com.openodeon.app.content.Lookups
import com.openodeon.app.sync.CoreBridge
import com.openodeon.app.sync.Feeds
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.ui.InItemEdition
import com.openodeon.app.ui.ParticipantDetail
import com.openodeon.core.SearchHit
import com.openodeon.core.resolveQuery
import com.openodeon.generated.DataQuery
import com.openodeon.generated.LenientBlockListSerializer
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.SnapshotEdition
import com.openodeon.generated.SnapshotEvent
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Instant
import java.time.ZoneId

private const val PAST = "0e000000-0000-4000-8000-000000002025"
private const val OLD_BAND = "9a470000-0000-4000-8000-000000002025"
private const val LAKE_STAGE = "91ace000-0000-4000-8000-000000002025"

/**
 * Another edition in the app: a lineup and a schedule whose queries name the 2025 edition, held in
 * Auckland, beside this year's lineup, and the screen of a band only that edition holds, with its
 * set under the edition's name in Auckland time. `scripts/test.sh --record` writes
 * src/test/snapshots/editions/.
 */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class)
class EditionGoldenTest {
    @get:Rule val compose = createComposeRule()

    private val edition = SnapshotEdition(name = "Fest 2025", timeZone = "Pacific/Auckland", dayStartsAt = "06:00", startsOn = "2025-07-04", endsOn = "2025-07-06")
    private val shown = SchemaFixtures.event.copy(editions = mapOf(PAST to edition))
    private val pastEvent = Editions.eventOf(shown, PAST, edition)

    private fun item(vararg pairs: Pair<String, Any?>) = Fixtures.obj(*pairs, "schemaVersion" to 1, "updatedAt" to "2025-08-01T00:00:00Z")

    private val pastFeeds: Map<String, List<JsonObject>> = mapOf(
        "participants" to listOf(item("id" to OLD_BAND, "kind" to "group", "name" to "The Old Band", "bio" to "They closed the 2025 edition.", "position" to 1)),
        "places" to listOf(item("id" to LAKE_STAGE, "kind" to "stage", "name" to "Lake stage", "position" to 1)),
        "sessions" to listOf(
            item(
                "id" to "5e550000-0000-4000-8000-000000002025", "title" to "The Old Band",
                // 08:00 on the 5th in Auckland.
                "startsAt" to "2025-07-04T20:00:00Z", "endsAt" to "2025-07-04T21:00:00Z",
                "participants" to listOf(mapOf("participantId" to OLD_BAND, "billing" to "headliner")), "placeId" to LAKE_STAGE, "position" to 1, "status" to "published",
            ),
        ),
    )

    private class Memory(private val feeds: Map<String, List<JsonObject>>, private val event: SnapshotEvent) : ContentSource {
        override val revision = 1L
        override val immediate = true

        override fun query(query: DataQuery, now: Instant): List<JsonElement> {
            val items = feeds[Feeds.feedOf(query)] ?: return emptyList()
            return OpenodeonJson.parseToJsonElement(resolveQuery(CoreBridge.queryJson(query), JsonArray(items).toString(), CoreBridge.queryContext(event, now))).jsonArray
        }

        override fun items(feed: String, ids: List<String>): List<JsonElement> =
            ids.mapNotNull { id -> feeds[feed].orEmpty().firstOrNull { it["id"]!!.jsonPrimitive.content == id } }

        override fun search(text: String, perCollection: Int) = emptyList<SearchHit>()
    }

    private val past = Memory(pastFeeds, pastEvent)

    /** The fixture content, which finds an item it does not hold in the 2025 edition. */
    private val content = object : ContentSource by SchemaFixtures.content() {
        override fun inEdition(id: String): ContentSource? = past.takeIf { id == PAST }

        override fun locate(feed: String, id: String): Located? = when {
            items(feed, listOf(id)).isNotEmpty() -> Located(null)
            past.items(feed, listOf(id)).isNotEmpty() -> Located(PAST)
            else -> null
        }
    }

    private fun render(name: String, body: @Composable () -> Unit) {
        compose.setContent {
            val lookups = SchemaFixtures.lookups()
            val env = BlockEnv(
                content = content,
                lookups = lookups,
                event = shown,
                locale = LocalConfiguration.current.locales[0],
                zone = ZoneId.of(shown.timeZone),
                moment = Moment.During,
                now = { SchemaFixtures.now },
                live = false,
                loadImages = false,
                playVideo = false,
                drawMaps = false,
                editions = listOf(EditionScope(PAST, pastEvent, past, Lookups.loadEdition(past, SchemaFixtures.now, lookups))),
            )
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    Surface(Modifier.fillMaxSize().testTag("golden"), color = MaterialTheme.colorScheme.background) { body() }
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/editions/$name.png", roborazziOptions = goldenOptions)
    }

    private val blocks = OpenodeonJson.decodeFromString(
        LenientBlockListSerializer,
        """
        [
          {"id":"then","type":"lineup@1","variant":"list","props":{"heading":"Who played in 2025","query":{"source":"participants","edition":"$PAST"}}},
          {"id":"when","type":"schedule@1","variant":"list","props":{"heading":"The 2025 programme","query":{"source":"sessions","sort":"start","edition":"$PAST"}}},
          {"id":"now","type":"lineup@1","variant":"list","props":{"heading":"This year","query":{"source":"participants","sort":"rank","limit":2}}},
          {"id":"lost","type":"lineup@1","props":{"heading":"Never shown","query":{"source":"participants","edition":"0e000000-0000-4000-8000-000000002000"}}}
        ]
        """.trimIndent(),
    )

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun blocks() = render("blocks-en") {
        Column(Modifier.padding(vertical = 16.dp)) { blocks.indices.forEach { BlockRegistry.Spaced(blocks, it) } }
    }

    @Test
    @Config(qualifiers = "en-w411dp-h891dp-xhdpi")
    fun detail() = render("detail-en") {
        InItemEdition("participants", OLD_BAND, PaddingValues()) { ParticipantDetail(OLD_BAND, PaddingValues()) }
    }
}
