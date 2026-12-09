package com.openodeon.app

import android.app.Application
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.ProcessLifecycleOwner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.content.ContentSource
import com.openodeon.app.content.decodeEach
import com.openodeon.app.insights.Insights
import com.openodeon.app.insights.LocalInsights
import com.openodeon.app.insights.ScreenView
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Navigator
import com.openodeon.app.navigation.Route
import com.openodeon.app.navigation.Tab
import com.openodeon.app.promos.ListLayout
import com.openodeon.app.promos.LocalPromoSeed
import com.openodeon.app.promos.PromoDrawn
import com.openodeon.app.promos.PromoScope
import com.openodeon.app.promos.PromoSlotOf
import com.openodeon.app.promos.PromoSlots
import com.openodeon.app.sync.ContentBundle
import com.openodeon.app.sync.OfflineStore
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.update.KillSwitches
import com.openodeon.core.PromoDetailSlot
import com.openodeon.core.PromoDraw
import com.openodeon.core.PromoListSlot
import com.openodeon.core.PromoRequest
import com.openodeon.core.drawPromos
import com.openodeon.generated.AppIcon
import com.openodeon.generated.Block
import com.openodeon.generated.BlockSerializer
import com.openodeon.generated.LineupBlock
import com.openodeon.generated.LineupProps
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.PromoBlock
import com.openodeon.generated.PromoProps
import com.openodeon.generated.PromoSlot
import com.openodeon.generated.DataQuery
import com.openodeon.generated.DataQueryFilter
import com.openodeon.generated.QuerySource
import com.openodeon.generated.QueryWhen
import com.openodeon.generated.ScheduleBlock
import com.openodeon.generated.ScheduleProps
import coil3.asImage
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.ByteArrayInputStream
import java.io.File
import java.time.Instant
import java.util.Collections

