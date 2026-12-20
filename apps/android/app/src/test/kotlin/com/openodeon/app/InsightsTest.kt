package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.device.DeviceProfile
import com.openodeon.app.device.DeviceSync
import com.openodeon.app.device.MemoryIdentityStore
import com.openodeon.app.sync.ContentBundle
import com.openodeon.app.sync.OfflineStore
import com.openodeon.generated.OpenodeonJson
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

    // ------------------------------------------------------------------ recording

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

    // ------------------------------------------------------------------ impressions
}
