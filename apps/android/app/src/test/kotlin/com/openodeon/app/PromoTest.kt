package com.openodeon.app

import android.app.Application
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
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
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.content.ContentSource
import com.openodeon.app.insights.Insights
import com.openodeon.app.insights.LocalInsights
import com.openodeon.app.insights.ScreenView
import com.openodeon.app.navigation.Destination
import com.openodeon.app.promos.LocalPromoSeed
import com.openodeon.app.promos.PromoScope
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
import com.openodeon.generated.Block
import com.openodeon.generated.LineupBlock
import com.openodeon.generated.LineupProps
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.PromoBlock
import com.openodeon.generated.PromoProps
import com.openodeon.generated.DataQuery
import com.openodeon.generated.QuerySource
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

    // ------------------------------------------------------------------ the date window

    // ------------------------------------------------------------------ the seed

    private fun promoJson(id: String, vararg slots: String) = JsonObject(
        mapOf(
            "id" to JsonPrimitive(id),
            "image" to JsonObject(mapOf("id" to JsonPrimitive("m"), "width" to JsonPrimitive(1200), "height" to JsonPrimitive(360), "alt" to JsonPrimitive("Alt $id"))),
            "placements" to JsonArray(slots.map { JsonObject(mapOf("slot" to JsonPrimitive(it))) }),
        ),
    )

    // ------------------------------------------------------------------ switches and feeds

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

    /** One promo in the search, favorites and More slots, and [hits] for every search. */
    private class OwnScreens(private val base: ContentSource, var hits: List<com.openodeon.core.SearchHit> = emptyList()) : ContentSource by base {
        val draws: MutableList<Pair<List<PromoRequest>, UInt>> = Collections.synchronizedList(mutableListOf())

        override fun search(text: String, perCollection: Int) = hits

        override fun drawPromos(slots: List<PromoRequest>, nowMs: Long, seed: UInt): PromoDraw {
            draws.add(slots to seed)
            return base.drawPromos(slots, nowMs, seed)
        }
    }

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

    private fun top(text: String) = compose.onNodeWithText(text, substring = true).fetchSemanticsNode().boundsInRoot.top

    private fun requests(content: OwnScreens) = content.draws.map { it.first.single() }
}
