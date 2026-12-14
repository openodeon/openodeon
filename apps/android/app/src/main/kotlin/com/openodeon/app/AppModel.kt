package com.openodeon.app

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import com.openodeon.app.blocks.EditionScope
import com.openodeon.app.content.ContentSource
import com.openodeon.app.content.Editions
import com.openodeon.app.content.Lookups
import com.openodeon.app.content.StoreContentSource
import com.openodeon.app.map.MapSource
import com.openodeon.app.map.StoreMapSource
import com.openodeon.app.sync.MapFiles
import com.openodeon.app.sync.BundleManifest
import com.openodeon.app.sync.BundleSource
import com.openodeon.app.sync.ContentBundle
import com.openodeon.app.sync.LocaleMatch
import com.openodeon.app.sync.OfflineStore
import com.openodeon.app.sync.SnapshotPointer
import com.openodeon.app.sync.Syncer
import com.openodeon.app.sync.decodeSnapshot
import com.openodeon.app.sync.failureOf
import com.openodeon.app.update.Gate
import com.openodeon.app.update.KillSwitches
import com.openodeon.core.AnswerUpdate
import com.openodeon.core.Answers
import com.openodeon.core.MeasurementState
import com.openodeon.core.PointerReport
import com.openodeon.core.SyncRequest
import com.openodeon.core.SyncScheduler
import com.openodeon.core.applyAnswers
import com.openodeon.core.liveAllowed
import com.openodeon.core.syncRequestFull
import com.openodeon.core.syncRequestLinked
import com.openodeon.generated.LayoutSnapshot
import java.time.Instant
import java.time.ZoneId

/** How the last sync round went: [Failed] when anything in it failed. */
sealed interface SyncStatus {
    data object Never : SyncStatus

    data class Ok(val at: Instant) : SyncStatus

    data class Failed(val at: Instant, val reason: String) : SyncStatus
}

/** What the live channel needs from the app; a seam so tests run without a stream. */
interface Live {
    fun start(edition: String)

    fun stop()

    fun retryNow()
}

/**
 * The app's state: the content locale, its snapshot from the offline store, the lookups screens
 * read, favorites, settings and the sync status, as one [StateFlow].
 *
 * Content shows as soon as the store holds it (seeded from the bundle on first launch). Sync runs
 * after, in [scope], one round at a time as the core's [SyncScheduler] says: requests
 * made while a round runs are merged into the next one rather than dropped, so a return to the
 * foreground during a round that is about to fail still syncs once it ends. A round that failed is
 * retried when the network comes back. What a round's answers mean (`503
 * organization_suspended`), the gate and whether the live channel is held are the core's too.
 */
