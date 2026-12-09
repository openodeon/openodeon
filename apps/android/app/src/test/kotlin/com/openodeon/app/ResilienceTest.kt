package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.device.DeviceSync
import com.openodeon.app.device.MemoryIdentityStore
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.push.LaunchIntent
import com.openodeon.app.push.NotificationKey
import com.openodeon.app.sync.LiveChannel
import com.openodeon.app.sync.OfflineStore
import com.openodeon.app.sync.SyncClient
import com.openodeon.app.sync.Syncer
import com.openodeon.app.sync.sha256
import com.openodeon.app.update.Gate
import com.openodeon.core.AnswerUpdate
import com.openodeon.core.Store
import com.openodeon.core.StoreException
import com.openodeon.core.SyncRequest
import com.openodeon.core.syncRequestEveryFeed
import com.openodeon.core.syncRequestFeed
import com.openodeon.core.syncRequestFull
import com.openodeon.core.syncRequestPointer
import com.openodeon.generated.OpenodeonJson
import java.nio.file.Files
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger

/**
 * What keeps the app working when things go wrong: a store that cannot be opened, a feed that
 * fails, an edition that moves during a round, a stream that reconnects, a suspended
 * organization, an intent from another app, retries that would come in lockstep.
 */
class ResilienceTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val stub = Stub()

    @After
    fun tearDown() = scope.cancel()

    private suspend fun AppModel.awaitState(check: (AppModel.State) -> Boolean): AppModel.State =
        withTimeout(10_000) { state.first(check) }

    private fun feedOf(path: String) = path.removePrefix("feeds/").replace("collections/", "collection:")

    @Test
    fun aStoreThatCannotBeOpenedIsAFailedStateWithARetry() = runBlocking {
        val path = Fixtures.storePath()
        var full = true
        val store = OfflineStore.opening {
            if (full) throw StoreException.Unavailable("database or disk is full")
            Store.open(path)
        }
        val model = Fixtures.model(null, store, scope)
        assertFalse(model.start())
        assertNotNull(model.state.value.failed)
        assertFalse(model.state.value.ready)
        full = false
        model.retry()
        val state = model.awaitState { it.ready }
        assertNull(state.failed)
        assertNotNull(state.snapshot)
    }

    @Test
    fun aFailingFeedDoesNotStopTheOthersAndAtMostThreeAreReadAtOnce() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(stub, store, scope)
        model.start()
        val serve = Fixtures.serveBundle()
        val inFlight = AtomicInteger()
        val most = AtomicInteger()
        stub.handler = { r ->
            val path = r.url.encodedPath.removePrefix("/v1/")
            if (path.startsWith("feeds/")) {
                most.accumulateAndGet(inFlight.incrementAndGet(), ::maxOf)
                Thread.sleep(30)
                inFlight.decrementAndGet()
            }
            if (path == "feeds/sessions") Stub.Reply(500, Fixtures.json("error" to mapOf("code" to "internal"))) else serve(r)
        }
        val outcome = Fixtures.syncer(stub, store).sync("en", syncRequestFull())
        assertEquals(listOf("sessions"), outcome.result.failed)
        val needed = Fixtures.needed(store)
        val read = stub.paths().filter { it.startsWith("feeds/") }.map(::feedOf).toSet()
        assertTrue("every feed after sessions was read", read.containsAll(needed))
        assertTrue("at most three at once, was ${most.get()}", most.get() in 2..Syncer.LIMITS.concurrentFeeds)
        model.refresh()
        assertTrue(model.state.value.sync is SyncStatus.Failed)
    }

    @Test
    fun aPageForAnotherEditionStopsTheFeedAndAsksForThePointerAgain() = runBlocking {
        val store = Fixtures.store()
        val model = Fixtures.model(stub, store, scope)
        model.start()
        val bundled = OpenodeonJson.parseToJsonElement(Fixtures.data("en", "snapshot.json").decodeToString()).jsonObject
        val event = JsonObject(bundled["event"]!!.jsonObject + ("editionId" to JsonPrimitive("00000000-0000-4000-8000-000000000002")))
        val other = JsonObject(bundled + ("event" to event)).toString().encodeToByteArray()
        val serve = Fixtures.serveBundle()
        val sessionsAsked = AtomicInteger()
        stub.handler = { r ->
            if (r.url.encodedPath.endsWith("feeds/sessions")) {
                // A snapshot of another edition is stored while the request is in flight.
                if (sessionsAsked.incrementAndGet() == 1) store.store.putSnapshot("en", sha256(other), other)
                Stub.Reply(body = Fixtures.feed("sessions", "9" + "0".repeat(45)))
            } else {
                serve(r)
            }
        }
        val outcome = Fixtures.syncer(stub, store).sync("en", syncRequestFeed("sessions"))
        assertTrue(outcome.result.editionMoved)
        assertEquals(1, sessionsAsked.get())
        assertTrue(outcome.result.failed.isEmpty())
    }

    @Test
    fun aLayoutEventWithANewSnapshotReadsTheFeedsItNeeds() = runBlocking {
        val model = Fixtures.model(stub, Fixtures.store(), scope)
        model.start()
        val bundled = OpenodeonJson.parseToJsonElement(Fixtures.data("en", "snapshot.json").decodeToString()).jsonObject
        val screens = bundled["screens"]!!.jsonArray.mapIndexed { i, sc ->
            if (i == 0) JsonObject(sc.jsonObject + ("title" to JsonPrimitive("Welcome"))) else sc
        }
        val next = JsonObject(bundled + ("screens" to JsonArray(screens))).toString().encodeToByteArray()
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            val path = r.url.encodedPath.removePrefix("/v1/")
            when {
                path == "snapshots/current" -> Stub.Reply(body = Fixtures.pointer(sha256(next)))
                path.startsWith("snapshots/") -> Stub.Reply(body = next)
                else -> serve(r)
            }
        }
        model.onLiveSync(syncRequestPointer())
        withTimeout(10_000) { while (model.state.value.snapshotName != sha256(next) || model.state.value.syncing) delay(20) }
        assertTrue(stub.paths().any { it == "feeds/sessions" })
    }

    @Test
    fun aStreamThatOpensAgainRunsAFullRound() = runBlocking {
        val model = Fixtures.model(stub, Fixtures.store(), scope)
        model.start()
        val serve = Fixtures.serveBundle()
        val streams = AtomicInteger()
        stub.handler = { r ->
            if (r.url.encodedPath == "/v1/live") {
                streams.incrementAndGet()
                Stub.Reply(body = "retry: 50\n: ok\n\n".encodeToByteArray())
            } else {
                serve(r)
            }
        }
        val client = SyncClient("https://odeon.test".toHttpUrl(), Fixtures.client, stub.client())
        val channel = LiveChannel(client, stub.client(), scope, model::onLiveSync, model::onLiveStop, { model.isBehind }, random = { 0.0 })
        channel.start("ed-1")
        withTimeout(10_000) { while (stub.paths().none { it == "feeds/sessions" } || model.state.value.syncing) delay(20) }
        channel.stop()
        assertTrue(streams.get() >= 2)
        assertTrue(stub.paths().contains("snapshots/current"))
    }

    @Test
    fun aSuspendedOrganizationHidesTheContentAcrossARestart() = runBlocking {
        val path = Fixtures.storePath()
        val store = Fixtures.store(path)
        val model = Fixtures.model(stub, store, scope)
        model.start()
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            if (r.url.encodedPath.contains("/feeds/")) {
                Stub.Reply(503, Fixtures.json("error" to mapOf("code" to "organization_suspended")))
            } else {
                serve(r)
            }
        }
        model.refresh()
        assertTrue(model.state.value.suspended)
        assertEquals(Gate.Maintenance(null), model.state.value.gate)
        store.store.close()
        val restarted = Fixtures.model(stub, Fixtures.store(path), scope)
        restarted.start()
        assertEquals(Gate.Maintenance(null), restarted.state.value.gate)
        // Resumed: the next round that reads its feeds shows the content again.
        stub.handler = Fixtures.serveBundle()
        restarted.refresh()
        assertFalse(restarted.state.value.suspended)
        assertEquals(Gate.Open, restarted.state.value.gate)
    }

    @Test
    fun theStreamSendsTheLastEventIdAndPerformsThePolicysActions() = runBlocking {
        val bodies = listOf(
            "retry: 50\n: ok\n\nid: 7\nevent: feed\ndata: {\"collection\":\"places\"}\n\n",
            "retry: 50\n: ok\n\nid: 8\nevent: resync\ndata: {}\n\nid: 9\nevent: layout\ndata: {}\n\n",
        )
        val opened = AtomicInteger()
        stub.handler = { _ -> Stub.Reply(body = bodies[minOf(opened.getAndIncrement(), 1)].encodeToByteArray()) }
        val asked = Collections.synchronizedList(mutableListOf<SyncRequest>())
        val client = SyncClient("https://odeon.test".toHttpUrl(), Fixtures.client, stub.client())
        val channel = LiveChannel(client, stub.client(), scope, { asked += it }, random = { 0.0 })
        channel.start("ed-1")
        withTimeout(5_000) { while (stub.requests.size < 3) delay(10) }
        channel.stop()
        val requests = stub.requests.toList()
        assertNull(requests[0].header("Last-Event-ID"))
        assertEquals("7", requests[1].header("Last-Event-ID"))
        assertEquals("9", requests[2].header("Last-Event-ID"))
        withTimeout(1_000) { while (asked.size < 3) delay(10) }
        // The first stream's feed; the second's opening (a full round) and layout, its resync dropped.
        assertEquals(syncRequestFeed("places"), asked[0])
        assertTrue(asked.toString(), syncRequestFull() in asked && syncRequestPointer() in asked && syncRequestEveryFeed() !in asked)
    }

    @Test
    fun aSuspendedOrganizationEndsTheStream() = runBlocking {
        stub.handler = { Stub.Reply(503, Fixtures.json("error" to mapOf("code" to "organization_suspended"))) }
        val stopped = Collections.synchronizedList(mutableListOf<AnswerUpdate>())
        val client = SyncClient("https://odeon.test".toHttpUrl(), Fixtures.client, stub.client())
        val channel = LiveChannel(client, stub.client(), scope, {}, onStop = { stopped += it })
        channel.start("ed-1")
        withTimeout(5_000) { while (channel.isOpen || stopped.isEmpty()) delay(10) }
        assertEquals(listOf(AnswerUpdate(true)), stopped.toList())
        assertEquals(1, stub.requests.size)
    }

    @Test
    fun onlyTheAppsOwnNotificationsOpenOutsideTargetsAndCountOpens() {
        val config = LinkConfig("fete", listOf("fete.example"), "/app")
        fun odeon(link: String) = """{"v":1,"notificationId":"n-1","eventId":"e","link":$link}"""
        val web = odeon("""{"kind":"url","url":"https://evil.example/"}""")
        val phone = odeon("""{"kind":"phone","phone":"+3312345678"}""")
        val session = odeon("""{"kind":"entity","entity":"session","id":"s1"}""")

        val ours = LaunchIntent.read(web, fromNotification = true, null, config)
        assertEquals(AppLink.To(Destination.Web("https://evil.example/")), ours.link)
        assertEquals("n-1", ours.pushOpened)

        val forged = LaunchIntent.read(web, fromNotification = false, null, config)
        assertNull(forged.link)
        assertNull(forged.pushOpened)
        assertNull(LaunchIntent.read(phone, fromNotification = false, null, config).link)
        // An in-app target is what a deep link could open anyway.
        val inApp = LaunchIntent.read(session, fromNotification = false, null, config)
        assertEquals(AppLink.To(Destination.Session("s1")), inApp.link)
        assertNull(inApp.pushOpened)
        // Without a usable `odeon` link, the intent's address.
        assertEquals(AppLink.To(Destination.Place("p1")), LaunchIntent.read(null, fromNotification = false, "fete://place/p1", config).link)
    }

    @Test
    fun theNotificationKeyIsRandomPerInstallKeptAndComparedWhole() {
        val dir = Files.createTempDirectory("odeon-key-").toFile()
        val key = NotificationKey(dir.resolve("notification-key"))
        val value = key.value()
        assertTrue(value.length >= 32)
        assertTrue(key.matches(value))
        assertFalse(key.matches(value.dropLast(1)))
        assertFalse(key.matches(null))
        assertEquals(value, NotificationKey(dir.resolve("notification-key")).value())
        assertFalse(value == NotificationKey(Files.createTempDirectory("odeon-key-").toFile().resolve("notification-key")).value())
    }

    @Test
    fun deviceRetriesAreJitteredAndThePausedMarkOutlivesARebuiltStore() = runBlocking {
        val server = DeviceTest.FakeServer().apply { offline = true }
        val logs = Collections.synchronizedList(mutableListOf<String>())
        val identities = MemoryIdentityStore()
        fun devices(store: OfflineStore, random: Double) = DeviceSync(
            api = server, eventId = { "5adb5d25-9de6-45f9-992c-8ec6772c2dd5" }, store = store, identities = identities,
            profile = { com.openodeon.app.device.DeviceProfile("0.1.0", 1, "en", "Europe/Paris", null, false) },
            scope = scope, log = { logs += it }, random = { random },
        )
        val store = Fixtures.store()
        store.ensureDeviceId()
        devices(store, 0.75).start()
        withTimeout(5_000) { while (logs.none { "retry in" in it }) delay(10) }
        assertTrue(logs.toString(), logs.any { it.endsWith("retry in 33 s") })

        server.offline = false
        val first = devices(store, 0.5)
        first.sync()
        val id = identities.load()!!.id
        assertTrue("the install id is not logged", logs.none { id in it })
        first.deleteData()
        assertTrue(identities.paused())
        // The store is rebuilt (a corrupt file): the install stays off the server.
        val rebuilt = Fixtures.store()
        rebuilt.ensureDeviceId()
        val devicesBefore = server.devices.size
        devices(rebuilt, 0.5).sync()
        assertEquals(devicesBefore, server.devices.size)
    }
}
