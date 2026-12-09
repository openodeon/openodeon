package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.EditionScope
import com.openodeon.app.blocks.Formats
import com.openodeon.app.content.ContentSource
import com.openodeon.app.content.Editions
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.Located
import com.openodeon.app.content.Lookups
import com.openodeon.app.content.decodeEach
import com.openodeon.app.navigation.Links
import com.openodeon.app.sync.CoreBridge
import com.openodeon.app.sync.Feeds
import com.openodeon.app.sync.sha256
import com.openodeon.core.SearchHit
import com.openodeon.core.resolveQuery
import com.openodeon.core.syncRequestFeed
import com.openodeon.generated.DataQuery
import com.openodeon.generated.DataQueryFilter
import com.openodeon.generated.LenientBlockListSerializer
import com.openodeon.generated.LinkTarget
import com.openodeon.generated.LinkTargetEntity
import com.openodeon.generated.LinkTargetKind
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.QuerySource
import com.openodeon.generated.SnapshotEdition
import com.openodeon.generated.SnapshotEvent
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

private const val PAST = "0e000000-0000-4000-8000-000000002025"
private const val OLDER = "0e000000-0000-4000-8000-000000002024"
private const val UNDATED = "0e000000-0000-4000-8000-000000000001"
private const val UNLISTED = "0e000000-0000-4000-8000-000000002000"
private const val OLD_BAND = "9a470000-0000-4000-8000-000000002025"
private const val LAKE_STAGE = "91ace000-0000-4000-8000-000000002025"
private const val OLD_SET = "5e550000-0000-4000-8000-000000002025"

/** What the 2025 edition served: a band of its own, the stage it played and its set. */
private object Past {
    val edition = SnapshotEdition(name = "Fest 2025", timeZone = "Pacific/Auckland", dayStartsAt = "06:00", startsOn = "2025-07-04", endsOn = "2025-07-06")

    private fun item(vararg pairs: Pair<String, Any?>) = Fixtures.obj(*pairs, "schemaVersion" to 1, "updatedAt" to "2025-08-01T00:00:00Z")

    val band = item("id" to OLD_BAND, "kind" to "group", "name" to "The Zebulon Quartet", "position" to 1)
    val stage = item("id" to LAKE_STAGE, "kind" to "stage", "name" to "Lake stage", "position" to 1)

    // 20:00 UTC on the 4th is 08:00 on the 5th in Auckland, and still the 4th in Europe.
    val set = item(
        "id" to OLD_SET, "title" to "The Zebulon Quartet", "startsAt" to "2025-07-04T20:00:00Z", "endsAt" to "2025-07-04T21:00:00Z",
        "participants" to listOf(mapOf("participantId" to OLD_BAND, "billing" to "headliner")), "placeId" to LAKE_STAGE, "position" to 1, "status" to "published",
    )

    val feeds: Map<String, List<JsonObject>> = mapOf("participants" to listOf(band), "places" to listOf(stage), "sessions" to listOf(set))
}

/** A content source over feeds held in memory, resolved by the core in [event]'s zone. */
private class MemoryContent(private val feeds: Map<String, List<JsonObject>>, private val event: SnapshotEvent) : ContentSource {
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

/**
 * Another edition in the app: the environment a block of it is rendered in, and a round that reads
 * the feeds of the editions a snapshot lists into the store.
 */
class EditionsTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val stub = Stub()

    @After
    fun tearDown() = scope.cancel()

    // ------------------------------------------------------------ the environment

    private val shown = SchemaFixtures.event.copy(editions = mapOf(PAST to Past.edition))
    private val pastEvent = Editions.eventOf(shown, PAST, Past.edition)
    private val pastContent = MemoryContent(Past.feeds, pastEvent)
    private val lookups = SchemaFixtures.lookups()
    private val env = BlockEnv(
        content = SchemaFixtures.content(),
        lookups = lookups,
        event = shown,
        zone = ZoneId.of(shown.timeZone),
        now = { SchemaFixtures.now },
        maps = SchemaFixtures.maps(),
        editions = listOf(EditionScope(PAST, pastEvent, pastContent, Lookups.loadEdition(pastContent, SchemaFixtures.now, lookups))),
    )

