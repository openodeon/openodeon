package com.openodeon.app

import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import com.openodeon.app.sync.ApiAddress
import com.openodeon.app.sync.PointerSource
import com.openodeon.app.sync.SyncClient
import com.openodeon.app.sync.Syncer
import com.openodeon.core.SyncRequest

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
}
