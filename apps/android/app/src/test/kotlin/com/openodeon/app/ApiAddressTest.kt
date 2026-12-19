package com.openodeon.app

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.content.MediaUrls
import com.openodeon.app.device.DeviceClient
import com.openodeon.app.device.DeviceException
import com.openodeon.app.device.DeviceIdentity
import com.openodeon.app.device.DeviceProfile
import com.openodeon.app.sync.ApiAddress
import com.openodeon.app.sync.PointerSource
import com.openodeon.app.sync.SyncClient
import com.openodeon.app.sync.SyncException
import com.openodeon.app.sync.Syncer
import com.openodeon.core.SyncRequest
import com.openodeon.generated.MediaUpsert
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.util.Collections

/**
 * The API address: where a launch starts, a move offered by the pointer taken only
 * after the offered address answered the pointer, kept for the next launch, and an old install's
 * `308` followed to the new one, whose pointer then moves the app; the event named on every
 * request, device calls that do not follow a redirect, and a round that gets no answer at all
 * falling back to the built address for that round only.
 */
class ApiAddressTest {
    private val event = "5adb5d25-9de6-45f9-992c-8ec6772c2dd5"
    private val stub = Stub()
    private val servers = mutableListOf<HttpServer>()

    @After
    fun tearDown() = servers.forEach { it.stop(0) }

    private fun pointer(apiUrl: String? = null) =
        """{"name":"${"a".repeat(64)}","proto":1,"minSupportedBuild":0,"recommendedBuild":0${apiUrl?.let { ",\"apiUrl\":\"$it\"" } ?: ""}}"""

    private fun ok(apiUrl: String? = null) = Stub.Reply(body = pointer(apiUrl).encodeToByteArray())

    @Test
    fun launchStartsOnTheDevAddressThenTheKeptOneThenTheBundles() {
        val bundled = "https://api.example.net"
        assertEquals("http://10.0.2.2:3000/", ApiAddress.launch("http://10.0.2.2:3000", "https://festival.example/_/api", bundled).toString())
        assertEquals("https://festival.example/_/api", ApiAddress.launch("", "https://festival.example/_/api", bundled).toString())
        assertEquals("https://api.example.net/", ApiAddress.launch("", null, bundled).toString())
        // A kept address the core would not take from the bundle's is ignored.
        assertEquals("https://api.example.net/", ApiAddress.launch("", "http://festival.example", bundled).toString())
        assertEquals("https://api.example.net/", ApiAddress.launch("", "not an address", bundled).toString())
    }

    @Test
    fun movesOnlyAfterTheOfferedAddressAnsweredThePointer() = runBlocking {
        var kept: HttpUrl? = null
        var clock = 0L
        val address = ApiAddress("https://api.example.net".toHttpUrl(), keep = { kept = it }, now = { clock })
        val client = SyncClient(address, Fixtures.client, stub.client())
        val source = PointerSource(client, event)
        // The offered address does not answer: the app stays, and does not ask it again for an hour.
        stub.handler = { r -> if (r.url.host == "api.example.net") ok("https://festival.example/_/api") else null }
        source.check("en", null)
        assertEquals("https://api.example.net/", address.url.toString())
        assertNull(kept)
        assertEquals(listOf("api.example.net", "festival.example"), stub.requests.map { it.url.host })
        stub.handler = { r -> if (r.url.host == "api.example.net") ok("https://festival.example/_/api") else ok("https://festival.example/_/api") }
        source.check("en", null)
        assertEquals(listOf("api.example.net"), stub.requests.map { it.url.host })
        assertEquals("https://api.example.net/", address.url.toString())
        // An hour later it is asked again, answers, and the app moves.
        clock += ApiAddress.RETRY_MS
        source.check("en", null)
        assertEquals("https://festival.example/_/api", address.url.toString())
        assertEquals("https://festival.example/_/api", kept.toString())
        assertEquals("/_/api/v1/snapshots/current", stub.requests.last().url.encodedPath)
        // Every client of the address follows it.
        stub.handler = { ok("https://festival.example/_/api") }
        source.check("en", null)
        assertEquals(listOf("festival.example"), stub.requests.map { it.url.host })
        assertEquals("https://festival.example/_/api/v1/live?edition=e", client.url("live", mapOf("edition" to "e")).toString())
    }

    @Test
    fun anHttpOfferFromHttpsIsRefusedWithoutAsking() = runBlocking {
        val address = ApiAddress("https://api.example.net".toHttpUrl())
        stub.handler = { ok("http://festival.example/_/api") }
        PointerSource(SyncClient(address, Fixtures.client, stub.client()), event).check("en", null)
        assertEquals("https://api.example.net/", address.url.toString())
        assertEquals(1, stub.requests.size)
        // Nor does anything but a pointer move it: the probe is never called for a refused offer.
        assertFalse(address.offer("http://festival.example", { error("not asked") }))
    }

