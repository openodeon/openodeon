package com.openodeon.app.sync

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import com.openodeon.app.ClientInfo
import com.openodeon.core.MapFile
import com.openodeon.core.MapStyleLocations
import com.openodeon.core.StoreException
import com.openodeon.core.mapAppStyleFiles
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest

/**
 * The maps' files of the offline store (CONTRACT.md "The map"): each `app` style a
 * stored `maps` item names, and the tile files and overlay images those styles draw from, kept
 * under [dir] at the paths the store plans (`map-tiles/…`, `media/…`).
 *
 * A run ([update]) does what `Store.mapFiles` says: fetch and keep the missing styles, plan again
 * (styles name the files), download each missing file to `<path>.part` and rename it once it is
 * whole, then delete what no stored style names any more. A tile file is named by its sha256,
 * which is checked before it is kept. An interrupted download resumes from its `.part` with a
 * range request; a full disk stops the run and keeps nothing half-written.
 *
 * What downloads when (the policy, README "Maps offline"):
 * - styles: always, they are a few kilobytes and a map cannot draw its basemap without one;
 * - overlay images: once the app shows a map ([wanted]: a `map@1` block or a places map) or a map
 *   was opened ([demand]);
 * - tile files (up to 64 MB): on an unmetered network when the app shows a map, on any network
 *   once a map was opened in this process. Until then a map draws its tiles from the API.
 */
