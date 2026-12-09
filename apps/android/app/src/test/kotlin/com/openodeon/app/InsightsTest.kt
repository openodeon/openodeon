package com.openodeon.app

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.device.DeviceException
import com.openodeon.app.device.DeviceProfile
import com.openodeon.app.device.DeviceSync
import com.openodeon.app.device.MemoryIdentityStore
import com.openodeon.app.insights.ImpressionTimer
import com.openodeon.app.insights.Insights
import com.openodeon.app.push.PushMessage
import com.openodeon.app.sync.ContentBundle
import com.openodeon.app.sync.OfflineStore
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.StatKind
import java.io.ByteArrayInputStream
import java.io.File

/**
 * The event's statistics on the phone: the measurement setting read with the snapshot
 * and the question asked once, the calls recorded in order, the send (drain, post, ack, one at a
 * time) and the impression's viewability rule.
 */
class InsightsTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = scope.cancel()

    /** The test bundle with the snapshots' `app.measurement` set to [measurement] (absent: as bundled). */
    private fun bundle(measurement: String?) = ContentBundle { path ->
        val file = File(Fixtures.bundleDir, path)
        if (measurement == null || !path.endsWith("/snapshot.json")) return@ContentBundle file.inputStream()
        val doc = OpenodeonJson.parseToJsonElement(file.readText()).jsonObject
        val app = JsonObject(doc["app"]!!.jsonObject + ("measurement" to JsonPrimitive(measurement)))
        ByteArrayInputStream(JsonObject(doc + ("app" to app)).toString().encodeToByteArray())
    }

    private suspend fun model(measurement: String?, store: OfflineStore = Fixtures.store()): AppModel =
        AppModel(bundle(measurement), store, null, Fixtures.client, scope, { listOf("en") }).also { it.start() }

    private fun sync(store: OfflineStore, server: DeviceTest.FakeServer, online: () -> Boolean = { true }) = DeviceSync(
        api = server,
        eventId = { "5adb5d25-9de6-45f9-992c-8ec6772c2dd5" },
        store = store,
        identities = MemoryIdentityStore(),
        profile = { DeviceProfile("0.1.0", 1, "en", "Europe/Paris", null, false) },
        scope = scope,
        online = online,
    )

    /** Every count of [bodies] as `metric/kind/id` to its summed `n`. */
    private fun counts(bodies: List<String>): Map<String, Int> {
        val out = sortedMapOf<String, Int>()
        for (body in bodies) {
            for (hour in OpenodeonJson.parseToJsonElement(body).jsonObject["hours"]!!.jsonArray) {
                for (c in hour.jsonObject["counts"]!!.jsonArray) {
                    val o = c.jsonObject
                    val key = listOfNotNull(o["m"], o["k"], o["id"]).joinToString("/") { it.jsonPrimitive.content }
                    out[key] = (out[key] ?: 0) + o["n"]!!.jsonPrimitive.int
                }
            }
        }
        return out
    }

    private suspend fun count(store: OfflineStore, metric: String, kind: String?, id: String?) =
        store.run { countStat(metric, kind, id, System.currentTimeMillis()) }

    // ------------------------------------------------------------------ the setting and the question

    @Test
    fun theMeasurementIsReadWithTheSnapshotAndEachSettingShowsWhatItShould() = runBlocking {
        val choice = model("choice").state.value.measurement!!
        assertTrue(choice.counting && choice.switchShown && choice.switchOn && !choice.mustAsk)
        val always = model("always").state.value.measurement!!
        assertTrue(always.counting && !always.switchShown && !always.mustAsk)
        val off = model("off").state.value.measurement!!
        assertFalse(off.counting || off.switchShown || off.mustAsk)
        // Before any snapshot is stored nothing is counted.
        val empty = Fixtures.store().run { measurement() }
        assertEquals("off", empty.setting)
        assertFalse(empty.counting)
    }

    @Test
    fun askAsksOnceAndCountsOnlyAfterAYes() = runBlocking {
        val store = Fixtures.store()
        val m = model("ask", store)
        val first = m.state.value.measurement!!
        assertTrue(first.mustAsk)
        assertFalse(first.counting)
        assertFalse(count(store, "screen_view", "screen", "home"))

        m.setMeasurementChoice(false)
        val no = m.state.value.measurement!!
        assertFalse(no.mustAsk)
        assertTrue(no.switchShown)
        assertFalse(no.switchOn)
        // The answer stays across launches: the same store opened again asks nothing.
        assertFalse(model("ask", store).state.value.measurement!!.mustAsk)

        m.setMeasurementChoice(true)
        assertTrue(m.state.value.measurement!!.counting)
        assertTrue(count(store, "screen_view", "screen", "home"))
    }

    @Test
    fun turningTheSwitchOffDeletesWhatWasNotSent() = runBlocking {
        val store = Fixtures.store()
        val m = model("choice", store)
        assertTrue(count(store, "map_open", null, null))
        m.setMeasurementChoice(false)
        assertFalse(m.state.value.measurement!!.switchOn)
        m.setMeasurementChoice(true)
        assertNull(store.run { drainStats(System.currentTimeMillis()) })
    }

    @Test
    fun aGoPreviewCountsNothingAndShowsNoSwitch() = runBlocking {
        val store = Fixtures.store()
        store.run { markPreview() }
        val m = model("choice", store).state.value.measurement!!
        assertTrue(m.preview)
        assertFalse(m.counting || m.switchShown || m.mustAsk)
        assertFalse(count(store, "map_open", null, null))
    }

    // ------------------------------------------------------------------ recording

    @Test
    fun callsAreRecordedInOrderWithTheTimeTheyWereMade() = runBlocking {
        val store = Fixtures.store()
        model("choice", store)
        var clock = System.currentTimeMillis() - 60_000
        val sentNow = CompletableDeferred<Unit>()
        var backgroundSends = 0
        val insights = Insights(store, scope, sendNow = { sentNow.complete(Unit) }, sendInBackground = { backgroundSends++ }, now = { clock })
        insights.foreground()
        insights.screen("home")
        insights.view(StatKind.Session, "s1")
        clock += 10_000
        insights.background()
        // Back within 30 seconds: the same session.
        clock += 5_000
        insights.foreground()
        insights.impression("p-1")
        insights.click("p-1")
        insights.ticketClick()
        insights.mapOpen()
        insights.pushOpen("n-1")
        insights.screen("not a ref id") // refused by the store, logged and left out
        clock += 20_000
        insights.background()
        withTimeout(5_000) { sentNow.await() }
        withTimeout(5_000) { while (backgroundSends < 2) kotlinx.coroutines.delay(10) }

        val body = store.run { drainStats(System.currentTimeMillis()) }
        assertNotNull(body)
        val c = counts(listOf(body!!))
        assertEquals(1, c["session"])
        assertEquals(30, c["session_seconds"])
        assertEquals(1, c["screen_view/screen/home"])
        assertEquals(1, c["view/session/s1"])
        assertEquals(1, c["impression/partner/p-1"])
        assertEquals(1, c["click/partner/p-1"])
        assertEquals(1, c["ticket_click"])
        assertEquals(1, c["map_open"])
        assertEquals(1, c["push_open/push/n-1"])
        assertTrue(c.keys.none { it.contains("not a ref id") })
    }

    @Test
    fun anOpenedPushCountsUnderItsNotificationIdButNotATestOrAReminder() {
        assertEquals("n-1", PushMessage.openedId("""{"v":1,"notificationId":"n-1","eventId":"e"}"""))
        assertNull(PushMessage.openedId("""{"v":1,"notificationId":"n-1","eventId":"e","test":true}"""))
        assertNull(PushMessage.openedId("""{"v":1,"link":{"kind":"entity","entity":"session","id":"s1"}}"""))
        assertNull(PushMessage.openedId(null))
    }

    // ------------------------------------------------------------------ sending

    @Test
    fun aSendDrainsPostsAndAcknowledges() = runBlocking {
        val store = Fixtures.store()
        model("choice", store)
        val server = DeviceTest.FakeServer()
        val devices = sync(store, server)
        devices.sync()
        count(store, "screen_view", "screen", "home")
        count(store, "screen_view", "screen", "home")
        assertEquals(1, devices.sendStats())
        assertEquals(mapOf("screen_view/screen/home" to 2), counts(server.stats))
        // Acknowledged: nothing left, and a second send posts nothing.
        assertNull(store.run { drainStats(System.currentTimeMillis()) })
        assertEquals(0, devices.sendStats())
        assertEquals(1, server.stats.size)
    }

    @Test
    fun aFailedSendKeepsTheCountsForTheNextOne() = runBlocking {
        val store = Fixtures.store()
        model("choice", store)
        val server = DeviceTest.FakeServer()
        val devices = sync(store, server)
        devices.sync()
        count(store, "map_open", null, null)
        server.refuseStats = DeviceException(500, "internal")
        assertEquals(0, devices.sendStats())
        assertTrue(server.stats.isEmpty())
        count(store, "map_open", null, null)
        assertEquals(1, devices.sendStats())
        assertEquals(mapOf("map_open" to 2), counts(server.stats))
    }

    @Test
    fun nothingIsSentUnregisteredOfflineOrWithCountingOff() = runBlocking {
        val store = Fixtures.store()
        val m = model("choice", store)
        val server = DeviceTest.FakeServer()
        var online = true
        val devices = sync(store, server) { online }
        count(store, "map_open", null, null)
        assertEquals(0, devices.sendStats()) // not registered yet
        devices.sync()
        online = false
        assertEquals(0, devices.sendStats())
        online = true
        m.setMeasurementChoice(false)
        assertEquals(0, devices.sendStats())
        assertTrue(server.stats.isEmpty())
    }

    @Test
    fun sendsRunOneAtATimeSoNoCountIsPostedTwice() = runBlocking {
        val store = Fixtures.store()
        model("choice", store)
        val server = DeviceTest.FakeServer().apply { statsDelayMs = 200 }
        val devices = sync(store, server)
        devices.sync()
        repeat(3) { count(store, "ticket_click", null, null) }
        val sent = (1..4).map { scope.async { devices.sendStats() } }.awaitAll()
        assertEquals(1, sent.sum())
        assertEquals(mapOf("ticket_click" to 3), counts(server.stats))
    }

    // ------------------------------------------------------------------ impressions

    @Test
    fun anImpressionNeedsHalfTheLogoForOneSecondWithoutABreak() = runTest {
        var earned = 0
        val timer = ImpressionTimer(backgroundScope, { earned++ })
        timer.update(0.6f)
        advanceTimeBy(999)
        runCurrent()
        assertEquals(0, earned)
        // A break restarts the second.
        timer.update(0.49f)
        timer.update(0.5f)
        advanceTimeBy(999)
        runCurrent()
        assertEquals(0, earned)
        // Moving while visible keeps the second running.
        timer.update(0.9f)
        advanceTimeBy(2)
        runCurrent()
        assertEquals(1, earned)
        assertTrue(timer.earned)
        // Once per screen view: what follows changes nothing.
        timer.update(0f)
        timer.update(1f)
        advanceTimeBy(5_000)
        runCurrent()
        assertEquals(1, earned)
    }

    @Test
    fun aLogoNeverHalfVisibleEarnsNothing() = runTest {
        var earned = 0
        val timer = ImpressionTimer(backgroundScope, { earned++ })
        timer.update(0.3f)
        advanceTimeBy(10_000)
        runCurrent()
        assertEquals(0, earned)
        assertFalse(timer.earned)
    }
}