    @Test
    fun aListedEditionHasItsOwnContentLookupsZoneAndDays() {
        val past = env.inEdition(PAST)!!
        assertSame(pastContent, past.content)
        assertSame(env, past.shown)
        assertEquals(PAST, past.event?.editionId)
        assertEquals("Fest 2025", past.otherEditionName)
        assertNull(env.otherEditionName)
        // Its lineup and its places; the labels every edition shares are the snapshot's.
        assertEquals(setOf(OLD_BAND), past.lookups.participants.keys)
        assertEquals("Lake stage", past.lookups.places[LAKE_STAGE]?.name)
        assertSame(env.lookups.tags, past.lookups.tags)
        assertSame(env.lookups.media, past.lookups.media)
        // What a block reads of it: its query, and what its items refer to.
        val sessions = past.content.query(DataQuery(source = QuerySource.Sessions), SchemaFixtures.now).decodeEach(ItemTypes.sessions)
        assertEquals(listOf(OLD_SET), sessions.map { it.id })
        assertEquals(1, past.content.items("places", listOf(sessions[0].placeId!!)).size)
        // Times in its zone and festival days by its `dayStartsAt`: 08:00 on the 5th in Auckland.
        val formats = Formats.of(past)
        assertEquals(ZoneId.of("Pacific/Auckland"), past.zone)
        assertEquals(LocalDate.parse("2025-07-05"), formats.sessionDay(sessions[0].startsAt, null))
        assertEquals("08:00", formats.time(sessions[0].startsAt))
        assertEquals(LocalDate.parse("2025-07-04"), Formats.of(env).sessionDay(sessions[0].startsAt, null))
        // The core resolves `day` in that zone too.
        val onThe5th = DataQuery(source = QuerySource.Sessions, filter = DataQueryFilter(day = "2025-07-05"))
        assertEquals(1, past.content.query(onThe5th, SchemaFixtures.now).size)
        // No map of another edition is drawn, and favorites and the moment stay the snapshot's.
        assertNull(past.maps)
        assertFalse(past.drawMaps)
        assertEquals(env.moment, past.moment)
        assertSame(env.favorites, past.favorites)
    }

    @Test
    fun nothingOfAnotherEditionIsOnNowOrOverToday() {
        val past = env.inEdition(PAST)!!
        val during = Instant.parse("2025-07-04T20:30:00Z")
        assertTrue(Formats.of(env).isOn("2025-07-04T20:00:00Z", "2025-07-04T21:00:00Z", during))
        assertFalse(Formats.of(past).isOn("2025-07-04T20:00:00Z", "2025-07-04T21:00:00Z", during))
        assertFalse(Formats.of(past).isOverToday("2025-07-04T20:00:00Z", "2025-07-04T21:00:00Z", null, Instant.parse("2025-07-04T22:00:00Z")))
    }

    @Test
    fun theSnapshotsOwnEditionIsNoOtherAndAnUnlistedOneIsNone() {
        assertSame(env, env.inEdition(null))
        assertSame(env, env.inEdition(shown.editionId))
        assertNull(env.inEdition(UNLISTED))
        val past = env.inEdition(PAST)!!
        // From inside another edition: back to the snapshot's, and the same one again.
        assertSame(env, past.inEdition(null))
        assertSame(past, past.inEdition(PAST))
        assertEquals(listOf(PAST), env.otherEditions.map { it.event?.editionId })
        assertEquals(listOf(shown.editionId), past.otherEditions.map { it.event?.editionId })
    }

    private fun lineup(id: String, edition: String?) = """{"id":"$id","type":"lineup@1","props":{"query":{"source":"participants"${edition?.let { ""","edition":"$it"""" }.orEmpty()}}}}"""

    @Test
    fun aBlockNamingAnEditionTheSnapshotDoesNotListIsNotShown() {
        val blocks = OpenodeonJson.decodeFromString(
            LenientBlockListSerializer,
            "[${lineup("now", null)},${lineup("same", shown.editionId)},${lineup("then", PAST)},${lineup("lost", UNLISTED)}]",
        )
        assertEquals(listOf(null, null, PAST, UNLISTED), blocks.map { Editions.of(it, shown.editionId) })
        assertEquals(listOf("now", "same", "then"), BlockRegistry.visible(blocks, env).map { it.id })
        // A screen whose only block names such an edition has nothing to show: its empty state.
        assertTrue(BlockRegistry.visible(blocks.takeLast(1), env).isEmpty())
    }

    @Test
    fun aLinkToAnItemOnlyAnotherEditionHoldsResolves() {
        val link = LinkTarget(kind = LinkTargetKind.Entity, entity = LinkTargetEntity.Participant, id = OLD_BAND)
        assertEquals("The Zebulon Quartet", Links.resolve(link, env)?.label)
        assertNull(Links.resolve(link, env.copy(editions = emptyList())))
    }

