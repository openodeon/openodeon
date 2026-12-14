package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeEach
import com.openodeon.app.sync.Feeds
import com.openodeon.app.sync.SyncClient
import com.openodeon.app.sync.sha256
import com.openodeon.app.update.Gate
import com.openodeon.core.FeedOutcome
import com.openodeon.core.FeedReport
import com.openodeon.core.syncRequestFeed
import com.openodeon.core.syncRequestPointer
import com.openodeon.generated.DataQuery
import com.openodeon.generated.DataQueryFilter
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.QuerySort
import com.openodeon.generated.QuerySource
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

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

    private suspend fun AppModel.awaitState(timeoutMs: Long = 10_000, check: (AppModel.State) -> Boolean): AppModel.State =
        withTimeout(timeoutMs) { state.first(check) }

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
    fun aServerThatAnswersWithAnErrorIsNotOffline() = runBlocking {
        stub.handler = { Stub.Reply(500, """{"error":{"code":"internal"}}""".toByteArray()) }
        val model = Fixtures.model(stub, Fixtures.store(), scope)
        model.start()
        model.refresh()
        val state = model.state.value
        assertTrue(state.sync is SyncStatus.Failed)
        assertFalse("the server answered", state.offline)
    }

    @Test
    fun pointerSendsTheCapsHashAndRetriesWithTheListWhenTheServerDoesNotKnowIt() = runBlocking {
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            if (r.url.encodedPath.endsWith("snapshots/current") && r.url.queryParameter("caps") == null) {
                Stub.Reply(400, Fixtures.json("error" to mapOf("code" to "caps_unknown")))
            } else {
                serve(r)
            }
        }
        val client = SyncClient("https://odeon.test".toHttpUrl(), Fixtures.client, stub.client())
        client.pointer(Fixtures.manifest().event, "en")
        val pointers = stub.requests.filter { it.url.encodedPath.endsWith("snapshots/current") }
        assertEquals(2, pointers.size)
        assertEquals(null, pointers[0].url.queryParameter("caps"))
        assertEquals(Fixtures.client.caps, pointers[1].url.queryParameter("caps"))
        assertEquals("app", pointers[1].url.queryParameter("surface"))
        assertTrue(pointers.all { it.header(ClientInfo.HEADER_NAME) == Fixtures.client.header })
        assertTrue(Fixtures.client.header.endsWith("caps ${ClientInfo.RENDERED_HASH}; shell ${Fixtures.client.version})"))
        assertTrue(Fixtures.client.copy(shell = "0.3.0").header.endsWith("; shell 0.3.0)"))
    }

    @Test
    fun aFeedAtTheHeadThePointerGivesIsNotRead() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(stub, store, scope)
        model.start()
        val needed = Fixtures.needed(store)
        // Every stored cursor is its feed's head, but for participants, which moved on.
        val stored = store.run { needed.mapNotNull { feed -> since("en", feed)?.let { feed to it } }.toMap() }
        assertTrue("sessions" in stored && "participants" in stored)
        val heads = stored + ("participants" to "9" + "0".repeat(45))
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            val reply = serve(r)
            if (reply != null && r.url.encodedPath.endsWith("snapshots/current")) {
                val pointer = OpenodeonJson.parseToJsonElement(reply.body.decodeToString()).jsonObject
                val withHeads = JsonObject(pointer + ("heads" to JsonObject(heads.mapValues { JsonPrimitive(it.value) })))
                Stub.Reply(body = withHeads.toString().encodeToByteArray())
            } else {
                reply
            }
        }
        val before = stub.requests.size
        model.refresh()
        assertTrue(model.state.value.sync is SyncStatus.Ok)
        val read = stub.requests.drop(before).filter { it.url.encodedPath.contains("/feeds/") }
            .map { it.url.encodedPath.substringAfter("/feeds/") }.toSet()
        // The feed that moved, and those the store holds no cursor for.
        val expected = needed.filter { it == "participants" || it !in stored }
        assertEquals(expected.map { Feeds.path(it).removePrefix("feeds/") }.toSet(), read)
        assertTrue("participants" in read)
        assertTrue("sessions" !in read)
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
    fun aLiveFeedEventReadsThatFeedOnly() = runBlocking {
        val model = Fixtures.model(stub, Fixtures.store(), scope)
        model.start()
        stub.handler = Fixtures.serveBundle()
        model.onLiveSync(syncRequestFeed("participants"))
        withTimeout(10_000) { while (stub.paths().none { it == "feeds/participants" } || model.state.value.syncing) kotlinx.coroutines.delay(20) }
        assertEquals(listOf("feeds/participants"), stub.paths())
        // `layout` asks for the pointer and no feed.
        stub.handler = Fixtures.serveBundle()
        model.onLiveSync(syncRequestPointer())
        withTimeout(10_000) { while (stub.paths().isEmpty() || model.state.value.syncing) kotlinx.coroutines.delay(20) }
        assertEquals(listOf("snapshots/current"), stub.paths())
    }

    /**
     * The foreground miss: a round started while the network was gone hangs until its timeout.
     * Coming back to the foreground with the network back asked for a round while that one still
     * held the sync lock, and the request was dropped (`tryLock`), so nothing synced until the next
     * foreground. Requests made during a round now run as the next round.
     */
    @Test
    fun aRoundAskedForWhileAnotherHangsRunsWhenThatOneEnds() = runBlocking {
        val model = Fixtures.model(stub, Fixtures.store(), scope)
        model.start()
        val hanging = CountDownLatch(1)
        val entered = CountDownLatch(1)
        stub.handler = {
            entered.countDown()
            hanging.await(10, TimeUnit.SECONDS)
            null
        }
        model.onForeground()
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        // Background, network back, foreground again, while the first round still waits.
        model.onBackground()
        val serve = Fixtures.serveBundle()
        model.onForeground()
        stub.handler = serve
        hanging.countDown()
        val state = model.awaitState { it.sync is SyncStatus.Ok }
        assertTrue(state.sync is SyncStatus.Ok)
        assertTrue(stub.paths().contains("snapshots/current"))
    }

    @Test
    fun cancellingARoundCancelsItsHttpCallAtOnce() = runBlocking {
        val hanging = CountDownLatch(1)
        stub.handler = {
            hanging.await(10, TimeUnit.SECONDS)
            null
        }
        val client = SyncClient("https://odeon.test".toHttpUrl(), Fixtures.client, stub.client())
        val job = scope.launch { runCatching { client.pointer(Fixtures.manifest().event, "en") } }
        withTimeout(5_000) { while (stub.requests.isEmpty()) kotlinx.coroutines.delay(10) }
        job.cancel()
        withTimeout(1_000) { job.join() }
        hanging.countDown()
    }

    @Test
    fun theNetworkComingBackRetriesAFailedRound() = runBlocking {
        val model = Fixtures.model(stub, Fixtures.store(), scope)
        model.start()
        model.refresh()
        assertTrue(model.state.value.sync is SyncStatus.Failed)
        stub.handler = Fixtures.serveBundle()
        model.onNetworkAvailable()
        model.awaitState { it.sync is SyncStatus.Ok }
        // A round that succeeded is not repeated when the network flaps.
        stub.handler = Fixtures.serveBundle()
        model.onNetworkAvailable()
        kotlinx.coroutines.delay(300)
        assertTrue(stub.requests.isEmpty())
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

    @Test
    fun aServerAnsweringInALaterProtocolForcesTheUpdateAndNothingOfItIsRead() = runBlocking {
        val path = Fixtures.storePath()
        val store = Fixtures.store(path)
        val model = Fixtures.model(stub, store, scope)
        model.start()
        val bundled = store.run { snapshotName("en") }
        val later = "f".repeat(64)
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            if (r.url.encodedPath.endsWith("snapshots/current")) Stub.Reply(body = Fixtures.pointer(later, proto = 2)) else serve(r)
        }
        model.refresh()
        assertEquals(Gate.ForceUpdate, model.state.value.gate)
        assertTrue(stub.requests.none { it.url.encodedPath.endsWith(later) || it.url.encodedPath.contains("/feeds/") })
        assertEquals(bundled, store.run { snapshotName("en") })
        store.store.close()
        val restarted = Fixtures.model(null, Fixtures.store(path), scope)
        restarted.start()
        assertEquals(Gate.ForceUpdate, restarted.state.value.gate)
    }

    @Test
    fun aFeedInAnotherProtocolIsReportedSoThePointerIsCheckedNext() = runBlocking {
        val store = Fixtures.store()
        Fixtures.model(stub, store, scope).start()
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            if (r.url.encodedPath.endsWith("feeds/sessions")) Stub.Reply(body = Fixtures.feed("sessions", "9" + "0".repeat(45), proto = 2)) else serve(r)
        }
        val before = store.run { since("en", "sessions") }
        val outcome = Fixtures.syncer(stub, store).sync("en", syncRequestFeed("sessions"))
        assertEquals(listOf(FeedReport("sessions", FeedOutcome.OtherProtocol)), outcome.feeds)
        assertEquals(before, store.run { since("en", "sessions") })
    }

    @Test
    fun theLanguageFollowsTheDeviceAndTheSettingAndResyncs() = runBlocking {
        val model = Fixtures.model(stub, Fixtures.store(), scope, languages = listOf("en-GB", "es"))
        model.start()
        assertEquals("en", model.state.value.locale)
        assertEquals("en", model.state.value.snapshot!!.locale)
        stub.handler = Fixtures.serveBundle()
        model.setLocaleOverride("es")
        model.awaitState { it.locale == "es" && !it.syncing && it.sync is SyncStatus.Ok }
        assertEquals("es", model.state.value.snapshot!!.locale)
        assertTrue(stub.requests.filter { it.url.encodedPath.endsWith("snapshots/current") }.all { it.url.queryParameter("locale") == "es" })
        // A language the event does not have is ignored: the device's again.
        model.setLocaleOverride("ja")
        assertEquals("en", model.state.value.locale)
    }

    /** openodeon Go's store holds only the drafts it was sent: no bundle seeds the other languages. */
    @Test
    fun aLanguageTheStoreDoesNotHoldYetKeepsTheOneShownUntilItsRound() = runBlocking {
        val store = Fixtures.store()
        Fixtures.putBundledSnapshot(store, "en")
        val model = AppModel(
            bundle = null,
            store = store,
            syncer = Fixtures.syncer(stub, store),
            client = Fixtures.client,
            scope = scope,
            preferredLanguages = { listOf("en-GB") },
            manifest = Fixtures.manifest(),
        )
        model.start()
        assertEquals("en", model.state.value.snapshot!!.locale)
        val shown = model.state.value.content
        // Offline: the language is picked, and what was on screen stays.
        model.setLocaleOverride("es")
        assertEquals("es", model.state.value.locale)
        assertEquals("en", model.state.value.snapshot!!.locale)
        model.refresh()
        assertEquals("en", model.state.value.snapshot!!.locale)
        assertTrue(model.state.value.content === shown)
        // A snapshot is asked for by its name alone: the server here has the one language.
        stub.handler = Fixtures.serveBundle { "es" }
        model.refresh()
        assertEquals("es", model.state.value.snapshot!!.locale)
    }

    @Test
    fun theClockPickedInSettingsIsKept() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(stub, store, scope)
        model.start()
        assertEquals(null, model.state.value.use24h)
        model.setUse24h(true)
        assertEquals(true, model.state.value.use24h)
        val again = Fixtures.model(stub, store, scope)
        again.start()
        assertEquals(true, again.state.value.use24h)
        again.setUse24h(false)
        assertEquals(false, again.state.value.use24h)
        again.setUse24h(null)
        val third = Fixtures.model(stub, store, scope)
        third.start()
        assertEquals(null, third.state.value.use24h)
    }

    /** A place's sessions are a core query by start; the query vectors pin what it returns. */
    @Test
    fun aPlacesSessionsAreACoreQuery() {
        val here = com.openodeon.app.ui.sessionsOf(placeId = "pl1")
        assertEquals(DataQuery(source = QuerySource.Sessions, filter = DataQueryFilter(placeId = "pl1"), sort = QuerySort.Start), here)
    }

    @Test
    fun favoritesAreKeptByKindAndIdWithADeviceId() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(null, store, scope)
        model.start()
        val key = com.openodeon.app.blocks.FavoriteKeys.session(sessions(model).first().id)
        model.toggleFavorite(key)
        assertEquals(setOf(key), model.state.value.favorites)
        assertNotNull(store.run { deviceId() })
        model.toggleFavorite(key)
        assertTrue(model.state.value.favorites.isEmpty())
        assertFalse(store.run { isFavorite(key) })
    }
}