/**
 * Promos on Android: the shared vectors through the Kotlin bindings, the requests each screen
 * makes (one call, reading order, the rows a list shows), the seed's lifetime, where a list puts
 * them, the date window with a fixed clock, the feeds, the switches, the link kinds, the label,
 * and the counts an impression and a tap record.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class, qualifiers = "en-w411dp-h3000dp")
class PromoTest {
    @get:Rule val compose = createComposeRule()

    /** A promo on screen, read by its image's alt text: the fixture's, or [promoJson]'s. */
    private val aPromo = hasContentDescription("Brasserie du Coin logo") or hasContentDescription("Alt ", substring = true)

    // ------------------------------------------------------------------ the vectors

    private val vectors: JsonObject by lazy {
        val file = File(Fixtures.bundleDir, "../../../packages/schema/vectors/promos.json")
        OpenodeonJson.parseToJsonElement(file.readText()).jsonObject
    }

    private fun listSlot(s: String) = when (s) {
        "lineup" -> PromoListSlot.LINEUP
        "schedule" -> PromoListSlot.SCHEDULE
        "search" -> PromoListSlot.SEARCH
        "favorites" -> PromoListSlot.FAVORITES
        else -> PromoListSlot.PLACES
    }

    private fun detailSlot(s: String) = when (s) {
        "participant" -> PromoDetailSlot.PARTICIPANT
        "session" -> PromoDetailSlot.SESSION
        "activity" -> PromoDetailSlot.ACTIVITY
        else -> PromoDetailSlot.PLACE
    }

    /** A vector's request as the record the app builds. */
    private fun request(v: JsonObject): PromoRequest {
        val slot = v["slot"]!!.jsonPrimitive.content
        return when (slot) {
            "block" -> PromoRequest.Block(v["promoIds"]?.jsonArray?.map { it.jsonPrimitive.content })
            "more" -> PromoRequest.Screen(com.openodeon.core.PromoScreenSlot.MORE)
            "lineup", "schedule", "places", "search", "favorites" -> v["rows"]?.let { PromoRequest.Rows(listSlot(slot), it.jsonPrimitive.long.toUInt()) }
                ?: PromoRequest.Groups(listSlot(slot), v["groups"]!!.jsonArray.map { it.jsonPrimitive.long.toUInt() })
            else -> PromoRequest.Detail(detailSlot(slot), v["targetId"]!!.jsonPrimitive.content)
        }
    }

    private fun ms(instant: String) = Instant.parse(instant).toEpochMilli()

    @Test
    fun theDrawsHoldTheSharedVectors() {
        val draws = vectors["draws"]!!.jsonArray.map { it.jsonObject }
        for (c in draws) {
            val name = c["name"]!!.jsonPrimitive.content
            val got = drawPromos(
                c["items"]!!.toString(),
                c["slots"]!!.jsonArray.map { request(it.jsonObject) },
                ms(c["now"]!!.jsonPrimitive.content),
                c["seed"]!!.jsonPrimitive.long.toUInt(),
            )
            val expected = c["expected"]!!.jsonObject
            val want = expected["slots"]!!.jsonArray.map { s ->
                s.jsonArray.map { it.jsonObject["before"]!!.jsonPrimitive.long.toUInt() to it.jsonObject["promoId"]!!.jsonPrimitive.content }
            }
            assertEquals(name, want, got.slots.map { s -> s.map { it.before to it.promoId } })
            assertEquals(name, expected["nextChange"]?.jsonPrimitive?.content?.let(::ms), got.nextChangeMs)
        }
        assertTrue(draws.size > 40)
        // The frequencies: one slot drawn once with each seed shows each promo its share of times.
        for (f in vectors["frequencies"]!!.jsonArray.map { it.jsonObject }) {
            val items = f["items"]!!.toString()
            val slot = request(f["slot"]!!.jsonObject)
            val now = ms(f["now"]!!.jsonPrimitive.content)
            val counts = (0 until f["seeds"]!!.jsonPrimitive.long.toInt()).mapNotNull { seed ->
                drawPromos(items, listOf(slot), now, seed.toUInt()).slots[0].firstOrNull()?.promoId
            }.groupingBy { it }.eachCount()
            assertEquals(f["name"]!!.jsonPrimitive.content, f["expected"]!!.jsonObject.mapValues { it.value.jsonPrimitive.long.toInt() }, counts)
        }
    }

    // ------------------------------------------------------------------ requests

    private fun lineup(id: String, search: Boolean = false, groupBy: String? = null, variant: String? = "directory") =
        LineupBlock(id, variant = variant, props = LineupProps(query = DataQuery(source = QuerySource.Participants), search = search, groupByTagKind = groupBy))

    private fun promoBlock(id: String, ids: List<String>? = null, moments: List<Moment>? = null) = PromoBlock(id, props = PromoProps(ids), moments = moments)

    private fun fixtureBlock(name: String, type: String): Block =
        OpenodeonJson.decodeFromJsonElement(BlockSerializer, SchemaFixtures.blocks.first { it.first == name && it.second == type }.third)

    @Test
    fun aScreensSlotsAreItsBlocksAndListsInReadingOrder() {
        val env = BlockEnv(moment = Moment.During)
        val blocks = listOf(promoBlock("p1", listOf("a")), lineup("l1"), promoBlock("p2"), lineup("l2"), fixtureBlock("by-day", "schedule@1"), fixtureBlock("default", "places@1"), promoBlock("p3"))
        assertEquals(
            listOf(
                PromoSlotOf("p1", PromoRequest.Block(listOf("a"))),
                PromoSlotOf("l1", PromoRequest.Rows(PromoListSlot.LINEUP, 0u)),
                PromoSlotOf("p2", PromoRequest.Block(null)),
                PromoSlotOf("l2", PromoRequest.Rows(PromoListSlot.LINEUP, 0u)),
                PromoSlotOf("fx-schedule-by-day", PromoRequest.Rows(PromoListSlot.SCHEDULE, 0u)),
                PromoSlotOf("fx-places-default", PromoRequest.Rows(PromoListSlot.PLACES, 0u)),
                PromoSlotOf("p3", PromoRequest.Block(null)),
            ),
            PromoSlots.of(blocks, env),
        )
        // A block that does not render now is no slot: another moment, a switched-off block, an id twice.
        val hidden = listOf(promoBlock("p1", moments = listOf(Moment.After)), promoBlock("p2"), promoBlock("p2"), lineup("l1"))
        assertEquals(listOf("p2", "l1"), PromoSlots.of(hidden, env).map { it.key })
        assertEquals(listOf("l1"), PromoSlots.of(hidden, env.copy(killSwitches = KillSwitches(setOf("block:promo@1")))).map { it.key })
        assertEquals(listOf(PromoSlotOf(PromoSlots.DETAIL, PromoRequest.Detail(PromoDetailSlot.SESSION, "s1"))), PromoSlots.detail(PromoDetailSlot.SESSION, "s1"))
        assertEquals(PromoSlot.Session, PromoSlots.slotOf(PromoRequest.Detail(PromoDetailSlot.SESSION, "s1")))
        assertEquals(PromoSlot.Places, PromoSlots.slotOf(PromoRequest.Groups(PromoListSlot.PLACES, listOf(1u))))
    }

    @Test
    fun aListThatShowsAFewOfItsItemsHoldsNoSlot() {
        val env = BlockEnv(moment = Moment.During)
        val preview = LineupBlock("preview", variant = "grid", props = LineupProps(query = DataQuery(source = QuerySource.Participants, limit = 6)))
        fun sessions(id: String, `when`: QueryWhen?, limit: Int? = null) =
            ScheduleBlock(id, props = ScheduleProps(query = DataQuery(source = QuerySource.Sessions, filter = DataQueryFilter(`when` = `when`), limit = limit)))
        val blocks = listOf(preview, sessions("now", QueryWhen.Now), sessions("next", QueryWhen.Next, 5), sessions("today", QueryWhen.Today), lineup("whole"))
        assertEquals(listOf("today", "whole"), PromoSlots.of(blocks, env).map { it.key })
        assertTrue(PromoSlots.isPreview(DataQuery(source = QuerySource.Places, limit = 0)))
        assertFalse(PromoSlots.isPreview(DataQuery(source = QuerySource.Sessions, filter = DataQueryFilter(`when` = QueryWhen.Upcoming))))
    }

    @Test
    fun aListIsRowsOrGroupsAndAPromoNeverGoesInsideAGroup() {
        assertEquals(PromoRequest.Rows(PromoListSlot.LINEUP, 30u), ListLayout.rows(30).request(PromoListSlot.LINEUP))
        assertEquals(PromoRequest.Rows(PromoListSlot.LINEUP, 0u), ListLayout.rows(0).request(PromoListSlot.LINEUP))
        // A group without rows is no entry: the core would skip it.
        assertEquals(PromoRequest.Groups(PromoListSlot.SCHEDULE, listOf(4u, 9u)), ListLayout.groups(listOf(4, 0, 9)).request(PromoListSlot.SCHEDULE))
        // A run before a group (a day's timed sessions, then those without a time): each row of the run is an entry.
        val mixed = ListLayout(listOf(ListLayout.Run(3), ListLayout.Group(5)))
        assertEquals(PromoRequest.Groups(PromoListSlot.SCHEDULE, listOf(1u, 1u, 1u, 5u)), mixed.request(PromoListSlot.SCHEDULE))
        assertEquals(ListLayout.Anchor(0, 2), mixed.anchor(2))
        assertEquals(ListLayout.Anchor(1, 0), mixed.anchor(3))
        assertNull(mixed.anchor(4))
        // A group without rows has no entry; the anchors name the parts as the list draws them.
        val groups = ListLayout.groups(listOf(0, 13, 13))
        assertEquals(ListLayout.Anchor(1, 0), groups.anchor(0))
        assertEquals(ListLayout.Anchor(2, 0), groups.anchor(1))
        // Runs without a group: one list of rows, counted across them.
        val runs = ListLayout(listOf(ListLayout.Run(2), ListLayout.Run(3)))
        assertEquals(PromoRequest.Rows(PromoListSlot.PLACES, 5u), runs.request(PromoListSlot.PLACES))
        assertEquals(ListLayout.Anchor(1, 1), runs.anchor(3))
    }

    @Test
    fun theScheduleAndTheLineupDescribeTheirListsAsTheyShowThem() {
        val env = BlockEnv(content = SchemaFixtures.content(), lookups = SchemaFixtures.lookups(), event = SchemaFixtures.event, now = { SchemaFixtures.now }, zone = java.time.ZoneId.of("Europe/Paris"))
        val formats = com.openodeon.app.blocks.Formats.of(env)
        val sessions = SchemaFixtures.feeds["sessions"]!!.decodeEach(com.openodeon.app.content.ItemTypes.sessions)
        val byDay = fixtureBlock("by-day", "schedule@1") as com.openodeon.generated.ScheduleBlock
        val data = com.openodeon.app.blocks.ScheduleModel.data(byDay, false, sessions, null, emptyList(), false, com.openodeon.app.blocks.ScheduleMode.List, env, formats)
        val groups = com.openodeon.app.blocks.ScheduleModel.group(data.shown, byDay.props.groupBy, formats, { null }, "")
        assertEquals(ListLayout.groups(groups.map { it.sessions.size }), com.openodeon.app.blocks.ScheduleModel.layout(byDay, data, formats, grid = false))
        // A timetable's grid takes none; read as a list, a day's rows then those without a time.
        val timetable = fixtureBlock("timetable", "schedule@1") as com.openodeon.generated.ScheduleBlock
        val day = com.openodeon.app.blocks.ScheduleModel.data(timetable, false, sessions, null, emptyList(), false, com.openodeon.app.blocks.ScheduleMode.List, env, formats)
        assertEquals(ListLayout.rows(0), com.openodeon.app.blocks.ScheduleModel.layout(timetable, day, formats, grid = true))
        val timed = day.shown.count { formats.parse(it.startsAt) != null }
        assertEquals(ListLayout(listOf(ListLayout.Run(timed), ListLayout.Group(day.shown.size - timed))), com.openodeon.app.blocks.ScheduleModel.layout(timetable, day, formats, grid = false))
        // Filtered to nothing: no rows, so no promo.
        val none = com.openodeon.app.blocks.ScheduleModel.data(byDay, false, sessions, null, emptyList(), true, com.openodeon.app.blocks.ScheduleMode.List, env.copy(favoriteSet = com.openodeon.app.blocks.FavoriteSet()), formats)
        assertEquals(ListLayout.rows(0), com.openodeon.app.blocks.ScheduleModel.layout(byDay, none, formats, grid = false))
        // The lineup: a directory's rows, a grid's lines (headliners one each), a poster wall never cut.
        val people = SchemaFixtures.lookups().participants.values.toList()
        val rows = com.openodeon.app.blocks.LineupModel.gridRows(people, 2)
        assertEquals(ListLayout(listOf(ListLayout.Lines(rows.map { it.people.size }))), com.openodeon.app.blocks.LineupModel.layout(listOf(null to people), null, listOf(rows)))
        assertEquals(ListLayout.groups(listOf(people.size)), com.openodeon.app.blocks.LineupModel.layout(listOf(null to people), "list", null))
        assertEquals(ListLayout.groups(listOf(1, 2)), com.openodeon.app.blocks.LineupModel.layout(listOf("A" to people.take(1), "B" to people.drop(1).take(2)), "directory", null))
        val entries = com.openodeon.app.blocks.ScheduleModel.entries(byDay, data, formats, { null }, "", "")
        assertEquals(entries, com.openodeon.app.blocks.ScheduleModel.withPromos(entries, ListLayout.rows(0), com.openodeon.app.promos.PlacedPromos.NONE))
    }

    private fun act(n: Int, rank: Int? = null) =
        com.openodeon.generated.ParticipantUpsert("p$n", com.openodeon.generated.ParticipantKind.Person, "Act $n", schemaVersion = 1, position = n, rank = rank, updatedAt = "2027-01-01T00:00:00Z")

    private fun place(n: Int, kind: com.openodeon.generated.PlaceKind = com.openodeon.generated.PlaceKind.Stage) =
        com.openodeon.generated.PlaceUpsert("pl$n", kind, name = "Place $n", schemaVersion = 1, position = n, updatedAt = "2027-01-01T00:00:00Z")

    @Test
    fun aGridCountsItsCardsSoItsPromosFollowTheCardsNotTheLines() {
        val items = JsonArray((1..3).map { n -> promoJson("9b0a0000-0000-4000-8000-00000000000$n", "lineup", "places") }).toString()
        fun drawn(request: PromoRequest) = drawPromos(items, listOf(request), 0, 5u).slots[0]
        // The card each promo goes before, from what the core was asked.
        fun cards(request: PromoRequest): List<Int> {
            val shown = drawn(request).map { it.before.toInt() }
            if (request !is PromoRequest.Groups) return shown
            val starts = request.groupRows.runningFold(0) { at, n -> at + n.toInt() }
            return shown.map { starts[it] }
        }
        val acts = (1..72).map { act(it) }
        val places = (1..72).map { place(it) }
        // 72 cards take the six promos of 72 rows, as on the website and iOS, when the columns
        // divide 12; otherwise as many as fit between lines 12 cards apart (packages/schema/vectors/promos.json).
        // A line counted as one row would give one.
        val expected = mapOf(1 to 6, 2 to 6, 3 to 6, 4 to 6, 5 to 5, 6 to 6, 7 to 6)
        for ((columns, count) in expected) {
            val lines = com.openodeon.app.blocks.LineupModel.gridRows(acts, columns)
            val layout = com.openodeon.app.blocks.LineupModel.layout(listOf(null to acts), null, listOf(lines))
            val placesLayout = com.openodeon.app.blocks.PlacesModel.layout(listOf(null to places), grid = true, columns = columns)
            for (request in listOf(layout.request(PromoListSlot.LINEUP), placesLayout.request(PromoListSlot.PLACES))) {
                val at = cards(request)
                assertEquals("$columns columns", count, at.size)
                // The first above the first card, each before a line and 12 cards or more after the one before.
                assertEquals("$columns columns", 0, at.first())
                assertTrue("$columns columns: $at", at.all { it % columns == 0 })
                assertTrue("$columns columns: $at", at.zipWithNext().all { (a, b) -> b - a >= 12 })
            }
            assertTrue(drawn(layout.request(PromoListSlot.LINEUP)).all { layout.anchor(it.before.toInt()) != null })
        }
        // A line holds its cards; a headliner is a line of its own, ahead of the others.
        val headlined = listOf(act(1, rank = 1), act(2, rank = 1)) + (3..7).map { act(it) }
        val lines = com.openodeon.app.blocks.LineupModel.gridRows(headlined, 2)
        assertEquals(
            PromoRequest.Groups(PromoListSlot.LINEUP, listOf(1u, 1u, 2u, 2u, 1u)),
            com.openodeon.app.blocks.LineupModel.layout(listOf(null to headlined), null, listOf(lines)).request(PromoListSlot.LINEUP),
        )
        // One column: every line is one card, a list of rows.
        assertEquals(
            PromoRequest.Rows(PromoListSlot.LINEUP, 7u),
            com.openodeon.app.blocks.LineupModel.layout(listOf(null to headlined), null, listOf(com.openodeon.app.blocks.LineupModel.gridRows(headlined, 1))).request(PromoListSlot.LINEUP),
        )
        // Under headings a group counts its cards, not its lines.
        val tagged = listOf("A" to acts.take(30), "B" to acts.drop(30))
        val taggedLines = tagged.map { com.openodeon.app.blocks.LineupModel.gridRows(it.second, 3) }
        assertEquals(
            PromoRequest.Groups(PromoListSlot.LINEUP, listOf(30u, 42u)),
            com.openodeon.app.blocks.LineupModel.layout(tagged, null, taggedLines).request(PromoListSlot.LINEUP),
        )
        val kinds = listOf(com.openodeon.generated.PlaceKind.Venue to (1..5).map { place(it) }, com.openodeon.generated.PlaceKind.Stage to (6..9).map { place(it) })
        assertEquals(PromoRequest.Groups(PromoListSlot.PLACES, listOf(5u, 4u)), com.openodeon.app.blocks.PlacesModel.layout(kinds, grid = true, columns = 2).request(PromoListSlot.PLACES))
        // A poster wall of one name is one row.
        assertEquals(PromoRequest.Rows(PromoListSlot.LINEUP, 1u), com.openodeon.app.blocks.LineupModel.layout(listOf(null to acts.take(1)), "list", null).request(PromoListSlot.LINEUP))
    }

    /** Fixture content whose draws are recorded, as the store would be asked. */
    private class Recording(private val base: ContentSource = SchemaFixtures.content()) : ContentSource by base {
        val draws: MutableList<Triple<List<PromoRequest>, Long, UInt>> = Collections.synchronizedList(mutableListOf())

        override fun drawPromos(slots: List<PromoRequest>, nowMs: Long, seed: UInt): PromoDraw {
            draws.add(Triple(slots, nowMs, seed))
            return base.drawPromos(slots, nowMs, seed)
        }
    }

    private fun env(content: ContentSource, kill: Set<String> = emptySet(), now: Instant = SchemaFixtures.now, onOpen: (Destination) -> Unit = {}) = BlockEnv(
        content = content,
        lookups = SchemaFixtures.lookups(),
        event = SchemaFixtures.event,
        zone = java.time.ZoneId.of("Europe/Paris"),
        moment = Moment.During,
        now = { now },
        live = false,
        loadImages = false,
        drawMaps = false,
        killSwitches = KillSwitches(kill),
        onOpen = onOpen,
        formsUrl = SchemaFixtures.FORMS_URL,
    )

    /** What [show] puts on screen; each call composes it anew, a new showing of a screen. */
    private data class Scene(val env: BlockEnv, val blocks: List<Block>, val seed: UInt, val insights: Insights?, val view: ScreenView, val n: Int)

    private var scene by mutableStateOf<Scene?>(null)

    private fun show(env: BlockEnv, blocks: List<Block>, seed: UInt = 7u, insights: Insights? = null, view: ScreenView = ScreenView()) {
        val first = scene == null
        scene = Scene(env, blocks, seed, insights, view, (scene?.n ?: 0) + 1)
        if (first) {
            compose.setContent {
                val s = scene ?: return@setContent
                key(s.n) {
                    OpenodeonTheme(theme = null, animatorScale = 0f) {
                        CompositionLocalProvider(LocalBlockEnv provides s.env, LocalPromoSeed provides s.seed, LocalInsights provides s.insights, com.openodeon.app.insights.LocalScreenView provides s.view) {
                            PromoScope(PromoSlots.of(s.blocks, s.env)) {
                                Column(Modifier.verticalScroll(rememberScrollState())) { s.blocks.forEach { BlockRegistry.Render(it) } }
                            }
                        }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun aScreenDrawsEverySlotInOneCallAndAListReportsTheRowsItShows() {
        val content = Recording()
        val blocks = listOf(promoBlock("p1"), lineup("l1", search = true), promoBlock("p2"))
        show(env(content), blocks)
        val people = SchemaFixtures.feeds["participants"]!!.size.toUInt()
        // Every slot in one call, in reading order, with the showing's seed; the list with its rows.
        val (slots, now, seed) = content.draws.last()
        assertEquals(listOf(PromoRequest.Block(null), PromoRequest.Rows(PromoListSlot.LINEUP, people), PromoRequest.Block(null)), slots)
        assertEquals(SchemaFixtures.now.toEpochMilli(), now)
        assertEquals(7u, seed)
        assertTrue(content.draws.all { it.first.size == 3 && it.third == 7u })
        // The fixture promo is in the block slot and the lineup's: on the first block, above the list, and on the second block (no other candidate).
        assertEquals(3, compose.onAllNodes(aPromo).fetchSemanticsNodes().size)
        // Searching changes the rows the request describes; nothing left, no promo in the list.
        compose.onNode(hasSetTextAction()).performScrollTo().performTextInput("zzz")
        compose.waitForIdle()
        assertEquals(PromoRequest.Rows(PromoListSlot.LINEUP, 0u), content.draws.last().first[1])
        assertEquals(2, compose.onAllNodes(aPromo).fetchSemanticsNodes().size)
    }

    @Test
    fun aScreenAsksForEverySlotInTheSameOrderWhateverItsListsShow() {
        val content = Recording()
        val blocks = listOf(lineup("l1", search = true, variant = null), fixtureBlock("default", "places@1"), fixtureBlock("timetable", "schedule@1"), promoBlock("p1"))
        val env = env(content)
        var width by mutableStateOf(380.dp)
        compose.setContent {
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env, LocalPromoSeed provides 3u) {
                    PromoScope(PromoSlots.of(blocks, env)) {
                        Column(Modifier.width(width).verticalScroll(rememberScrollState())) { blocks.forEach { BlockRegistry.Render(it) } }
                    }
                }
            }
        }
        compose.waitForIdle()
        val people = SchemaFixtures.feeds["participants"]!!.size.toUInt()
        fun rows(r: PromoRequest) = when (r) {
            is PromoRequest.Rows -> r.rows
            is PromoRequest.Groups -> r.groupRows.sum()
            else -> null
        }
        assertEquals(people, rows(content.draws.last().first[0]))
        // A tablet's width: more columns, the same participants.
        width = 900.dp
        compose.waitForIdle()
        assertEquals(people, rows(content.draws.last().first[0]))
        // The timetable read as a list and back to its grid.
        compose.onNodeWithContentDescription("List view").performScrollTo().performClick()
        compose.waitForIdle()
        val asList = content.draws.last().first[2]
        compose.onNodeWithContentDescription("Timetable view").performScrollTo().performClick()
        compose.waitForIdle()
        assertTrue(rows(asList)!! > 0u)
        assertEquals(PromoRequest.Rows(PromoListSlot.SCHEDULE, 0u), content.draws.last().first[2])
        // A search that leaves nobody: the lineup still asks, for no row.
        compose.onNode(hasSetTextAction()).performScrollTo().performTextInput("zzz")
        compose.waitForIdle()
        assertEquals(PromoRequest.Rows(PromoListSlot.LINEUP, 0u), content.draws.last().first[0])
        // Every draw of this showing: the same slots in the same order, so each keeps its stream.
        val order = listOf(PromoSlot.Lineup, PromoSlot.Places, PromoSlot.Schedule, PromoSlot.Block)
        assertTrue(content.draws.size > 3)
        for ((slots, _, seed) in content.draws) {
            assertEquals(order, slots.map(PromoSlots::slotOf))
            assertEquals(3u, seed)
        }
    }

    private val past = "0e000000-0000-4000-8000-000000002025"

    /** [env] listing another edition, [past], whose content is [content]; [located] is held in it. */
    private fun withPast(env: BlockEnv, content: ContentSource, located: String? = null): BlockEnv {
        val event = SchemaFixtures.event.copy(editionId = past, editionName = "Fest 2025")
        val base = env.content
        val finding = object : ContentSource by base {
            override fun locate(feed: String, id: String) = if (id == located) com.openodeon.app.content.Located(past) else base.locate(feed, id)
        }
        return env.copy(content = finding, editions = listOf(com.openodeon.app.blocks.EditionScope(past, event, content, SchemaFixtures.lookups())))
    }

    @Test
    fun aListOfAnotherEditionIsNoSlot() {
        val env = withPast(env(SchemaFixtures.content()), SchemaFixtures.content())
        val then = LineupBlock("then", props = LineupProps(query = DataQuery(source = QuerySource.Participants, edition = past)))
        val now = LineupBlock("now", props = LineupProps(query = DataQuery(source = QuerySource.Participants, edition = SchemaFixtures.event.editionId)))
        // The block renders (the edition is listed), and takes no promo of this edition.
        assertEquals(listOf("then", "now"), BlockRegistry.visible(listOf(then, now), env).map { it.id })
        assertEquals(listOf("now"), PromoSlots.of(listOf(then, now), env).map { it.key })
    }

    @Test
    fun theScreenOfAnItemOfAnotherEditionShowsNoPromo() {
        val place = "91ace000-0000-4000-8000-000000000001"
        val theirs = Recording()
        val ours = Recording()
        val env = withPast(env(ours), theirs, located = place)
        compose.setContent {
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    com.openodeon.app.ui.ItemScreen("places", place, PromoDetailSlot.PLACE, androidx.compose.foundation.layout.PaddingValues()) {
                        com.openodeon.app.ui.PlaceDetail(place, androidx.compose.foundation.layout.PaddingValues())
                    }
                }
            }
        }
        compose.waitForIdle()
        compose.onNode(aPromo).assertDoesNotExist()
        assertTrue(ours.draws.isEmpty())
        assertTrue(theirs.draws.isEmpty())
    }

    @Test
    fun aDetailScreenDrawsItsItemAndATargetedPromoShowsOnItsTargetsOnly() {
        val content = Recording()
        val place = "91ace000-0000-4000-8000-000000000001"
        val shown = PromoDrawn.read(content, PromoSlots.detail(PromoDetailSlot.PLACE, place), SchemaFixtures.now.toEpochMilli(), 1u)
        assertEquals(listOf("9b0a0000-0000-4000-8000-000000000001"), shown.shown[PromoSlots.DETAIL]!!.map { it.promoId })
        assertEquals("Brasserie du Coin logo", shown.items.values.single().image.alt)
        val other = PromoDrawn.read(content, PromoSlots.detail(PromoDetailSlot.PLACE, "91ace000-0000-4000-8000-000000000002"), SchemaFixtures.now.toEpochMilli(), 1u)
        assertTrue(other.shown[PromoSlots.DETAIL]!!.isEmpty())
        assertTrue(other.items.isEmpty())
    }

    // ------------------------------------------------------------------ the date window

    /** One promo in the block slot from 12:00 to 13:00 on the fixture's Saturday. */
    private fun dated() = JsonArray(
        listOf(
            JsonObject(
                SchemaFixtures.feeds["promos"]!!.first().jsonObject +
                    mapOf("startsAt" to JsonPrimitive("2027-07-10T12:00:00Z"), "endsAt" to JsonPrimitive("2027-07-10T13:00:00Z")),
            ),
        ),
    )

    @Test
    fun aPromoStartsAndStopsOnTimeAndTheDrawSaysWhenToLookAgain() {
        val content = SchemaFixtures.content(mapOf()).let { base ->
            object : ContentSource by base {
                override fun drawPromos(slots: List<PromoRequest>, nowMs: Long, seed: UInt) = drawPromos(dated().toString(), slots, nowMs, seed)
                override fun promos(ids: List<String>) = dated().filter { it.jsonObject["id"]!!.jsonPrimitive.content in ids }
            }
        }
        val slots = listOf(PromoSlotOf("b", PromoRequest.Block(null)))
        fun at(t: String) = PromoDrawn.read(content, slots, ms(t), 3u)
        val before = at("2027-07-10T11:59:59Z")
        assertTrue(before.shown["b"]!!.isEmpty())
        assertEquals(ms("2027-07-10T12:00:00Z"), before.nextChangeMs)
        assertEquals(1_000L, PromoDrawn.waitMs(before.nextChangeMs, ms("2027-07-10T11:59:59Z")))
        val during = at("2027-07-10T12:00:00Z")
        assertEquals(1, during.shown["b"]!!.size)
        assertEquals(ms("2027-07-10T13:00:00Z"), during.nextChangeMs)
        val after = at("2027-07-10T13:00:00Z")
        assertTrue(after.shown["b"]!!.isEmpty())
        assertNull(after.nextChangeMs)
        assertNull(PromoDrawn.waitMs(after.nextChangeMs, 0))
        // A late timer draws at once.
        assertEquals(0L, PromoDrawn.waitMs(10, 20))
        // On screen, with the fixed clock: before the window nothing, inside it the promo.
        show(env(content, now = Instant.parse("2027-07-10T11:30:00Z")), listOf(promoBlock("b")))
        compose.onNode(aPromo).assertDoesNotExist()
        show(env(content, now = Instant.parse("2027-07-10T12:30:00Z")), listOf(promoBlock("b")))
        compose.onNode(aPromo).assertExists()
    }

    // ------------------------------------------------------------------ the seed

    @Test
    fun theSeedIsNewWhenTheScreenComesBackAndKeptThroughARotation() {
        val tabs = listOf(Tab("home", "Home", AppIcon.Home, Route.Screen("home")), Tab("lineup", "Lineup", AppIcon.Music, Route.Screen("lineup")))
        val nav = Navigator(tabs, 0)
        val start = nav.showing
        nav.push(Route.Participant("p1"))
        assertEquals(start + 1, nav.showing)
        // Pushing the route already in front shows nothing new.
        nav.push(Route.Participant("p1"))
        assertEquals(start + 1, nav.showing)
        nav.pop()
        assertEquals(start + 2, nav.showing)
        nav.selectTab(1)
        nav.selectTab(0)
        assertEquals(start + 4, nav.showing)
        // At the root, selecting the tab again pops nothing: the same showing.
        nav.selectTab(0)
        assertEquals(start + 4, nav.showing)
        // A rotation restores the navigator: the same showing, so the same seed.
        assertEquals(nav.showing, Navigator.restore(tabs, 0, nav.save()).showing)
        // The draw is the seed's: the same seed, the same promos; a sync that changes a list draws its slot only again.
        val items = JsonArray((1..3).map { n -> promoJson("9b0a0000-0000-4000-8000-00000000000$n", "block", "lineup") }).toString()
        val one = drawPromos(items, listOf(PromoRequest.Block(null), PromoRequest.Rows(PromoListSlot.LINEUP, 30u)), 0, 11u)
        val synced = drawPromos(items, listOf(PromoRequest.Block(null), PromoRequest.Rows(PromoListSlot.LINEUP, 50u)), 0, 11u)
        assertEquals(one.slots[0], synced.slots[0])
        assertEquals(one.slots[0], drawPromos(items, listOf(PromoRequest.Block(null), PromoRequest.Rows(PromoListSlot.LINEUP, 30u)), 0, 11u).slots[0])
    }

    private fun promoJson(id: String, vararg slots: String) = JsonObject(
        mapOf(
            "id" to JsonPrimitive(id),
            "image" to JsonObject(mapOf("id" to JsonPrimitive("m"), "width" to JsonPrimitive(1200), "height" to JsonPrimitive(360), "alt" to JsonPrimitive("Alt $id"))),
            "placements" to JsonArray(slots.map { JsonObject(mapOf("slot" to JsonPrimitive(it))) }),
        ),
    )

    // ------------------------------------------------------------------ switches and feeds

    @Test
    fun theSwitchTurnsTheBlockOff() {
        val blocks = listOf(promoBlock("p1"), lineup("l1"))
        val content = Recording()
        show(env(content, kill = setOf("block:promo@1")), blocks)
        // The block is gone; the list keeps its promo.
        assertEquals(1, compose.onAllNodes(aPromo).fetchSemanticsNodes().size)
        assertTrue(content.draws.all { it.first.size == 1 })
    }

    @Test
    fun theLabelIsReadWithTheAltTextAsAButtonOnlyWithALink() {
        show(env(SchemaFixtures.content()), listOf(promoBlock("p1")))
        // One TalkBack stop: the label and the image's description, a button since it has a link.
        val node = compose.onNode(aPromo and SemanticsMatcher.keyIsDefined(SemanticsActions.OnClick))
        node.assertExists()
        val config = node.fetchSemanticsNode().config
        assertEquals(Role.Button, config[SemanticsProperties.Role])
        assertEquals(listOf("Brasserie du Coin logo"), config[SemanticsProperties.ContentDescription])
        // Without a link: the same reading, no action and no role.
        val unlinked = JsonArray(listOf(JsonObject(SchemaFixtures.feeds["promos"]!!.first().jsonObject - "link")))
        show(env(withPromos(unlinked)), listOf(promoBlock("p1")))
        val plain = compose.onNode(aPromo).fetchSemanticsNode().config
        assertFalse(SemanticsActions.OnClick in plain)
        assertFalse(SemanticsProperties.Role in plain)
        assertEquals(listOf("Brasserie du Coin logo"), plain[SemanticsProperties.ContentDescription])
    }

    private fun withPromos(items: JsonArray): ContentSource = SchemaFixtures.content().let { base ->
        object : ContentSource by base {
            override fun drawPromos(slots: List<PromoRequest>, nowMs: Long, seed: UInt) = drawPromos(items.toString(), slots, nowMs, seed)
            override fun promos(ids: List<String>) = items.filter { it.jsonObject["id"]!!.jsonPrimitive.content in ids }
        }
    }

    // ------------------------------------------------------------------ links and counts

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @After
    fun tearDown() = scope.cancel()

    /** Insights over a store whose snapshot counts (`app.measurement: always`). */
    private fun counting(): Pair<Insights, OfflineStore> = runBlocking {
        val store = Fixtures.store()
        val bundle = ContentBundle { path ->
            val file = File(Fixtures.bundleDir, path)
            if (!path.endsWith("/snapshot.json")) return@ContentBundle file.inputStream()
            val doc = OpenodeonJson.parseToJsonElement(file.readText()).jsonObject
            val app = JsonObject(doc["app"]!!.jsonObject + ("measurement" to JsonPrimitive("always")))
            ByteArrayInputStream(JsonObject(doc + ("app" to app)).toString().encodeToByteArray())
        }
        AppModel(bundle, store, null, Fixtures.client, scope, { listOf("en") }).start()
        Insights(store, scope) to store
    }

    /** What [store] holds to send, as `metric/kind/id` to its count, once [expected] counts are in. */
    private fun counts(store: OfflineStore, expected: Int): Map<String, Int> = runBlocking {
        val out = sortedMapOf<String, Int>()
        withTimeout(5_000) {
            while (out.values.sum() < expected) {
                val body = store.run { drainStats(System.currentTimeMillis()) }
                if (body == null) {
                    delay(20)
                    continue
                }
                for (hour in OpenodeonJson.parseToJsonElement(body).jsonObject["hours"]!!.jsonArray) {
                    for (c in hour.jsonObject["counts"]!!.jsonArray) {
                        val o = c.jsonObject
                        val key = listOfNotNull(o["m"], o["k"], o["id"]).joinToString("/") { it.jsonPrimitive.content }
                        out[key] = (out[key] ?: 0) + o["n"]!!.jsonPrimitive.content.toInt()
                    }
                }
                store.run { ackStats(body) }
            }
        }
        out
    }

    @Test
    fun aTapOpensTheLinkByItsKindAndCountsAClickForThePromoAndItsSlot() {
        val opened = mutableListOf<Destination>()
        val (insights, store) = counting()
        val base = SchemaFixtures.feeds["promos"]!!.first().jsonObject
        val id = base["id"]!!.jsonPrimitive.content
        val participant = SchemaFixtures.lookups().participants.keys.first()
        val form = SchemaFixtures.feeds["forms"]!!.first().jsonObject["id"]!!.jsonPrimitive.content
        // A web address opens as other web links do (the shell's opener), an item and a form through navigation.
        val links = listOf(
            JsonObject(mapOf("kind" to JsonPrimitive("url"), "url" to JsonPrimitive("https://brasserie.example/festival"))) to Destination.Web("https://brasserie.example/festival"),
            JsonObject(mapOf("kind" to JsonPrimitive("entity"), "entity" to JsonPrimitive("participant"), "id" to JsonPrimitive(participant))) to Destination.Participant(participant),
            JsonObject(mapOf("kind" to JsonPrimitive("form"), "formId" to JsonPrimitive(form))) to Destination.Form(form),
        )
        for ((link, destination) in links) {
            opened.clear()
            show(env(withPromos(JsonArray(listOf(JsonObject(base + ("link" to link))))), onOpen = { opened += it }), listOf(promoBlock("p1")), insights = insights)
            compose.onNode(aPromo).performClick()
            assertEquals(listOf(destination), opened)
        }
        val c = counts(store, 6)
        assertEquals(3, c["click/promo/$id"])
        assertEquals(3, c["click/promo_slot/$id:block"])
        // A link that does not resolve (its form switched off) leaves the promo untappable.
        show(env(withPromos(JsonArray(listOf(JsonObject(base + ("link" to links[2].first))))), kill = setOf("block:form@1")), listOf(promoBlock("p1")))
        assertFalse(SemanticsActions.OnClick in compose.onNode(aPromo).fetchSemanticsNode().config)
    }

    /** Images load at once ([ok]) or fail as they do offline. */
    private fun images(ok: Boolean) {
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<Application>()
        coil3.SingletonImageLoader.setUnsafe(
            coil3.ImageLoader.Builder(context)
                .coroutineContext(Dispatchers.Unconfined)
                .memoryCache(null)
                .diskCache(null)
                .components {
                    add(
                        coil3.intercept.Interceptor { chain ->
                            if (ok) {
                                coil3.request.SuccessResult(android.graphics.drawable.ColorDrawable(android.graphics.Color.RED).asImage(), chain.request)
                            } else {
                                coil3.request.ErrorResult(null, chain.request, java.io.IOException("offline"))
                            }
                        },
                    )
                }
                .build(),
        )
    }

    @Test
    fun anImpressionDoesNotCountForAnImageThatNeverLoaded() {
        images(ok = false)
        val (insights, store) = counting()
        compose.runOnUiThread { (ProcessLifecycleOwner.get().lifecycle as LifecycleRegistry).currentState = Lifecycle.State.RESUMED }
        compose.mainClock.autoAdvance = false
        show(env(SchemaFixtures.content()).copy(loadImages = true), listOf(promoBlock("p1")), insights = insights)
        compose.mainClock.advanceTimeBy(500)
        compose.mainClock.advanceTimeBy(1_500)
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        // The space it kept is on screen, the promo is not: nothing to count.
        compose.onNode(aPromo).assertExists()
        Thread.sleep(300)
        val body = runBlocking { store.run { drainStats(System.currentTimeMillis()) } }
        assertTrue(body.orEmpty(), body == null || "impression" !in body)
    }

    @Test
    fun anImpressionCountsOncePerShowingAndSlotAfterASecondHalfVisible() {
        images(ok = true)
        val (insights, store) = counting()
        val id = SchemaFixtures.feeds["promos"]!!.first().jsonObject["id"]!!.jsonPrimitive.content
        compose.runOnUiThread { (ProcessLifecycleOwner.get().lifecycle as LifecycleRegistry).currentState = Lifecycle.State.RESUMED }
        compose.mainClock.autoAdvance = false
        val view = ScreenView()
        // Two blocks and a list, the same promo in each: the block slot counts once, the lineup once.
        show(env(SchemaFixtures.content()).copy(loadImages = true), listOf(promoBlock("p1"), promoBlock("p2"), lineup("l1")), insights = insights, view = view)
        compose.mainClock.advanceTimeBy(500)
        compose.mainClock.advanceTimeBy(700)
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        val c = counts(store, 4)
        assertEquals(2, c["impression/promo/$id"])
        assertEquals(1, c["impression/promo_slot/$id:block"])
        assertEquals(1, c["impression/promo_slot/$id:lineup"])
        // The same showing again (a rotation keeps it) counts nothing more; another showing counts again.
        assertFalse(view.first("promo:$id:block"))
        val restored = ScreenView.saver.run { androidx.compose.runtime.saveable.SaverScope { true }.save(view) }!!
        assertFalse(ScreenView.saver.restore(restored)!!.first("promo:$id:lineup"))
        assertTrue(ScreenView().first("promo:$id:block"))
    }

    // ------------------------------------------------------------------ the app's own screens

    private val screenPromoId = "9b0a0000-0000-4000-8000-0000000000a1"

    /** One promo in the search, favorites and More slots, and [hits] for every search. */
    private class OwnScreens(private val base: ContentSource, var hits: List<com.openodeon.core.SearchHit> = emptyList()) : ContentSource by base {
        val draws: MutableList<Pair<List<PromoRequest>, UInt>> = Collections.synchronizedList(mutableListOf())

        override fun search(text: String, perCollection: Int) = hits

        override fun drawPromos(slots: List<PromoRequest>, nowMs: Long, seed: UInt): PromoDraw {
            draws.add(slots to seed)
            return base.drawPromos(slots, nowMs, seed)
        }
    }

    private fun ownScreens(): OwnScreens = OwnScreens(withPromos(JsonArray(listOf(promoJson(screenPromoId, "search", "favorites", "more")))))

    private fun hits(collection: String, n: Int) = SchemaFixtures.feeds.getValue(collection).take(n).map { com.openodeon.core.SearchHit(collection, it.jsonObject["id"]!!.jsonPrimitive.content, 1.0, it.toString()) }

    private data class Page(val env: BlockEnv, val seed: UInt, val insights: Insights?, val content: @androidx.compose.runtime.Composable () -> Unit, val n: Int)

    private var shownPage by mutableStateOf<Page?>(null)

    /** [content] as a page of the shell; each call composes it anew, a new showing. */
    private fun page(env: BlockEnv, seed: UInt = 7u, insights: Insights? = null, content: @androidx.compose.runtime.Composable () -> Unit) {
        val first = shownPage == null
        shownPage = Page(env, seed, insights, content, (shownPage?.n ?: 0) + 1)
        if (first) {
            compose.setContent {
                val p = shownPage ?: return@setContent
                key(p.n) {
                    OpenodeonTheme(theme = null, animatorScale = 0f) {
                        CompositionLocalProvider(LocalBlockEnv provides p.env, LocalPromoSeed provides p.seed, LocalInsights provides p.insights) { p.content() }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun topOf(m: SemanticsMatcher) = compose.onNode(m).fetchSemanticsNode().boundsInRoot.top

    private fun top(text: String) = compose.onNodeWithText(text, substring = true).fetchSemanticsNode().boundsInRoot.top

    private fun requests(content: OwnScreens) = content.draws.map { it.first.single() }

    @Test
    fun searchShowsItsPromoAboveItsMessageThenAboveTheFirstSectionWithTheSameSeed() {
        val content = ownScreens()
        page(env(content)) { com.openodeon.app.ui.SearchPage(PaddingValues()) }
        // Nothing typed: the message is the list's one row, the promo above it.
        assertEquals(PromoRequest.Rows(PromoListSlot.SEARCH, 1u), requests(content).last())
        assertTrue(topOf(aPromo) < top("What are you looking for?"))
        // Results: one group per section in order, each counting its rows; the promo above the first heading.
        content.hits = hits("participants", 3) + hits("places", 2)
        compose.onNode(hasSetTextAction()).performTextInput("a")
        compose.waitUntil(5_000) { requests(content).last() is PromoRequest.Groups }
        compose.waitForIdle()
        assertEquals(PromoRequest.Groups(PromoListSlot.SEARCH, listOf(3u, 2u)), requests(content).last())
        assertTrue(topOf(aPromo) < top("People"))
        // Nothing found: the message again. Every draw of the showing took its seed.
        content.hits = emptyList()
        compose.onNode(hasSetTextAction()).performTextInput("zz")
        compose.waitUntil(5_000) { requests(content).last() is PromoRequest.Rows }
        compose.onNode(aPromo).assertExists()
        assertEquals(setOf(7u), content.draws.map { it.second }.toSet())
        // Even one row per section is sections.
        assertEquals(PromoRequest.Groups(PromoListSlot.SEARCH, listOf(1u, 1u)), com.openodeon.app.promos.PromoSlots.messageOrGroups(PromoListSlot.SEARCH, listOf(1, 1)))
    }

    @Test
    fun favoritesShowItsPromoAboveItsMessageOrItsFirstSection() {
        val content = ownScreens()
        page(env(content)) { com.openodeon.app.ui.FavoritesPage(isRoot = true, bottom = PaddingValues()) }
        assertEquals(PromoRequest.Rows(PromoListSlot.FAVORITES, 1u), requests(content).last())
        assertTrue(topOf(aPromo) < top("No favorites yet"))
        // Saved people and places: their sections, in that order, under the promo.
        val lookups = SchemaFixtures.lookups()
        val people = lookups.participants.keys.take(2).map { "participant:$it" }
        val place = "place:" + SchemaFixtures.feeds.getValue("places").first().jsonObject["id"]!!.jsonPrimitive.content
        val saved = ownScreens()
        page(env(saved).copy(favoriteSet = com.openodeon.app.blocks.FavoriteSet((people + place).toSet()))) { com.openodeon.app.ui.FavoritesPage(isRoot = true, bottom = PaddingValues()) }
        assertEquals(PromoRequest.Groups(PromoListSlot.FAVORITES, listOf(2u, 1u)), requests(saved).last())
        assertTrue(topOf(aPromo) < top("People"))
    }

    @Test
    fun moreShowsOnePromoAboveItsFirstRow() {
        val content = ownScreens()
        val entries = listOf(com.openodeon.app.navigation.MoreEntry("info", "Info", AppIcon.Info, "info"))
        page(env(content)) { com.openodeon.app.ui.MorePage(entries, PaddingValues()) }
        assertEquals(listOf(PromoRequest.Screen(com.openodeon.core.PromoScreenSlot.MORE)), requests(content).distinct())
        assertTrue(topOf(aPromo) < top("Info"))
    }

    @Test
    fun aTapOnTheOwnScreensPromosCountsUnderTheirSlots() {
        val (insights, store) = counting()
        val link = JsonObject(mapOf("kind" to JsonPrimitive("url"), "url" to JsonPrimitive("https://brasserie.example")))
        val item = JsonObject(promoJson(screenPromoId, "search", "favorites", "more") + ("link" to link))
        val content = OwnScreens(withPromos(JsonArray(listOf(item))))
        page(env(content), insights = insights) { com.openodeon.app.ui.MorePage(emptyList(), PaddingValues()) }
        compose.onNode(aPromo).performClick()
        page(env(content), insights = insights) { com.openodeon.app.ui.FavoritesPage(isRoot = true, bottom = PaddingValues()) }
        compose.onNode(aPromo).performClick()
        page(env(content), insights = insights) { com.openodeon.app.ui.SearchPage(PaddingValues()) }
        compose.onNode(aPromo).performClick()
        val c = counts(store, 6)
        assertEquals(3, c["click/promo/$screenPromoId"])
        for (slot in listOf("search", "favorites", "more")) assertEquals(slot, 1, c["click/promo_slot/$screenPromoId:$slot"])
    }
}