    @Test
    fun listedEditionsComeLatestFirstUndatedLast() {
        val event = shown.copy(
            editions = mapOf(
                UNDATED to SnapshotEdition(timeZone = "UTC", dayStartsAt = "00:00"),
                OLDER to Past.edition.copy(startsOn = "2024-07-05"),
                PAST to Past.edition,
            ),
        )
        assertEquals(listOf(PAST, OLDER, UNDATED), Editions.listed(event).map { it.first })
    }

    // ------------------------------------------------------------ the store and a round

    /** The bundled snapshot of `en`, listing two other editions as a block that names them would. */
    private val snapshot: ByteArray by lazy {
        val root = OpenodeonJson.parseToJsonElement(Fixtures.data("en", "snapshot.json").decodeToString()).jsonObject
        fun listed(e: SnapshotEdition) = OpenodeonJson.encodeToJsonElement(SnapshotEdition.serializer(), e)
        val editions = JsonObject(mapOf(OLDER to listed(Past.edition.copy(name = "Fest 2024", startsOn = "2024-07-05", endsOn = "2024-07-07")), PAST to listed(Past.edition)))
        JsonObject(root + ("event" to JsonObject(root["event"]!!.jsonObject + ("editions" to editions)))).toString().encodeToByteArray()
    }

    /** The feed requests since [from], as `<feed>` to its `edition`. */
    private fun feedRequests(from: Int = 0): List<Pair<String, Request>> =
        stub.requests.drop(from).filter { it.url.encodedPath.contains("/feeds/") }
            .map { it.url.encodedPath.substringAfter("/feeds/").replace("collections/", "collection:") to it }

    /** The bundle's server with [snapshot] live, serving the 2025 edition's feeds once. */
    private fun serve(heads: Map<String, String> = emptyMap()): (Request) -> Stub.Reply? {
        val bundle = Fixtures.serveBundle()
        return { r ->
            val path = r.url.encodedPath.removePrefix("/v1/")
            val edition = r.url.queryParameter("edition")
            when {
                path == "snapshots/current" -> {
                    val pointer = OpenodeonJson.parseToJsonElement(Fixtures.pointer(sha256(snapshot)).decodeToString()).jsonObject
                    Stub.Reply(body = JsonObject(pointer + ("heads" to JsonObject(heads.mapValues { JsonPrimitive(it.value) }))).toString().encodeToByteArray())
                }
                path.startsWith("snapshots/") -> Stub.Reply(body = snapshot)
                path.startsWith("feeds/") && (edition == PAST || edition == OLDER) -> {
                    val feed = path.removePrefix("feeds/").replace("collections/", "collection:")
                    val fresh = r.url.queryParameter("since") == null && edition == PAST
                    Stub.Reply(body = Fixtures.feed(feed, "7" + "0".repeat(45), if (fresh) Past.feeds[feed].orEmpty() else emptyList(), full = r.url.queryParameter("since") == null))
                }
                else -> bundle(r)
            }
        }
    }

    @Test
    fun aRoundReadsTheFeedsOfTheEditionsTheSnapshotListsIntoTheStore() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(stub, store, scope)
        model.start()
        val own = store.run { edition("en") }
        stub.handler = serve()
        model.refresh()
        assertTrue(model.state.value.sync.toString(), model.state.value.sync is SyncStatus.Ok)

        // Each listed edition is asked for the feeds that differ by edition, and for no other.
        val needed = Fixtures.needed(store)
        val perEdition = listOf("sessions", "activities", "participants", "places", "partners", "promos", "articles", "faqs", "maps", "map-features") + needed.filter { it.startsWith(Feeds.CUSTOM_PREFIX) }
        for (edition in listOf(PAST, OLDER)) {
            val asked = feedRequests().filter { it.second.url.queryParameter("edition") == edition }
            assertEquals(edition, perEdition.toSet(), asked.map { it.first }.toSet())
            // Read from the start: the bundle holds none of them, and a first launch has no cursor.
            assertTrue(asked.all { it.second.url.queryParameter("since") == null })
        }
        assertTrue(feedRequests().filter { it.first in setOf("media", "tags", "categories", "collections") }.all { it.second.url.queryParameter("edition") == own })

        // Held under `<feed>@<edition>`, beside the snapshot's own feeds.
        assertEquals(1, store.run { count("en", "participants@$PAST") }.toInt())
        assertEquals(0, store.run { count("en", "participants@$OLDER") }.toInt())
        assertNotNull(store.run { since("en", "sessions@$PAST") })
        assertTrue(store.run { count("en", "participants") }.toInt() > 1)
        assertTrue(store.run { collections("en") }.none { it.startsWith("media@") || it.startsWith("tags@") })

