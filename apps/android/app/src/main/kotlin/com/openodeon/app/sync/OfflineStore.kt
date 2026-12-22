package com.openodeon.app.sync

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import com.openodeon.core.FeedApplied
import com.openodeon.core.SearchHit
import com.openodeon.core.Store
import java.util.UUID

/**
 * The Rust offline store of this install's event: one SQLite file. Its methods block, so
 * every call here runs on [io]. Content crosses as bytes, queries and items as JSON strings.
 *
 * The file is opened by the first [open] or [run], on [io]. `Store.open` throws
 * `StoreException.Unavailable` for a reason that may pass (a lock, an I/O error, a full disk); the
 * next call tries again.
 */
class OfflineStore private constructor(
    @Volatile private var opened: Store?,
    private val opener: (() -> Store)?,
    private val io: CoroutineDispatcher,
) {
    /** A store already open (tests, openodeon Go). */
    constructor(store: Store, io: CoroutineDispatcher = Dispatchers.IO) : this(store, null, io)

    private val openLock = Mutex()

    /** The open store. Throws [IllegalStateException] before [open] succeeded. */
    val store: Store get() = opened ?: error("the store is not open")

    /** The open store, or null before [open] succeeded. */
    val storeIfOpen: Store? get() = opened

    /** Opens the file if it is not open yet. Throws what `Store.open` throws. */
    suspend fun open(): Store = opened ?: openLock.withLock {
        opened ?: withContext(io) { requireNotNull(opener)() }.also { opened = it }
    }

    suspend fun <T> run(block: Store.() -> T): T {
        val s = open()
        return withContext(io) { s.block() }
    }

    /**
     * Held by every read-modify-write of favorites (a toggle, rewriting entries under a new device
     * id, merging an upload's answer), so none of them interleaves with another.
     */
    val favoriteLock = Mutex()

    /**
     * Seeds every bundled locale the store has not seen from this bundle (once per bundle
     * and locale). The bundle id is the build and the snapshot's name, so a new build with new
     * content seeds again and an unchanged one never does.
     */
    suspend fun seed(bundle: ContentBundle, manifest: BundleManifest, build: Int, log: (String) -> Unit) = run {
        for (locale in manifest.locales) {
            // The snapshot alone says whether this bundle was seeded: every later launch stops here.
            val name = runCatching { sha256(bundle.read("$locale/snapshot.json")) }.getOrNull()
            if (name != null && seededBundle(locale) == "$build:$name") continue
            // The collections the bundled map features stand for, which rounds read from then on.
            runCatching { Feeds.mapTargets(bundle.read("$locale/${Feeds.fileName(Feeds.MAP_FEATURES)}")) }.onSuccess { addMapTargets(it) }
            val bundled = runCatching { bundle.locale(locale, manifest) }.getOrElse {
                log("no bundled content for $locale: $it")
                continue
            }
            val id = "$build:${bundled.snapshotName}"
            runCatching { seed(locale, id, bundled.snapshot, bundled.feeds) }
                .onSuccess { if (it) log("seeded $locale from the bundle") }
                .onFailure { log("seeding $locale failed: $it") }
        }
    }

    private fun Store.addMapTargets(targets: Set<String>) {
        if (targets.isEmpty()) return
        val known = setting(Syncer.KEY_MAP_TARGETS)?.split(',').orEmpty().filter { it.isNotEmpty() }
        setSetting(Syncer.KEY_MAP_TARGETS, (known + targets).toSortedSet().joinToString(","))
    }

    /**
     * The id favorites are written with (last writer wins): a local UUID until the install
     * registers, then the install id (`DeviceSync` sets it and rewrites earlier entries).
     */
    suspend fun ensureDeviceId(): String = run {
        deviceId() ?: UUID.randomUUID().toString().also { setDeviceId(it) }
    }

    /** A feed page fetched for [edition] (what `edition(locale)` said when the request was made). */
    suspend fun applyFeed(locale: String, edition: String?, since: String?, page: ByteArray): FeedApplied =
        run { applyFeed(locale, edition, since, page) }

    suspend fun search(locale: String, text: String, perCollection: Int): List<SearchHit> =
        run { search(locale, text, perCollection.toUInt()) }

    companion object {
        /** A store whose file [open] opens the first time it is needed. */
        fun opening(io: CoroutineDispatcher = Dispatchers.IO, open: () -> Store) = OfflineStore(null, open, io)
    }
}
