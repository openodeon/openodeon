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
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import com.openodeon.app.go.Draft
import com.openodeon.app.go.DraftClient
import com.openodeon.app.go.DraftSource
import com.openodeon.app.go.GoButtonPlacement
import com.openodeon.app.go.GoError
import com.openodeon.app.go.GoLaunch
import com.openodeon.app.go.GoLink
import com.openodeon.app.go.ShakeDetector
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
import com.openodeon.generated.MediaUpsert
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.SnapshotApp
import com.openodeon.generated.SnapshotAppNavigation
import com.openodeon.generated.ThemeColors
import com.openodeon.generated.ThemeMotion
import java.net.URLEncoder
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

    @Test
    fun aDraftWithoutALaunchScreenShowsNoneWhenItOpens() {
        val launch = GoLaunch.of(app(background = "#101010"), emptyMap())
        assertFalse(launch.customised)
        assertNull(launch.imageId)
        // From the menu it is the theme's background, else the shell's.
        assertEquals("#101010", launch.background)
        assertNull(GoLaunch.of(app(), emptyMap()).background)
        assertFalse(GoLaunch.of(null, emptyMap()).customised)
    }

    @Test
    fun theLaunchBackgroundWinsOverTheThemesAndTheImageIsTheStoresItem() {
        val id = "3ed1a000-0000-4000-8000-000000000009"
        val item = OpenodeonJson.decodeFromString(
            MediaUpsert.serializer(),
            """{"id":"$id","fileId":"f1e00000-0000-4000-8000-000000000001","contentType":"image/png","size":10,"url":"https://odeon.test/media/a","schemaVersion":1,"updatedAt":"2026-01-01T00:00:00Z"}""",
        )
        val colour = GoLaunch.of(app(splashColor = "#146EB4", background = "#101010"), emptyMap())
        assertTrue(colour.customised)
        assertEquals("#146EB4", colour.background)
        // The item comes with the first sync round: until then the id alone.
        val waiting = GoLaunch.of(app(splashId = id), emptyMap())
        assertTrue(waiting.customised)
        assertEquals(id, waiting.imageId)
        assertNull(waiting.image)
        assertEquals(item, GoLaunch.of(app(splashId = id), mapOf(id to item)).image)
    }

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
    fun aBaseUnderAPathPrefixKeepsIt() {
        val link = GoLink.parse("https://example.org/odeon/api/go/$token/?utm=qr#top")!!
        assertEquals("https://example.org/odeon/api/", link.base.toString())
        assertEquals(token, link.token)
        assertEquals("https://example.org/odeon/api/go/$token", link.address)
        // The API's own paths go under the prefix.
        val sync = SyncClient(link.base, Fixtures.client, stub.client())
        assertEquals("/odeon/api/v1/app/draft", sync.url("app/draft", emptyMap()).encodedPath)
        assertEquals("/v1/app/draft", SyncClient(GoLink.parse("http://10.0.2.2:3000/go/t")!!.base, Fixtures.client, stub.client()).url("app/draft", emptyMap()).encodedPath)
    }

    @Test
    fun theSchemeFormCarriesTheAddress() {
        val address = "http://localhost:3000/go/$token"
        val link = GoLink.parse("openodeon-go://open?link=${URLEncoder.encode(address, "UTF-8")}")!!
        assertEquals(GoLink.parse(address), link)
        val https = GoLink.parse("OPENODEON-GO://open?x=1&link=https%3A%2F%2Fexample.org%2Fodeon%2Fgo%2Fabc")!!
        assertEquals("https://example.org/odeon/", https.base.toString())
        assertEquals("abc", https.token)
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

    @Test
    fun anOrderOrTicketLinkIsAClaimNotAPreviewLink() {
        val token = "0b000000-0000-4000-8000-000000000001.AAAAAAAAAAAAAAAAAAAAAA"
        assertEquals(com.openodeon.app.navigation.AppLink.Claim(com.openodeon.app.navigation.ClaimKind.Order, token), GoLink.claim("openodeon-go://order/$token"))
        assertEquals(com.openodeon.app.navigation.AppLink.BadClaim(com.openodeon.app.navigation.ClaimKind.Ticket), GoLink.claim("openodeon-go://ticket/nope"))
        assertNull(GoLink.claim("openodeon-go://open?link=https%3A%2F%2Fodeon.test%2Fgo%2Ft"))
        assertNull(GoLink.claim("openodeon://order/$token"))
        assertNull(GoLink.parse("openodeon-go://order/$token"))
    }

    @Test
    fun aStoreFilePerServerAndEvent() {
        val a = GoLink.parse("https://a.example.org/go/t1")!!
        val sameServer = GoLink.parse("https://a.example.org/go/t2")!!
        val b = GoLink.parse("https://b.example.org/go/t1")!!
        assertEquals(a.storeFileName("e1"), sameServer.storeFileName("e1"))
        assertTrue(a.storeFileName("e1") != b.storeFileName("e1"))
        assertTrue(a.storeFileName("e1") != a.storeFileName("e2"))
        // Two installs on one machine differ by their port, or by the path the API is under.
        val local = listOf("http://localhost:3000/go/t1", "http://localhost:3700/go/t1", "http://localhost:3000/odeon/go/t1")
        assertEquals(3, local.map { GoLink.parse(it)!!.storeFileName("e1") }.toSet().size)
        assertTrue(a.storeFileName("../x").matches(Regex("go-[0-9a-f]{12}-___x\\.sqlite")))
    }

    // ------------------------------------------------------------------ the draft client

    private val snapshot: ByteArray get() = Fixtures.data("en", "snapshot.json")

    private fun drafts() = DraftClient(SyncClient("https://odeon.test".toHttpUrl(), Fixtures.client, stub.client()), token, stub.client())

    private fun ok(body: ByteArray, etag: String = sha256(body)) = Stub.Reply(200, body, mapOf("ETag" to "\"$etag\""))

    private fun error(status: Int, code: String) = Stub.Reply(status, Fixtures.json("error" to mapOf("code" to code)))

    @Test
    fun aDraftIsCheckedAgainstItsETag() = runBlocking {
        stub.handler = { ok(snapshot) }
        val draft = drafts().draft("en") as Draft.Fresh
        assertEquals(sha256(snapshot), draft.name)
        assertArrayEquals(snapshot, draft.data)
        val r = stub.requests.single()
        assertEquals("/v1/app/draft", r.url.encodedPath)
        assertEquals(token, r.url.queryParameter("token"))
        assertEquals("en", r.url.queryParameter("locale"))
        assertEquals(Fixtures.client.header, r.header(ClientInfo.HEADER_NAME))
        assertNull(r.header("If-None-Match"))

        // Without a locale: the event's default.
        drafts().draft(null)
        assertNull(stub.requests.last().url.queryParameter("locale"))
    }

    @Test
    fun aBodyThatDoesNotHashToItsETagIsRefused() = runBlocking {
        stub.handler = { ok(snapshot, etag = sha256("something else".encodeToByteArray())) }
        expect<SyncException.SnapshotMismatch> { drafts().draft("en") }
        stub.handler = { Stub.Reply(200, snapshot) }
        val missing = expect<SyncException.SnapshotMismatch> { drafts().draft("en") }
        assertEquals(GoError.Offline, GoError.of(missing))
    }

    /** Caddy's `encode` compresses the answer and sends `"<sha256>-gzip"`; the body read is decoded. */
    @Test
    fun anETagMarkedWithAContentCodingNamesTheSameBytes() = runBlocking {
        for (coding in listOf("gzip", "zstd", "br")) {
            stub.handler = { ok(snapshot, etag = "${sha256(snapshot)}-$coding") }
            assertEquals(sha256(snapshot), (drafts().draft("en") as Draft.Fresh).name)
        }
        stub.handler = { ok(snapshot, etag = "${sha256("something else".encodeToByteArray())}-gzip") }
        val other = expect<SyncException.SnapshotMismatch> { drafts().draft("en") }
        assertEquals(GoError.Offline, GoError.of(other))
    }

    @Test
    fun anUnchangedDraftIs304() = runBlocking {
        val name = sha256(snapshot)
        stub.handler = { r -> if (r.header("If-None-Match") == "\"$name\"") Stub.Reply(304, ByteArray(0)) else ok(snapshot) }
        assertEquals(Draft.NotModified, drafts().draft("en", stored = name))
        assertTrue(drafts().draft("en", stored = "0".repeat(64)) is Draft.Fresh)
    }

    @Test
    fun errorsSayWhyAPreviewDoesNotOpen() = runBlocking {
        val cases = listOf(
            error(401, "preview_token_invalid") to GoError.Invalid,
            error(404, "event_not_found") to GoError.Invalid,
            error(410, "preview_token_expired") to GoError.Expired,
            error(500, "internal") to GoError.Offline,
        )
        for ((reply, expected) in cases) {
            stub.handler = { reply }
            val e = expect<SyncException.Http> { drafts().draft("en") }
            assertEquals(reply.status, e.status)
            assertEquals(expected, GoError.of(e))
        }
        assertEquals("preview_token_expired", run {
            stub.handler = { error(410, "preview_token_expired") }
            expect<SyncException.Http> { drafts().draft("en") }.code
        })
        stub.handler = null
        assertEquals(GoError.Offline, GoError.of(expect<java.io.IOException> { drafts().draft("en") }))
        assertTrue(GoError.Expired.forgetsLink && GoError.Invalid.forgetsLink)
        assertTrue(!GoError.Offline.forgetsLink && !GoError.Unsupported.forgetsLink)
    }

    @Test
    fun theDraftSendsTheCapsListAfterCapsUnknown() = runBlocking {
        stub.handler = { r -> if (r.url.queryParameter("caps") == null) error(400, "caps_unknown") else ok(snapshot) }
        assertTrue(drafts().draft("en") is Draft.Fresh)
        assertEquals(listOf(null, Fixtures.client.caps), stub.requests.map { it.url.queryParameter("caps") })
    }

    @Test
    fun theLiveStreamIsTheLinks() {
        val url = drafts().liveUrl()
        assertEquals("/v1/app/draft/live", url.encodedPath)
        assertEquals(token, url.queryParameter("token"))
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

    @Test
    fun theButtonRestsAgainstASideAndADragEndsOnTheNearerOne() {
        val right = GoButtonPlacement(right = true, height = 0.5f)
        assertEquals(366f, right.centerX(400f, diameter = 48f, margin = 10f))
        assertEquals(400f, right.centerY(800f, diameter = 48f, margin = 10f))
        val left = GoButtonPlacement(right = false, height = 0f)
        assertEquals(34f, left.centerX(400f, 48f, 10f))
        assertEquals(34f, left.centerY(800f, 48f, 10f))

        assertEquals(GoButtonPlacement(right = false, height = 0.5f), GoButtonPlacement.nearest(150f, 400f, 400f, 800f, 48f, 10f))
        // Flung past the corner: the corner.
        assertEquals(GoButtonPlacement(right = true, height = 0f), GoButtonPlacement.nearest(900f, -200f, 400f, 800f, 48f, 10f))
        // A room too small to travel in.
        assertEquals(0f, GoButtonPlacement.nearest(10f, 10f, 60f, 60f, 48f, 10f).height)
    }

    @Test
    fun aShakeIsTheDeviceThrownBackAndForth() {
        val ms = 1_000_000L
        val detector = ShakeDetector()
        // At rest, flat then upright: gravity on one axis, nothing reverses.
        for (i in 0 until 200) assertFalse(detector.sample(0f, 0f, 9.81f, i * 20 * ms))
        for (i in 200 until 400) assertFalse(detector.sample(0.3f, 9.81f, 0.2f, i * 20 * ms))
        // One hard push, as when it is set down.
        assertFalse(detector.sample(25f, 0f, 9.81f, 8_100 * ms))
        // Turned over slowly: a reversal now and then is not a shake.
        var t = 10_000 * ms
        for (i in 0 until 6) {
            assertFalse(detector.sample(if (i % 2 == 0) 20f else -20f, 0f, 0f, t))
            t += 800 * ms
        }
        // Shaken: alternating swings a tenth of a second apart, once per gesture.
        t = 20_000 * ms
        val fired = (0 until 12).count { i ->
            detector.sample(if (i % 2 == 0) 22f else -22f, 1f, 9.81f, t + i * 100 * ms)
        }
        assertEquals(1, fired)
        // And again after a rest.
        t = 30_000 * ms
        assertTrue((0 until 6).any { i -> detector.sample(0f, if (i % 2 == 0) 22f else -22f, 0f, t + i * 100 * ms) })
    }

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
