package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import com.openodeon.app.go.DraftClient
import com.openodeon.app.go.DraftSource
import com.openodeon.app.go.GoError
import com.openodeon.app.go.GoLink
import com.openodeon.app.sync.BundleManifest
import com.openodeon.app.sync.SyncClient
import com.openodeon.app.sync.SyncException
import com.openodeon.app.sync.Syncer
import com.openodeon.app.sync.decodeSnapshot
import com.openodeon.app.sync.sha256
import com.openodeon.core.syncRequestPointer
import com.openodeon.generated.AppDensity
import com.openodeon.generated.AppFontDesign
import com.openodeon.generated.AppMeasurement
import com.openodeon.generated.AppTheme
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.SnapshotApp
import com.openodeon.generated.SnapshotAppNavigation
import com.openodeon.generated.ThemeColors
import com.openodeon.generated.ThemeMotion
import java.util.Collections

/**
 * openodeon Go: preview links in both forms, the draft client's answers, the draft as a
 * sync round's snapshot through the Rust store, and the `draft` live event.
 */
class GoTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val stub = Stub()
    private val token = "0b7c2f3e-6f1a-4d0e-9c5b-2d1e8f7a6b5c.1795000000.c2lnbmF0dXJl"

    @After
    fun tearDown() = scope.cancel()

    // ------------------------------------------------------------------ the launch screen

    private fun app(splashId: String? = null, splashColor: String? = null, background: String? = null) = SnapshotApp(
        splashId = splashId,
        splashColor = splashColor,
        homeScreenId = "home",
        navigation = SnapshotAppNavigation(tabs = emptyList(), more = emptyList()),
        theme = AppTheme(colors = ThemeColors(background = background), density = AppDensity.Regular, fontDesign = AppFontDesign.Default, motion = ThemeMotion.Full),
        measurement = AppMeasurement.Choice,
    )

    // ------------------------------------------------------------------ links

    @Test
    fun aLinkIsTheBaseAndAnOpaqueToken() {
        val https = GoLink.parse("https://events.example.org/go/$token")!!
        assertEquals("https://events.example.org/", https.base.toString())
        assertEquals(token, https.token)
        assertEquals("events.example.org", https.host)
        assertEquals("https://events.example.org/go/$token", https.address)

        val http = GoLink.parse("  http://localhost:3000/go/$token\n")!!
        assertEquals("http://localhost:3000/", http.base.toString())
        assertEquals("localhost:3000", http.host)
        assertEquals("http://localhost:3000/go/$token", http.address)
    }

    @Test
    fun anythingElseIsNoLink() {
        for (text in listOf(
            null, "", "   ", "hello", "go/abc", "https://example.org", "https://example.org/go", "https://example.org/go/",
            "https://example.org/foo/abc", "https://example.org/go/abc/more", "ftp://example.org/go/abc", "mailto:go@example.org",
            "openodeon-go://open", "openodeon-go://open?link=", "openodeon-go://open?link=hello", "openodeon-go://open?other=https%3A%2F%2Fexample.org%2Fgo%2Fabc",
            "myfest://session/42",
        )) {
            assertNull(text, GoLink.parse(text))
        }
    }

    // ------------------------------------------------------------------ the draft client

    private val snapshot: ByteArray get() = Fixtures.data("en", "snapshot.json")

    private fun drafts() = DraftClient(SyncClient("https://odeon.test".toHttpUrl(), Fixtures.client, stub.client()), token, stub.client())

    private fun ok(body: ByteArray, etag: String = sha256(body)) = Stub.Reply(200, body, mapOf("ETag" to "\"$etag\""))

    private fun error(status: Int, code: String) = Stub.Reply(status, Fixtures.json("error" to mapOf("code" to code)))

    @Test
    fun aBodyThatDoesNotHashToItsETagIsRefused() = runBlocking {
        stub.handler = { ok(snapshot, etag = sha256("something else".encodeToByteArray())) }
        expect<SyncException.SnapshotMismatch> { drafts().draft("en") }
        stub.handler = { Stub.Reply(200, snapshot) }
        val missing = expect<SyncException.SnapshotMismatch> { drafts().draft("en") }
        assertEquals(GoError.Offline, GoError.of(missing))
    }

    // ------------------------------------------------------------------ the draft in a sync round

    /**
     * The draft through the store and the model as Go builds them: nothing seeded, the draft
     * stored under its ETag, feeds read with its edition, a `draft` event asking again with
     * If-None-Match, a changed draft re-rendered, and an expired link reported.
     */
    @Test
    fun theDraftIsTheSnapshotOfARound() = runBlocking {
        val store = Fixtures.store()
        val ended = Collections.synchronizedList(mutableListOf<GoError>())
        var current = snapshot
        val feeds = Fixtures.serveBundle()
        stub.handler = { r: Request ->
            when (r.url.encodedPath) {
                "/v1/app/draft" -> if (r.header("If-None-Match") == "\"${sha256(current)}\"") Stub.Reply(304, ByteArray(0)) else ok(current)
                else -> feeds(r)
            }
        }
        val sync = SyncClient("https://odeon.test".toHttpUrl(), Fixtures.client, stub.client())
        val first = decodeSnapshot(snapshot)
        val model = AppModel(
            bundle = null,
            store = store,
            syncer = Syncer(sync, store, DraftSource(DraftClient(sync, token, stub.client())) { ended += it }),
            client = Fixtures.client,
            scope = scope,
            preferredLanguages = { listOf("en-GB") },
            manifest = BundleManifest(apiUrl = "https://odeon.test", event = first.event.id, defaultLocale = first.event.defaultLocale, locales = first.event.enabledLocales),
            liveWithoutEdition = true,
        )
        model.start()
        assertNull("nothing is seeded", model.state.value.snapshot)
        model.refresh()
        assertEquals(sha256(snapshot), model.state.value.snapshotName)
        assertEquals("remote", model.state.value.snapshotSource)
        assertTrue(stub.paths().any { it.startsWith("feeds/") })

        // Nothing changed: a 304, and the same snapshot.
        stub.requests.clear()
        model.onLiveSync(syncRequestPointer())
        model.refresh()
        assertEquals(sha256(snapshot), model.state.value.snapshotName)
        assertTrue(stub.requests.any { it.url.encodedPath == "/v1/app/draft" && it.header("If-None-Match") != null })

        // An edit in the admin: the next draft replaces it.
        val doc = OpenodeonJson.parseToJsonElement(snapshot.decodeToString()).jsonObject
        val edited = JsonObject(doc + ("strings" to Fixtures.obj("go.test" to "edited"))).toString().encodeToByteArray()
        current = edited
        model.onLiveSync(syncRequestPointer())
        withTimeout(10_000) { model.state.first { it.snapshotName == sha256(edited) } }
        assertEquals("edited", model.state.value.snapshot!!.strings["go.test"])

        // The link expires.
        stub.handler = { error(410, "preview_token_expired") }
        model.refresh()
        assertEquals(listOf(GoError.Expired), ended.toList())
        assertNotNull("the last draft stays", model.state.value.snapshot)
    }

    // ------------------------------------------------------------------ the preview button

    private suspend inline fun <reified T : Throwable> expect(crossinline block: suspend () -> Unit): T {
        try {
            block()
        } catch (e: Throwable) {
            if (e is T) return e
            throw e
        }
        fail("expected ${T::class.simpleName}")
        error("unreachable")
    }
}