class MapFiles(
    /** `<filesDir>/maps/<store>`: one directory per store, as the store records what it holds. */
    val dir: File,
    private val store: OfflineStore,
    private val http: OkHttpClient,
    /** The API's address; null: nothing to download from (a build without a server). */
    private val api: ApiAddress?,
    private val client: ClientInfo,
    private val scope: CoroutineScope,
    /** The app shows a map somewhere: files are worth keeping before anyone opens one. */
    private val wanted: () -> Boolean,
    /** The default network is not metered (Wi-Fi, Ethernet). */
    private val unmetered: () -> Boolean,
    private val log: (String) -> Unit = {},
    /** Space left free on the volume after a download; below it the download is not started. */
    private val reserveBytes: Long = 32L * 1024 * 1024,
) {
    /** How the last run went, for the screens that say whether a map is kept offline. */
    data class Status(
        val running: Boolean = false,
        /** Files planned but left for later by the policy (a metered network, no map shown). */
        val deferred: Int = 0,
        val failed: String? = null,
        val noSpace: Boolean = false,
    )

    private val _status = MutableStateFlow(Status())
    val status: StateFlow<Status> = _status.asStateFlow()

    /** The base the store's download URLs are made on, everything before `/v1/`: the current address. */
    val apiBase: String get() = api?.let { ApiAddress.text(it.url) }.orEmpty()

    /** Where a style's `odeon://` URLs point (CONTRACT.md): the APK's assets, the API, [dir]. */
    fun locations(offline: Boolean = true): MapStyleLocations =
        MapStyleLocations(assets = ASSETS_URL, apiBase = apiBase, files = if (offline) "file://" + dir.absolutePath else null)

    @Volatile private var demanded = false
    private val runLock = Mutex()
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private var worker: Job? = null

    /** A map was opened: its files may download on any network from now on. */
    fun demand() {
        if (demanded) return
        demanded = true
        request()
    }

    /** Asks for a run; runs are one at a time and requests made during one are merged. Never blocks. */
    fun request() {
        synchronized(this) {
            if (worker == null) worker = scope.launch { for (signal in wake) runCatching { update() } }
        }
        wake.trySend(Unit)
    }

    private fun mayDownload(file: MapFile): Boolean = when {
        demanded -> true
        !wanted() -> false
        file.path.startsWith("media/") -> true
        else -> unmetered()
    }

    /** One run; see the class. Safe to call while another runs: it waits. */
    suspend fun update(): Status = runLock.withLock {
        val api = api?.url ?: return@withLock _status.value
        _status.value = _status.value.copy(running = true)
        var status = Status()
        try {
            var plan = store.run { mapFiles(apiBase) }
            if (plan.styles.isNotEmpty()) {
                for (name in plan.styles) {
                    val bytes = fetchStyle(api, name) ?: continue
                    try {
                        store.run { putMapStyle(name, bytes) }
                    } catch (e: StoreException) {
                        log("map style $name refused: ${e.message}")
                    }
                }
                plan = store.run { mapFiles(apiBase) }
            }
            var deferred = 0
            for (file in plan.download) {
                if (!mayDownload(file)) {
                    deferred++
                    continue
                }
                download(file)
                store.run { recordMapFile(file.path) }
                log("map file ${file.path} kept")
            }
            if (plan.stale.isNotEmpty()) {
                for (path in plan.stale) inside(path)?.let { f -> f.delete(); File(f.path + PART).delete() }
                store.run { forgetMapFiles(plan.stale) }
                log("map files removed: ${plan.stale.size}")
            }
            dropOrphanParts(plan.download.map { it.path }.toSet())
            status = Status(deferred = deferred)
        } catch (e: CancellationException) {
            throw e
        } catch (e: NoSpace) {
            log("map files: ${e.message}")
            status = Status(failed = e.message, noSpace = true)
        } catch (e: Exception) {
            log("map files stopped: $e")
            status = Status(failed = e.toString())
        } finally {
            _status.value = status
        }
        status
    }

    private fun named(builder: Request.Builder): Request.Builder = api?.named(builder) ?: builder

    /** `GET /v1/map-styles/<name>`, the bytes as served (the store checks them against the name). */
    suspend fun fetchStyle(name: String): ByteArray? = api?.let { fetchStyle(it.url, name) }

    private suspend fun fetchStyle(api: HttpUrl, name: String): ByteArray? {
        val url = api.newBuilder().addPathSegment("v1").addPathSegment("map-styles").addPathSegment(name).build()
        val request = named(Request.Builder().url(url).header(ClientInfo.HEADER_NAME, client.header).header("Accept", "application/json")).build()
        return http.newCall(request).await { response ->
            when (response.code) {
                200 -> response.body.bytes()
                404 -> null.also { log("map style $name is gone") }
                else -> throw SyncException.Http(response.code)
            }
        }
    }

    /** [path] below [dir], or null for one that would leave it (the store refuses those anyway). */
    private fun inside(path: String): File? {
        val f = File(dir, path)
        return f.takeIf { it.canonicalPath.startsWith(dir.canonicalPath + File.separator) }
    }

    /**
     * Downloads [file] to its `.part`, resuming one an earlier run left, then renames it into
     * place. Throws [NoSpace] before starting (or when writing) what the volume cannot hold.
     */
    private suspend fun download(file: MapFile) {
        val target = inside(file.path) ?: throw IOException("not a map file path: ${file.path}")
        target.parentFile?.mkdirs()
        val part = File(target.path + PART)
        val have = if (part.isFile) part.length() else 0L
        val request = named(Request.Builder().url(file.url).header(ClientInfo.HEADER_NAME, client.header))
            .apply { if (have > 0) header("Range", "bytes=$have-") }
            .build()
        http.newCall(request).await { response ->
            val append = when (response.code) {
                200 -> false
                206 -> {
                    val start = response.header("Content-Range")?.substringAfter("bytes ")?.substringBefore('-')?.toLongOrNull()
                    if (start != have) throw IOException("${file.path}: range answered from $start, asked from $have")
                    true
                }
                416 -> {
                    // What the part holds is not a prefix of the file any more: start again next run.
                    part.delete()
                    throw IOException("${file.path}: range refused")
                }
                else -> throw SyncException.Http(response.code)
            }
            val length = response.body.contentLength()
            if (length > 0 && dir.usableSpace - length < reserveBytes) {
                throw NoSpace("${file.path} needs ${length / 1024} KB, ${dir.usableSpace / 1024} KB free")
            }
            try {
                FileOutputStream(part, append).use { out -> response.body.byteStream().copyTo(out, 64 * 1024) }
            } catch (e: IOException) {
                if (isNoSpace(e)) {
                    part.delete()
                    throw NoSpace("${file.path}: the disk is full")
                }
                // Interrupted: the part stays, the next run resumes from it.
                throw e
            }
        }
        val expected = tileHash(file.path)
        if (expected != null && sha256(part) != expected) {
            part.delete()
            throw IOException("${file.path} does not hash to its name")
        }
        if (!part.renameTo(target)) throw IOException("${file.path}: cannot rename the download")
    }

    /** `.part` files of paths no plan wants any more. */
    private fun dropOrphanParts(wanted: Set<String>) {
        if (!dir.isDirectory) return
        dir.walkTopDown().filter { it.isFile && it.name.endsWith(PART) }.forEach { f ->
            val path = f.relativeTo(dir).invariantSeparatorsPath.removeSuffix(PART)
            if (path !in wanted) f.delete()
        }
    }

    /**
     * Seeds the maps of a fresh install from the bundle (step 6 of the contract's wiring): each
     * style the manifest names is stored, and each file it draws from is copied from the bundle
     * under [dir] and recorded, so the maps draw offline from the first launch. A file the bundle
     * lacks is left for [update]. Done once per bundle ([bundleId]).
     */
    suspend fun seed(bundle: ContentBundle, manifest: BundleManifest, bundleId: String) {
        if (manifest.mapStyles.isEmpty()) return
        if (store.run { setting(KEY_SEEDED) } == bundleId) return
        for (name in manifest.mapStyles) {
            val bytes = runCatching { bundle.read("map-styles/$name.json") }.getOrNull() ?: continue
            try {
                store.run { putMapStyle(name, bytes) }
            } catch (e: StoreException) {
                log("bundled map style $name refused: ${e.message}")
                continue
            }
            val files = runCatching { mapAppStyleFiles(bytes.decodeToString(), apiBase.ifEmpty { "https://bundle.invalid" }) }.getOrDefault(emptyList())
            for (f in files) {
                val target = inside(f.path) ?: continue
                if (target.isFile) {
                    store.run { recordMapFile(f.path) }
                    continue
                }
                val copied = runCatching {
                    target.parentFile?.mkdirs()
                    val part = File(target.path + PART)
                    bundle.open(f.path).use { input -> FileOutputStream(part).use { input.copyTo(it) } }
                    if (!part.renameTo(target)) throw IOException("rename")
                }.isSuccess
                if (copied) store.run { recordMapFile(f.path) } else log("bundled map file ${f.path} missing")
            }
        }
        store.run { setSetting(KEY_SEEDED, bundleId) }
        log("seeded ${manifest.mapStyles.size} map style(s) from the bundle")
    }

    class NoSpace(message: String) : IOException(message)

    companion object {
        /** The APK's copy of packages/map-style/assets (app/build.gradle.kts, `mapAssets`). */
        const val ASSETS_URL = "asset://map"

        private const val PART = ".part"
        private const val KEY_SEEDED = "map.seededBundle"

        /** The sha256 a tile file is named by (`map-tiles/<org>/<sha256>.pmtiles`), or null. */
        fun tileHash(path: String): String? {
            if (!path.startsWith("map-tiles/")) return null
            val name = path.substringAfterLast('/').removeSuffix(".pmtiles")
            return name.lowercase().takeIf { it.length == 64 && it.all { c -> c in '0'..'9' || c in 'a'..'f' } }
        }

        private fun isNoSpace(e: IOException): Boolean =
            generateSequence<Throwable>(e) { it.cause }.any { it.message?.contains("ENOSPC") == true || it.message?.contains("No space left") == true }

        fun sha256(file: File): String {
            val md = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    md.update(buf, 0, n)
                }
            }
            return md.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