        // The model lists them as the store does, the latest first, each with its content.
        val state = model.state.value
        assertEquals(store.run { editions("en") }.map { it.id }, state.editions.map { it.id })
        assertEquals(listOf(PAST, OLDER), state.editions.map { it.id })
        assertEquals(Editions.listed(state.snapshot!!.event).map { it.first }, state.editions.map { it.id })
        val past = state.editions.first()
        assertEquals("Fest 2025", past.event.editionName)
        assertEquals(setOf(OLD_BAND), past.lookups.participants.keys)
        assertEquals(state.lookups.media.keys, past.lookups.media.keys)

        // A block's query that names the edition, as the snapshot carries it, and what its items
        // refer to; the same query through that edition's content.
        val now = Instant.parse("2026-11-29T18:00:00Z")
        val named = DataQuery(edition = PAST, source = QuerySource.Sessions, filter = DataQueryFilter(day = "2025-07-05"))
        assertEquals(listOf(OLD_SET), state.content.query(named, now).decodeEach(ItemTypes.sessions).map { it.id })
        assertEquals(listOf(OLD_SET), past.content.query(named.copy(edition = null), now).decodeEach(ItemTypes.sessions).map { it.id })
        assertEquals(listOf("Lake stage"), past.content.items("places", listOf(LAKE_STAGE)).decodeEach(ItemTypes.places).map { it.name })
        assertTrue(state.content.items("places", listOf(LAKE_STAGE)).isEmpty())
        // What every edition shares is read from the snapshot's.
        val media = state.lookups.media.keys.first()
        assertEquals(1, past.content.items("media", listOf(media)).size)
        // An edition the snapshot does not list gives nothing.
        assertTrue(state.content.query(named.copy(edition = UNLISTED, filter = null), now).isEmpty())
        assertNull(state.content.inEdition(UNLISTED))

        // An item's screen: in the snapshot's edition, else in the latest listed one that has it.
        assertEquals(Located(PAST), state.content.locate("participants", OLD_BAND))
        assertEquals(Located(null), state.content.locate("participants", state.lookups.participants.keys.first()))
        assertNull(state.content.locate("participants", UNLISTED))
        // Search is of the snapshot's edition.
        assertTrue(state.content.search("Zebulon Quartet", 5).isEmpty())
    }

    @Test
    fun laterRoundsReadThemByCursorWhateverThePointersHeadsAndALiveEventReadsNoneOfThem() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(stub, store, scope)
        model.start()
        stub.handler = serve()
        model.refresh()
        val cursor = store.run { since("en", "sessions@$PAST") }
        assertNotNull(cursor)

        // Every feed of the snapshot's edition is at its head: none is read. The heads say nothing
        // of the other editions, which are read from their own cursors.
        val needed = Fixtures.needed(store)
        val heads = store.run { needed.mapNotNull { feed -> since("en", feed)?.let { feed to it } }.toMap() }
        assertEquals(needed.toSet(), heads.keys)
        stub.handler = serve(heads)
        model.refresh()
        assertTrue(model.state.value.sync is SyncStatus.Ok)
        val asked = feedRequests()
        assertTrue(asked.isNotEmpty())
        assertEquals(setOf(PAST, OLDER), asked.map { it.second.url.queryParameter("edition") }.toSet())
        assertTrue(asked.all { it.second.url.queryParameter("since") == "7" + "0".repeat(45) })
        assertEquals(1, store.run { count("en", "participants@$PAST") }.toInt())

        // The live channel is the snapshot's edition's: its `feed` event reads that feed alone.
        stub.handler = serve()
        model.onLiveSync(syncRequestFeed("sessions"))
        withTimeout(10_000) { while (stub.paths().none { it == "feeds/sessions" } || model.state.value.syncing) delay(20) }
        assertEquals(listOf("feeds/sessions"), stub.paths())
        assertEquals(store.run { edition("en") }, stub.requests.single().url.queryParameter("edition"))
    }

    @Test
    fun aSnapshotThatNoLongerListsAnEditionDropsItsFeeds() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(stub, store, scope)
        model.start()
        stub.handler = serve()
        model.refresh()
        assertEquals(1, store.run { count("en", "participants@$PAST") }.toInt())
        // The bundled snapshot again: it lists none.
        stub.handler = Fixtures.serveBundle()
        model.refresh()
        assertTrue(model.state.value.editions.isEmpty())
        assertTrue(store.run { collections("en") }.none { it.contains('@') })
        assertTrue(feedRequests().none { it.second.url.queryParameter("edition") == PAST })
    }
}
