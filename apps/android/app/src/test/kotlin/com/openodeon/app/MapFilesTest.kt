package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.map.MapColors
import com.openodeon.app.map.StoreMapSource
import com.openodeon.app.sync.ApiAddress
import com.openodeon.app.sync.BundleManifest
import com.openodeon.app.sync.ContentBundle
import com.openodeon.app.sync.MapFiles
import com.openodeon.app.sync.OfflineStore
import com.openodeon.app.sync.sha256
import com.openodeon.generated.OpenodeonJson
import java.io.File
import java.nio.file.Files

/**
 * The maps' offline files (sync/MapFiles) against the Rust store and a stubbed server: styles
 * fetched and kept by name, files downloaded beside the store and recorded, the style drawn from
 * them once all are there, resuming a cut download, a file that does not hash to its name, the
 * metered-network policy, a full disk, files a new style no longer names, and seeding from a
 * bundle.
 */
class MapFilesTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val stub = Stub()
    private val api = "https://odeon.test".toHttpUrl()

    @After
    fun tearDown() = scope.cancel()

    /** A tile file, an overlay image, and the `app` style that names both. */
    private class Fixture(seed: Int) {
        val tiles: ByteArray = ByteArray(200_000) { ((it * 31 + seed) % 251).toByte() }
        val tileName: String = sha256(tiles)
        val tilePath = "map-tiles/org1/$tileName.pmtiles"
        val image: ByteArray = ByteArray(5_000) { (it % 7 + seed).toByte() }
        val imagePath = "media/org1/m$seed/sig/w2048.webp"
        /** The style names each file by its path below its placeholder (`odeon://<path>`). */
        val style: ByteArray = (
            """{"version":8,"glyphs":"odeon://map/glyphs/{fontstack}/{range}.pbf","sprite":"odeon://map/sprite/sprite",""" +
                """"sources":{"basemap":{"type":"vector","url":"pmtiles://odeon://$tilePath","attribution":"© OpenStreetMap"},""" +
                """"overlay-plan":{"type":"image","url":"odeon://$imagePath","coordinates":[[0,1],[1,1],[1,0],[0,0]]},""" +
                """"features":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}}},"layers":[{"id":"background","type":"background"}]}"""
            ).encodeToByteArray()
        val styleName: String = sha256(style)
    }

    private fun fixture(seed: Int) = Fixture(seed)

    private fun mapsPage(vararg styles: String, cursor: String = "1", full: Boolean = true, day: Int = 1) = Fixtures.json(
        "proto" to 1, "collection" to "maps", "cursor" to cursor, "epoch" to 0, "full" to full,
        "upserts" to styles.mapIndexed { i, s ->
            Fixtures.obj(
                "id" to "map$i", "name" to "Map $i", "basemap" to "streets", "position" to i, "status" to "published",
                "schemaVersion" to 1, "updatedAt" to "2026-11-0${day + i}T00:00:00Z", "styles" to mapOf("app" to s),
            )
        },
        "tombstones" to emptyList<Any>(),
    )

    private suspend fun storeWith(vararg styles: String): OfflineStore {
        val store = Fixtures.store()
        store.run { setLocale("en") }
        val edition = Fixtures.putBundledSnapshot(store)
        store.applyFeed("en", edition, null, mapsPage(*styles))
        return store
    }

    private fun dir(): File = Files.createTempDirectory("odeon-maps-").toFile()

    private fun files(store: OfflineStore, dir: File, unmetered: Boolean = true, wanted: Boolean = true, reserve: Long = 0) = MapFiles(
        dir = dir, store = store, http = stub.client(), api = ApiAddress(api), client = Fixtures.client, scope = scope,
        wanted = { wanted }, unmetered = { unmetered }, reserveBytes = reserve,
    )

    /** The server: styles by name, files by path, honouring a byte range. */
    private fun serve(vararg fixtures: Fixture, corruptTiles: Boolean = false): (okhttp3.Request) -> Stub.Reply? = { r ->
        val path = r.url.encodedPath.removePrefix("/v1/")
        val byPath = fixtures.flatMap {
            listOf(
                "map-styles/${it.styleName}" to it.style,
                "map-tiles/org1/${it.tileName}.pmtiles" to (if (corruptTiles) it.tiles.reversedArray() else it.tiles),
                it.imagePath.replace("media/", "media-files/") to it.image,
            )
        }.toMap()
        byPath[path]?.let { body ->
            val range = r.header("Range")?.removePrefix("bytes=")?.removeSuffix("-")?.toIntOrNull()
            if (range != null) {
                Stub.Reply(206, body.copyOfRange(range, body.size), mapOf("Content-Range" to "bytes $range-${body.size - 1}/${body.size}"))
            } else {
                Stub.Reply(body = body)
            }
        } ?: Stub.Reply(404, "{}".encodeToByteArray())
    }

    @Test
    fun aRunKeepsTheStyleAndItsFilesAndTheStyleThenDrawsFromThem() = runBlocking {
        val f = fixture(1)
        val store = storeWith(f.styleName)
        val dir = dir()
        stub.handler = serve(f)
        val files = files(store, dir)
        val at = files.locations()
        assertNull("not stored before the run", store.run { mapStyleJson(f.styleName, at) })
        val status = files.update()
        assertNull(status.failed)
        assertArrayEquals(f.tiles, File(dir, f.tilePath).readBytes())
        assertArrayEquals(f.image, File(dir, f.imagePath).readBytes())
        val plan = store.run { mapFiles(files.apiBase) }
        assertTrue(plan.styles.isEmpty() && plan.download.isEmpty() && plan.stale.isEmpty())
        val drawn = store.run { mapStyleJson(f.styleName, at) }!!
        assertTrue(drawn.offline)
        assertTrue(drawn.json, drawn.json.contains("pmtiles://file://${dir.absolutePath}/${f.tilePath}"))
        assertTrue(drawn.json.contains("\"asset://map/sprite/sprite\""))
        assertTrue(drawn.json.contains("asset://map/glyphs/{fontstack}/{range}.pbf"))
        // A second run has nothing to fetch.
        stub.handler = serve(f)
        files.update()
        assertTrue(stub.paths().isEmpty())
    }

    @Test
    fun aCutDownloadResumesWithARangeRequest() = runBlocking {
        val f = fixture(2)
        val store = storeWith(f.styleName)
        val dir = dir()
        // What an interrupted run left: the style kept, half the tile file in its part.
        store.run { putMapStyle(f.styleName, f.style) }
        File(dir, f.tilePath + ".part").apply { parentFile!!.mkdirs(); writeBytes(f.tiles.copyOfRange(0, 80_000)) }
        stub.handler = serve(f)
        files(store, dir).update()
        val tileRequest = stub.requests.first { it.url.encodedPath.endsWith(".pmtiles") }
        assertEquals("bytes=80000-", tileRequest.header("Range"))
        assertArrayEquals(f.tiles, File(dir, f.tilePath).readBytes())
        assertFalse(File(dir, f.tilePath + ".part").exists())
    }

    @Test
    fun aTileFileThatDoesNotHashToItsNameIsNotKept() = runBlocking {
        val f = fixture(3)
        val store = storeWith(f.styleName)
        val dir = dir()
        stub.handler = serve(f, corruptTiles = true)
        val status = files(store, dir).update()
        assertNotNull(status.failed)
        assertFalse(File(dir, f.tilePath).exists())
        assertFalse(File(dir, f.tilePath + ".part").exists())
        assertEquals(listOf(f.tilePath), store.run { mapFiles("https://odeon.test") }.download.map { it.path }.filter { it == f.tilePath })
        // Drawn from the API meanwhile.
        assertFalse(store.run { mapStyleJson(f.styleName, MapFiles(dir, store, stub.client(), ApiAddress(api), Fixtures.client, scope, { true }, { true }).locations()) }!!.offline)
    }

    @Test
    fun onAMeteredNetworkTileFilesWaitUntilAMapIsOpened() = runBlocking {
        val f = fixture(4)
        val store = storeWith(f.styleName)
        val dir = dir()
        stub.handler = serve(f)
        val files = files(store, dir, unmetered = false)
        val status = files.update()
        assertEquals(1, status.deferred)
        assertTrue("the overlay image is small and downloads", File(dir, f.imagePath).isFile)
        assertFalse(File(dir, f.tilePath).exists())
        // An app without any map downloads nothing but styles.
        val other = dir()
        stub.handler = serve(f)
        files(storeWith(f.styleName), other, unmetered = true, wanted = false).update()
        assertFalse(File(other, f.imagePath).exists())
        // Opening a map lifts the policy.
        files.demand()
        stub.handler = serve(f)
        files.update()
        assertArrayEquals(f.tiles, File(dir, f.tilePath).readBytes())
    }

    @Test
    fun aFullDiskStopsTheRunAndKeepsNothingHalfWritten() = runBlocking {
        val f = fixture(5)
        val store = storeWith(f.styleName)
        val dir = dir()
        stub.handler = serve(f)
        val status = files(store, dir, reserve = Long.MAX_VALUE / 2).update()
        assertTrue(status.noSpace)
        assertFalse(File(dir, f.tilePath).exists())
        assertTrue(store.run { mapFiles("https://odeon.test") }.download.isNotEmpty())
    }

    @Test
    fun filesANewStyleNoLongerNamesAreDeleted() = runBlocking {
        val old = fixture(6)
        val new = fixture(7)
        val store = storeWith(old.styleName)
        val dir = dir()
        stub.handler = serve(old, new)
        val files = files(store, dir)
        files.update()
        assertTrue(File(dir, old.tilePath).isFile)
        // The feed names another style: the map moved.
        store.applyFeed("en", store.run { edition("en") }, store.run { since("en", "maps") }, mapsPage(new.styleName, cursor = "2", full = false, day = 5))
        stub.handler = serve(old, new)
        files.update()
        assertTrue(File(dir, new.tilePath).isFile)
        assertFalse(File(dir, old.tilePath).exists())
        assertFalse(File(dir, old.imagePath).exists())
        val plan = store.run { mapFiles(files.apiBase) }
        assertTrue(plan.download.isEmpty() && plan.stale.isEmpty())
    }

    @Test
    fun aFreshInstallKeepsTheBundledStylesAndFiles() = runBlocking {
        val f = fixture(8)
        val store = storeWith(f.styleName)
        val bundleDir = dir()
        File(bundleDir, "map-styles").mkdirs()
        File(bundleDir, "map-styles/${f.styleName}.json").writeBytes(f.style)
        File(bundleDir, f.tilePath).apply { parentFile!!.mkdirs(); writeBytes(f.tiles) }
        File(bundleDir, f.imagePath).apply { parentFile!!.mkdirs(); writeBytes(f.image) }
        val bundle = ContentBundle { File(bundleDir, it).inputStream() }
        val manifest = BundleManifest(apiUrl = "https://odeon.test", event = "e", defaultLocale = "en", locales = listOf("en"), mapStyles = listOf(f.styleName))
        val dir = dir()
        stub.handler = null
        val files = files(store, dir)
        files.seed(bundle, manifest, "1:${f.styleName}")
        assertArrayEquals(f.tiles, File(dir, f.tilePath).readBytes())
        val drawn = store.run { mapStyleJson(f.styleName, files.locations()) }!!
        assertTrue("offline from the first launch", drawn.offline)
        assertTrue(stub.requests.isEmpty())
    }

    @Test
    fun aMapWithoutAStoredStyleIsFetchedOnDemandAndAMapWithoutStyleUsesTheFallback() = runBlocking {
        val f = fixture(9)
        val store = storeWith(f.styleName)
        stub.handler = serve(f)
        val files = files(store, dir())
        val source = StoreMapSource(store.store, "en", files, 1)
        val colors = MapColors("#ffffff", "#111111", "#4f46e5", "#ffffff")
        val data = store.run { mapData("en", "map0", "[]") }
        val style = source.style(data, colors)
        assertFalse(style.offline)
        assertTrue(style.json.contains("pmtiles://https://odeon.test/v1/map-tiles/org1/${f.tileName}.pmtiles"))
        assertEquals("© OpenStreetMap", style.attribution)
        assertNotNull("kept once fetched", store.run { mapStyle(f.styleName) })
        // No map at all: the core's style on the theme's colours, from the bundled sprite and glyphs.
        val none = store.run { mapData("en", "nope", "[]") }
        assertNull(none.map)
        val fallback = source.style(none, colors)
        assertNull(fallback.attribution)
        val root = OpenodeonJson.parseToJsonElement(fallback.json).jsonObject
        assertEquals("asset://map/sprite/sprite", root["sprite"]!!.jsonPrimitive.content)
        assertFalse(fallback.json.contains("{{"))
        assertTrue(fallback.json.contains("\"#4f46e5\""))
    }
}