class AppModel(
    /** The bundled content; null in openodeon Go, which seeds nothing. */
    private val bundle: ContentBundle?,
    val store: OfflineStore,
    private val syncer: Syncer?,
    val client: ClientInfo,
    private val scope: CoroutineScope,
    private val preferredLanguages: () -> List<String>,
    private val now: () -> Instant = Instant::now,
    private val log: (String) -> Unit = {},
    /** The bundle's manifest; Go, without a bundle, passes what the draft says about its event. */
    private val manifest: BundleManifest = requireNotNull(bundle) { "an app without a bundle passes its manifest" }.manifest(),
    /**
     * Open the live channel before the event has an edition: Go's draft stream is the link's, and
     * an event still being set up may have none.
     */
    private val liveWithoutEdition: Boolean = false,
    /** The maps' offline files; null: maps draw from the API only (tests). */
    private val mapFiles: MapFiles? = null,
) {
    data class State(
        /** False until the store has been opened, seeded and read. */
        val ready: Boolean = false,
        /** Why the store could not be opened or read (a lock, a full disk); [AppModel.retry] tries again. */
        val failed: String? = null,
        val locale: String,
        val snapshot: LayoutSnapshot? = null,
        val snapshotName: String? = null,
        /** `bundle` or `remote`. */
        val snapshotSource: String? = null,
        val content: ContentSource = ContentSource.Empty,
        /** Where maps read their features and style; null until the content is read. */
        val maps: MapSource? = null,
        val lookups: Lookups = Lookups.EMPTY,
        /** The other editions the snapshot lists, the latest first, as blocks read them. */
        val editions: List<EditionScope> = emptyList(),
        val favorites: Set<String> = emptySet(),
        val syncing: Boolean = false,
        val sync: SyncStatus = SyncStatus.Never,
        /** The last round got no answer from the server (the core's `RoundResult.offline`). */
        val offline: Boolean = false,
        val pointer: SnapshotPointer? = null,
        /** The language the attendee picked in settings; null follows the device. */
        val localeOverride: String? = null,
        /** The clock the attendee picked in settings: true 24-hour, false 12-hour; null follows the device. */
        val use24h: Boolean? = null,
        val dismissedRecommendedBuild: Int = 0,
        val build: Int = 0,
        /**
         * Whether and how the app counts for the event's statistics: the question to ask,
         * the switch in settings. Read from the store with the snapshot; null until then.
         */
        val measurement: MeasurementState? = null,
        /**
         * The server answered `503 organization_suspended` (CONTRACT.md, Suspended organizations):
         * the content is not shown until a round says otherwise. Kept in the store's settings.
         */
        val suspended: Boolean = false,
    ) {
        val killSwitches: KillSwitches get() = KillSwitches.of(snapshot)

        val answers: Answers get() = Answers(suspended)

        val gate: Gate
            get() = Gate.of(
                build, snapshot, pointer?.minSupportedBuild ?: 0, pointer?.recommendedBuild ?: 0, dismissedRecommendedBuild,
                suspended = suspended, pointerProto = pointer?.proto ?: 0,
            )

        /** The edition's time zone, in which times show. */
        val eventZone: ZoneId
            get() = snapshot?.let { runCatching { ZoneId.of(it.event.timeZone) }.getOrNull() } ?: ZoneId.systemDefault()

        /** Enabled locales of the event, in the snapshot's order. */
        val enabledLocales: List<String> get() = snapshot?.event?.enabledLocales.orEmpty()
    }

    /** The release the app is built from and its source (LICENSE-APP-STORE); null in Go. */
    val source: BundleSource? get() = manifest.source

    /** Whether the app reaches a server at all: false for bundled content alone (tests). */
    val syncs: Boolean get() = syncer != null

    private val _state = MutableStateFlow(State(locale = manifest.defaultLocale, build = client.build))
    val state: StateFlow<State> = _state.asStateFlow()

    var live: Live? = null
    private var foreground = false
    private var worker: Job? = null

    private val wake = Channel<Unit>(Channel.CONFLATED)
    private val scheduler = SyncScheduler()
    private val pendingLock = Any()
    private var requested = 0L
    private val completed = MutableStateFlow(0L)
    private val startLock = Mutex()

    /** Runs once after the first successful [start] (device services, push, reminders). */
    var afterStart: suspend () -> Unit = {}
    private val afterStarted = java.util.concurrent.atomic.AtomicBoolean(false)

    /**
     * Opens the content: opens the store file, seeds the bundle once, reads the settings and the
     * current locale. True once ready. A store that cannot be opened (`StoreException.Unavailable`:
     * a lock, an I/O error, a full disk; nothing is deleted) or read leaves [State.failed] set and
     * answers false; [retry] or the next call tries again.
     */
    suspend fun start(): Boolean {
        val started = startLock.withLock {
            if (_state.value.ready) return true
            try {
                open()
                true
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log("store not opened: $e")
                _state.update { it.copy(failed = e.toString()) }
                false
            }
        }
        // In the model's scope, so a caller's cancelled scope (an Activity's) cannot cut it short.
        if (started && !afterStarted.getAndSet(true)) scope.launch { afterStart() }
        return started
    }

    /** The failed state's button: opens the store again. */
    fun retry() {
        if (_state.value.failed == null) return
        _state.update { it.copy(failed = null) }
        scope.launch { start() }
    }

    private suspend fun open() {
        store.open().recovery()?.let { log("store rebuilt: $it") }
        bundle?.let {
            store.seed(it, manifest, client.build, log)
            mapFiles?.seed(it, manifest, "${client.build}:${manifest.mapStyles.joinToString(",")}")
        }
        store.ensureDeviceId()
        val settings = store.run { setting(KEY_LOCALE) to (setting(KEY_DISMISSED)?.toIntOrNull() ?: 0) }
        val use24h = store.run { setting(KEY_TIME_FORMAT) }?.let { it == TIME_FORMAT_24 }
        val suspended = store.run { setting(KEY_SUSPENDED) } != null
        val pointer = store.run {
            val proto = setting(KEY_POINTER_PROTO)?.toIntOrNull()
            val min = setting(KEY_POINTER_MIN)?.toIntOrNull()
            val rec = setting(KEY_POINTER_RECOMMENDED)?.toIntOrNull()
            if (proto == null && min == null && rec == null) null else SnapshotPointer("", proto ?: 0, min ?: 0, rec ?: 0)
        }
        _state.update {
            it.copy(
                localeOverride = settings.first,
                use24h = use24h,
                dismissedRecommendedBuild = settings.second, pointer = pointer, suspended = suspended,
            )
        }
        val locale = pickLocale(manifest.locales, manifest.defaultLocale)
        store.run { setLocale(locale) }
        _state.update { it.copy(locale = locale) }
        reload(snapshot = true, feeds = true)
        _state.update { it.copy(ready = true, failed = null) }
        if (worker == null) worker = scope.launch { work() }
    }

    // ------------------------------------------------------------------ sync

    /** Asks for a round; merged with any request not yet started. Never blocks. */
    fun requestSync(request: SyncRequest = syncRequestFull()) {
        if (syncer == null) return
        val start = synchronized(pendingLock) {
            requested++
            scheduler.request(request)
        }
        if (start) wake.trySend(Unit)
    }

    /**
     * A link opens an item of the custom collection [feed] the store may not hold: a round reads
     * that feed and `collections`. Returns the request's number, for [awaitRound].
     */
    fun requestLinked(feed: String): Long {
        if (syncer == null) return 0
        requestSync(syncRequestLinked(feed))
        return synchronized(pendingLock) { requested }
    }

    /** Returns once the round that took request [number] (from [requestLinked]) has ended. */
    suspend fun awaitRound(number: Long) {
        completed.first { it >= number }
    }

    /** A full round, returning once a round that started after the call has ended. */
    suspend fun refresh() {
        if (syncer == null) return
        requestSync()
        val target = synchronized(pendingLock) { requested }
        completed.first { it >= target }
    }

    private suspend fun work() {
        for (signal in wake) {
            while (true) {
                val (request, upTo) = synchronized(pendingLock) { scheduler.take() to requested }
                if (request == null) break
                round(request)
                completed.value = maxOf(completed.value, upTo)
            }
        }
    }

    private suspend fun round(request: SyncRequest) {
        val syncer = syncer ?: return
        val locale = _state.value.locale
        _state.update { it.copy(syncing = true) }
        try {
            val outcome = try {
                syncer.sync(locale, request)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log("sync round failed: $e")
                Syncer.Outcome(request, null, false, PointerReport.Failed(failureOf(e)), emptyList(), listOf(e))
            }
            val result = scheduler.finish(outcome.pointerReport, outcome.feeds)
            outcome.pointer?.let { p ->
                store.run {
                    setSetting(KEY_POINTER_PROTO, p.proto.toString())
                    setSetting(KEY_POINTER_MIN, p.minSupportedBuild.toString())
                    setSetting(KEY_POINTER_RECOMMENDED, p.recommendedBuild.toString())
                }
                _state.update { it.copy(pointer = p) }
            }
            _state.update {
                it.copy(
                    sync = if (result.succeeded) SyncStatus.Ok(now()) else SyncStatus.Failed(now(), outcome.errors.firstOrNull().toString()),
                    offline = result.offline,
                )
            }
            takeAnswers(result.answers)
            if (locale != _state.value.locale) {
                // The language changed during the round; the new one gets its own.
                requestSync()
                return
            }
            if (outcome.snapshotChanged || result.changed.isNotEmpty()) {
                reload(snapshot = outcome.snapshotChanged, feeds = true)
            }
            // The maps' styles and files: new ones the feed names, and any an earlier run left
            // unfinished (it resumes). A run with nothing to do reads the store once.
            mapFiles?.request()
            log("synced $locale: ${if (result.succeeded) "ok" else "failed ${result.failed.joinToString()}"}, changed ${result.changed.joinToString()}")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log("sync round failed: $e")
            _state.update { it.copy(sync = SyncStatus.Failed(now(), e.toString())) }
        } finally {
            _state.update { it.copy(syncing = false) }
        }
        updateLive()
    }

    /**
     * What the server's answers say beyond content (the core's `AnswerUpdate`): `503
     * organization_suspended` is the maintenance screen with the content hidden, kept in the
     * store's settings.
     */
    private suspend fun takeAnswers(update: AnswerUpdate) {
        val before = _state.value.answers
        val after = applyAnswers(before, update)
        if (after == before) return
        if (after.suspended != before.suspended) {
            store.run { setSetting(KEY_SUSPENDED, if (after.suspended) "1" else null) }
            log(if (after.suspended) "organization suspended: content hidden" else "organization no longer suspended")
        }
        _state.update { it.copy(suspended = after.suspended) }
    }

    // ------------------------------------------------------------------ lifecycle

    fun onForeground() {
        foreground = true
        requestSync()
        updateLive()
    }

    fun onBackground() {
        foreground = false
        live?.stop()
    }

    /**
     * The default network is back: a round that did not succeed is run again at once, and a
     * reconnect of the stream that waits is brought forward (the live policy).
     */
    fun onNetworkAvailable() {
        if (syncer != null) {
            val start = synchronized(pendingLock) {
                scheduler.networkAvailable().also { if (it) requested++ }
            }
            if (start) wake.trySend(Unit)
        }
        // A metered network may have become Wi-Fi: files left for later may download now.
        mapFiles?.request()
        if (foreground) live?.retryNow()
    }

    /** The live channel asks for a round (its policy already spread it). */
    fun onLiveSync(request: SyncRequest) = requestSync(request)

    /** The live channel stopped on an answer: `503 organization_suspended`. */
    fun onLiveStop(answers: AnswerUpdate) {
        scope.launch {
            takeAnswers(answers)
            updateLive()
        }
    }

    /** The last round did not succeed: a stream that opens now syncs (the live policy's `behind`). */
    val isBehind: Boolean get() = scheduler.isBehind()

    private fun updateLive() {
        val live = live ?: return
        val s = _state.value
        val edition = s.snapshot?.event?.let { it.editionId ?: if (liveWithoutEdition) "" else null }
        if (edition != null && liveAllowed(foreground, true, s.answers)) live.start(edition) else live.stop()
    }

    // ------------------------------------------------------------------ locale and settings

    /** The device languages changed (MainActivity.onConfigurationChanged): pick again. */
    suspend fun preferredLanguagesChanged() = switchLocaleIfNeeded()

    /** The attendee picked a language in settings; null follows the device again. */
    suspend fun setLocaleOverride(tag: String?) {
        store.run { setSetting(KEY_LOCALE, tag) }
        _state.update { it.copy(localeOverride = tag) }
        switchLocaleIfNeeded()
    }

    /** The attendee picked a clock in settings; null follows the device again. */
    suspend fun setUse24h(use24h: Boolean?) {
        store.run { setSetting(KEY_TIME_FORMAT, use24h?.let { if (it) TIME_FORMAT_24 else TIME_FORMAT_12 }) }
        _state.update { it.copy(use24h = use24h) }
    }

    private suspend fun switchLocaleIfNeeded() {
        val s = _state.value
        val enabled = s.enabledLocales.ifEmpty { manifest.locales }
        val next = pickLocale(enabled, s.snapshot?.event?.defaultLocale ?: manifest.defaultLocale)
        if (next == s.locale) return
        store.run { setLocale(next) }
        _state.update { it.copy(locale = next) }
        reload(snapshot = true, feeds = true)
        requestSync()
    }

    private fun pickLocale(enabled: List<String>, default: String): String {
        val override = _state.value.localeOverride?.takeIf { o -> enabled.any { it.equals(o, ignoreCase = true) } }
        return LocaleMatch.pick(listOfNotNull(override) + preferredLanguages(), enabled, default)
    }

    suspend fun dismissRecommendedUpdate() {
        val s = _state.value
        val build = maxOf(s.pointer?.recommendedBuild ?: 0, s.snapshot?.recommendedBuild ?: 0)
        store.run { setSetting(KEY_DISMISSED, build.toString()) }
        _state.update { it.copy(dismissedRecommendedBuild = build) }
    }

    // ------------------------------------------------------------------ measurement

    /**
     * The attendee's answer to the question, or the settings switch. Off deletes what
     * was counted and not yet sent. Never the `measurement` setting directly, which would keep them.
     */
    suspend fun setMeasurementChoice(on: Boolean) {
        val m = store.run {
            setMeasurementChoice(on, now().toEpochMilli())
            measurement()
        }
        _state.update { it.copy(measurement = m) }
    }

    // ------------------------------------------------------------------ favorites

    /** Called after every toggle with the item and its new state (uploads, the permission prompt). */
    var onFavoriteToggled: (itemId: String, favorite: Boolean) -> Unit = { _, _ -> }

    /** Flips an item's favorite state and answers the new one. */
    suspend fun toggleFavorite(itemId: String): Boolean {
        val favorite = store.favoriteLock.withLock { store.run { toggleFavorite(itemId, now().toEpochMilli()) } }
        reloadFavorites()
        onFavoriteToggled(itemId, favorite)
        return favorite
    }

    /** Re-reads the favorite ids, after a toggle or a merged upload. */
    suspend fun reloadFavorites() {
        val ids = store.run { favoriteIds() }.toSet()
        _state.update { it.copy(favorites = ids) }
    }

    // ------------------------------------------------------------------ reading

    /**
     * Re-reads what the store holds for the current locale. A language the store has no snapshot
     * of (just picked in openodeon Go, whose store holds only the drafts it was sent) leaves the
     * one shown, with its content, until the round that stores it reads again.
     */
    private suspend fun reload(snapshot: Boolean, feeds: Boolean) {
        val locale = _state.value.locale
        val shown = _state.value.snapshot
        if (snapshot || shown?.locale != locale) {
            val stored = store.run { snapshot(locale) }
            val decoded = stored?.let { s -> runCatching { decodeSnapshot(s.data) }.onFailure { log("snapshot unreadable: $it") }.getOrNull() }
            // Storing a snapshot records its `app.measurement`; the store answers what follows.
            val measurement = runCatching { store.run { measurement() } }.onFailure { log("measurement unreadable: $it") }.getOrNull()
            if (decoded == null && shown != null) {
                log("no snapshot of $locale yet: ${shown.locale} stays")
                _state.update { it.copy(measurement = measurement) }
                return
            }
            _state.update { it.copy(snapshot = decoded, snapshotName = stored?.name, snapshotSource = stored?.source, measurement = measurement) }
        }
        val event = _state.value.snapshot?.event ?: return
        if (feeds || snapshot) {
            val revision = store.run { revision() }.toLong()
            val content = StoreContentSource(store.store, locale, event, revision)
            val maps = StoreMapSource(store.store, locale, mapFiles, revision)
            val lookups = store.run { Lookups.load(content, now()) }
            // The other editions the snapshot lists: what a block whose query names one reads.
            val editions = store.run {
                Editions.listed(event).mapNotNull { (id, listed) ->
                    content.inEdition(id)?.let { EditionScope(id, Editions.eventOf(event, id, listed), it, Lookups.loadEdition(it, now(), lookups)) }
                }
            }
            val favorites = store.run { favoriteIds() }.toSet()
            _state.update { it.copy(content = content, maps = maps, lookups = lookups, editions = editions, favorites = favorites) }
        }
    }

    companion object {
        /** The language picked in settings, in the store's settings. */
        const val KEY_LOCALE = "shell.locale"
        private const val KEY_TIME_FORMAT = "shell.timeFormat"
        private const val TIME_FORMAT_12 = "12"
        private const val TIME_FORMAT_24 = "24"
        private const val KEY_DISMISSED = "shell.dismissedRecommendedBuild"
        private const val KEY_POINTER_PROTO = "shell.pointer.proto"
        private const val KEY_POINTER_MIN = "shell.pointer.minSupportedBuild"
        private const val KEY_POINTER_RECOMMENDED = "shell.pointer.recommendedBuild"
        private const val KEY_SUSPENDED = "shell.suspended"
    }
}
