package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeEach
import com.openodeon.app.sync.Feeds
import com.openodeon.app.sync.sha256
import com.openodeon.app.update.Gate
import com.openodeon.generated.DataQuery
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.QuerySource

/**
 * Sync through the Rust store (loaded from the host build through JNA) and a stubbed OkHttp: the
 * bundle seeds every locale, the pointer and its caps retry, snapshots checked against their
 * name, feeds from their cursors, live events, gates, the language switch, and rounds asked for
 * while another runs.
 */
class SyncTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val stub = Stub()

    @After
    fun tearDown() = scope.cancel()

    private fun sessions(model: AppModel) =
        model.state.value.content.query(DataQuery(source = QuerySource.Sessions), Fixtures.midFestivalNow).decodeEach(ItemTypes.sessions)

    @Test
    fun firstLaunchSeedsEveryBundledLocaleWithEveryFeed() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(null, store, scope)
        model.start()
        val manifest = Fixtures.manifest()
        assertTrue(manifest.feeds.containsAll(listOf("sessions", "participants", "places", "media")))
        for (locale in manifest.locales) {
            assertEquals(sha256(Fixtures.data(locale, "snapshot.json")), store.run { snapshotName(locale) })
            for (feed in manifest.feeds) {
                val bundled = OpenodeonJson.parseToJsonElement(Fixtures.data(locale, Feeds.fileName(feed)).decodeToString()).jsonObject
                assertEquals("$locale $feed", bundled["upserts"]!!.jsonArray.size, store.run { count(locale, feed) }.toInt())
                assertEquals(bundled["cursor"]!!.jsonPrimitive.content, store.run { since(locale, feed) })
            }
        }
        val state = model.state.value
        assertEquals("en", state.locale)
        assertEquals("bundle", state.snapshotSource)
        assertTrue(state.lookups.places.isNotEmpty() && state.lookups.media.isNotEmpty())
        // Seeding runs once per bundle: a second start of a new model leaves the store as it is.
        val again = Fixtures.model(null, store, scope)
        again.start()
        assertEquals(state.snapshotName, again.state.value.snapshotName)
    }

    @Test
    fun offlineKeepsTheBundledContent() = runBlocking {
        val model = Fixtures.model(stub, Fixtures.store(), scope)
        model.start()
        model.refresh()
        val state = model.state.value
        assertTrue(state.sync is SyncStatus.Failed)
        assertTrue(state.offline)
        assertNotNull(state.snapshot)
        assertTrue(sessions(model).isNotEmpty())
    }

    @Test
    fun feedsAreReadFromTheirCursorsAndDeltasApplied() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(stub, store, scope)
        model.start()
        val first = sessions(model).first()
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            if (r.url.encodedPath.endsWith("feeds/sessions")) {
                val changed = OpenodeonJson.encodeToJsonElement(ItemTypes.sessions, first.copy(title = "Renamed", updatedAt = "2099-01-01T00:00:00Z")) as JsonObject
                Stub.Reply(body = Fixtures.feed("sessions", "9" + "0".repeat(45), listOf(changed)))
            } else {
                serve(r)
            }
        }
        model.refresh()
        assertTrue(model.state.value.sync is SyncStatus.Ok)
        val feedRequests = stub.requests.filter { it.url.encodedPath.contains("/feeds/") }
        val manifest = Fixtures.manifest()
        // Every feed the snapshot needs, each from the cursor the bundle seeded.
        val needed = Fixtures.needed(store)
        assertEquals(needed.map { Feeds.path(it).removePrefix("feeds/") }.toSet(), feedRequests.map { it.url.encodedPath.substringAfter("/feeds/") }.toSet())
        for (r in feedRequests) {
            val feed = r.url.encodedPath.substringAfter("/feeds/")
            if (feed in manifest.feeds) {
                val bundled = OpenodeonJson.parseToJsonElement(Fixtures.data("en", Feeds.fileName(feed)).decodeToString()).jsonObject
                assertEquals(feed, bundled["cursor"]!!.jsonPrimitive.content, r.url.queryParameter("since"))
            }
            assertEquals(model.state.value.snapshot!!.event.editionId, r.url.queryParameter("edition"))
            assertEquals("en", r.url.queryParameter("locale"))
        }
        assertEquals("Renamed", sessions(model).first { it.id == first.id }.title)
        assertEquals("9" + "0".repeat(45), store.run { since("en", "sessions") })
    }

    @Test
    fun aSnapshotThatDoesNotHashToItsNameIsRefused() = runBlocking {
        val model = Fixtures.model(stub, Fixtures.store(), scope)
        model.start()
        val before = model.state.value.snapshotName
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            val path = r.url.encodedPath.removePrefix("/v1/")
            when {
                path == "snapshots/current" -> Stub.Reply(body = Fixtures.pointer("f".repeat(64)))
                path.startsWith("snapshots/") -> Stub.Reply(body = Fixtures.data("en", "snapshot.json"))
                else -> serve(r)
            }
        }
        model.refresh()
        assertTrue(model.state.value.sync is SyncStatus.Failed)
        assertEquals(before, model.state.value.snapshotName)
    }

    @Test
    fun aNewSnapshotReplacesTheBundledOne() = runBlocking {
        val model = Fixtures.model(stub, Fixtures.store(), scope)
        model.start()
        val bundled = OpenodeonJson.parseToJsonElement(Fixtures.data("en", "snapshot.json").decodeToString()).jsonObject
        val screens = bundled["screens"]!!.jsonArray.mapIndexed { i, s ->
            if (i == 0) JsonObject(s.jsonObject + ("title" to JsonPrimitive("Welcome"))) else s
        }
        val next = JsonObject(bundled + ("screens" to kotlinx.serialization.json.JsonArray(screens))).toString().encodeToByteArray()
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            val path = r.url.encodedPath.removePrefix("/v1/")
            when {
                path == "snapshots/current" -> Stub.Reply(body = Fixtures.pointer(sha256(next)))
                path.startsWith("snapshots/") -> Stub.Reply(body = next)
                else -> serve(r)
            }
        }
        model.refresh()
        val state = model.state.value
        assertEquals(sha256(next), state.snapshotName)
        assertEquals("remote", state.snapshotSource)
        assertEquals("Welcome", state.snapshot!!.screens[0].title)
    }

    @Test
    fun aForcedUpdateFromThePointerOutlastsARestartOffline() = runBlocking {
        val path = Fixtures.storePath()
        val store = Fixtures.store(path)
        val model = Fixtures.model(stub, store, scope)
        model.start()
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            if (r.url.encodedPath.endsWith("snapshots/current")) Stub.Reply(body = Fixtures.pointer(sha256(Fixtures.data("en", "snapshot.json")), minSupportedBuild = 5)) else serve(r)
        }
        model.refresh()
        assertEquals(Gate.ForceUpdate, model.state.value.gate)
        store.store.close()
        val restarted = Fixtures.model(null, Fixtures.store(path), scope)
        restarted.start()
        assertEquals(Gate.ForceUpdate, restarted.state.value.gate)
    }
}