    @Test
    fun aMoveIsKeptForTheNextLaunch() = runBlocking {
        val prefs = mutableMapOf<String, String>()
        val bundled = "https://api.example.net"
        fun launch() = ApiAddress(ApiAddress.launch("", prefs[event], bundled)!!, keep = { prefs[event] = ApiAddress.text(it) })
        val first = launch()
        assertTrue(first.offer("https://new.example.com", { true }))
        val second = launch()
        assertEquals("https://new.example.com/", second.url.toString())
        // Media of a development server named localhost go to the address as it is now.
        val address = ApiAddress("http://10.0.2.2:3000".toHttpUrl())
        val media = MediaUrls { address.url }
        val item = MediaUpsert(id = "m", fileId = "f", contentType = "image/png", size = 1, schemaVersion = 1, url = "http://localhost:3000/v1/media-files/o/m/s", updatedAt = "x")
        assertEquals("http://10.0.2.2:3000/v1/media-files/o/m/s", media.original(item))
        assertTrue(address.offer("http://10.0.2.3:3000", { true }))
        assertEquals("http://10.0.2.3:3000/v1/media-files/o/m/s", media.original(item))
    }

    @Test
    fun anOldInstallsRedirectLeadsToTheNewOneWhosePointerMovesTheApp() = runBlocking {
        val asked = Collections.synchronizedList(mutableListOf<String>())
        val new = server { ex ->
            asked += "new ${ex.requestURI.path}"
            reply(ex, 200, pointer("http://127.0.0.1:${ex.localAddress.port}/odeon"))
        }
        val newBase = "http://127.0.0.1:${new.address.port}/odeon"
        // The old install keeps the event's tombstone: every read of it is sent on, path and query.
        val old = server { ex ->
            asked += "old ${ex.requestURI.path}"
            ex.responseHeaders.add("Location", "$newBase${ex.requestURI.path}?${ex.requestURI.rawQuery}")
            reply(ex, 308, """{"error":{"code":"event_moved","apiUrl":"$newBase"}}""")
        }
        var kept: HttpUrl? = null
        val address = ApiAddress("http://127.0.0.1:${old.address.port}".toHttpUrl(), keep = { kept = it })
        val check = PointerSource(SyncClient(address, Fixtures.client, OkHttpClient()), event).check("en", null)
        assertEquals("a".repeat(64), check.name)
        assertEquals(newBase, ApiAddress.text(address.url))
        assertEquals(newBase, ApiAddress.text(kept!!))
        assertEquals(listOf("old /v1/snapshots/current", "new /odeon/v1/snapshots/current", "new /odeon/v1/snapshots/current"), asked.toList())
    }

    @Test
    fun everyRequestOfTheAppsClientsNamesTheEvent() = runBlocking {
        val address = ApiAddress("https://api.example.net".toHttpUrl(), event)
        stub.handler = { ok() }
        PointerSource(SyncClient(address, Fixtures.client, stub.client()), event).check("en", null)
        assertEquals(event, stub.requests.single().header(ApiAddress.EVENT_HEADER))
        stub.handler = { ok() }
        DeviceClient(address, Fixtures.client, stub.client()).update(DeviceIdentity("d", "secret"), DeviceProfile("0.1.0", 1, "en", null, null, false))
        assertEquals(event, stub.requests.single().header(ApiAddress.EVENT_HEADER))
        // An address without an event (openodeon Go's) sends none.
        stub.handler = { ok() }
        SyncClient("https://api.example.net".toHttpUrl(), Fixtures.client, stub.client()).pointer(event, "en")
        assertNull(stub.requests.single().header(ApiAddress.EVENT_HEADER))
    }

    @Test
    fun aDeviceCallIsNotSentOnByAMovedEventsRedirect() = runBlocking {
        val asked = Collections.synchronizedList(mutableListOf<String>())
        val new = server { ex ->
            asked += "new ${ex.requestURI.path}"
            reply(ex, 204, "")
        }
        val old = server { ex ->
            asked += "old ${ex.requestURI.path} ${ex.requestHeaders.getFirst(ApiAddress.EVENT_HEADER)}"
            ex.responseHeaders.add("Location", "http://127.0.0.1:${new.address.port}${ex.requestURI.path}")
            reply(ex, 308, """{"error":{"code":"event_moved"}}""")
        }
        val address = ApiAddress("http://127.0.0.1:${old.address.port}".toHttpUrl(), event)
        val failed = runCatching {
            DeviceClient(address, Fixtures.client, OkHttpClient()).update(DeviceIdentity("d", "secret"), DeviceProfile("0.1.0", 1, "en", null, null, false))
        }.exceptionOrNull()
        assertEquals(308, (failed as DeviceException).status)
        assertEquals("event_moved", failed.code)
        assertEquals(listOf("old /v1/devices/d $event"), asked.toList())
    }

    @Test
    fun aRoundWithNoAnswerFallsBackToTheBuiltAddressAfterOneRetry() = runBlocking {
        var kept: HttpUrl? = null
        val address = ApiAddress("https://festival.example/_/api".toHttpUrl(), event, keep = { kept = it }, built = "https://api.example.net".toHttpUrl())
        val client = SyncClient(address, Fixtures.client, stub.client())
        val source = PointerSource(client, event)
        // The domain gets no answer, twice; the built address answers, and offers itself back.
        stub.handler = { r -> if (r.url.host == "api.example.net") ok("https://api.example.net") else null }
        source.check("en", null)
        assertEquals(listOf("festival.example", "festival.example", "api.example.net"), stub.requests.map { it.url.host })
        assertEquals("https://api.example.net/", address.url.toString())
        assertEquals("https://festival.example/_/api", ApiAddress.text(address.kept))
        // The rest of the round reads it, and nothing is kept.
        assertEquals("api.example.net", client.url("feeds/sessions", emptyMap()).host)
        assertNull(kept)
        // A round that only reads feeds (a live hint) starts on the kept address too.
        Syncer(client, Fixtures.store(), event).sync("en", SyncRequest(pointer = false, feeds = listOf("sessions"), linked = emptyList()))
        assertEquals("https://festival.example/_/api", ApiAddress.text(address.url))
        source.check("en", null)
        assertEquals("https://api.example.net/", address.url.toString())
        // The next round tries the kept address first again.
        stub.handler = { ok() }
        source.check("en", null)
        assertEquals(listOf("festival.example"), stub.requests.map { it.url.host })
        assertEquals("https://festival.example/_/api", ApiAddress.text(address.url))
        assertNull(kept)
    }

    @Test
    fun a4xxWithoutAnErrorCodeIsAnotherWebHostsAndFallsBack() = runBlocking {
        val address = ApiAddress("https://festival.example/_/api".toHttpUrl(), event, built = "https://api.example.net".toHttpUrl())
        // The domain now leads to a web host that knows no /_/api: its own 404 page.
        stub.handler = { r -> if (r.url.host == "api.example.net") ok() else Stub.Reply(status = 404, body = "<html>Not found</html>".encodeToByteArray()) }
        PointerSource(SyncClient(address, Fixtures.client, stub.client()), event).check("en", null)
        assertEquals(listOf("festival.example", "api.example.net"), stub.requests.map { it.url.host })
        assertEquals("https://api.example.net/", address.url.toString())
        assertEquals("https://festival.example/_/api", ApiAddress.text(address.kept))
    }

    @Test
    fun theServersHttpAnswerNeverFallsBack() = runBlocking {
        for ((status, code) in listOf(404 to "event_not_found", 503 to "organization_suspended", 308 to "event_moved", 502 to null)) {
            val address = ApiAddress("https://festival.example/_/api".toHttpUrl(), event, built = "https://api.example.net".toHttpUrl())
            val body = if (code == null) "" else "{\"error\":{\"code\":\"$code\"}}"
            stub.handler = { r -> if (r.url.host == "api.example.net") ok() else Stub.Reply(status = status, body = body.encodeToByteArray()) }
            val failed = runCatching { PointerSource(SyncClient(address, Fixtures.client, stub.client()), event).check("en", null) }.exceptionOrNull()
            assertEquals("$status", status, (failed as SyncException.Http).status)
            assertEquals("$status", listOf("festival.example"), stub.requests.map { it.url.host })
            assertEquals("https://festival.example/_/api", ApiAddress.text(address.url))
        }
    }

    @Test
    fun aClosedPortFallsBackAndTheBuiltAddressFailingTooFailsTheRound() = runBlocking {
        val closed = ServerSocket(0).use { it.localPort }
        val built = server { ex -> reply(ex, 200, pointer()) }
        val address = ApiAddress(
            "http://127.0.0.1:$closed".toHttpUrl(),
            event,
            built = "http://127.0.0.1:${built.address.port}".toHttpUrl(),
        )
        val source = PointerSource(SyncClient(address, Fixtures.client, OkHttpClient()), event)
        assertEquals("a".repeat(64), source.check("en", null).name)
        assertEquals(built.address.port, address.url.port)
        // Neither answers: the round fails with the kept address's error, on the kept address.
        built.stop(0)
        val failed = runCatching { source.check("en", null) }.exceptionOrNull()
        assertTrue(failed is java.io.IOException && failed !is SyncException)
        assertEquals(closed, address.url.port)
        // Without a built address there is nothing to fall back to.
        val alone = ApiAddress("http://127.0.0.1:$closed".toHttpUrl(), event)
        assertTrue(runCatching { PointerSource(SyncClient(alone, Fixtures.client, OkHttpClient()), event).check("en", null) }.isFailure)
        assertEquals(closed, alone.url.port)
    }

    private fun reply(ex: HttpExchange, status: Int, text: String) {
        val body = text.encodeToByteArray()
        ex.responseHeaders.add("Content-Type", "application/json")
        ex.sendResponseHeaders(status, if (body.isEmpty()) -1 else body.size.toLong())
        ex.responseBody.use { it.write(body) }
    }

    private fun server(handle: (HttpExchange) -> Unit): HttpServer =
        HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/") { ex -> handle(ex) }
            start()
            servers += this
        }
}
