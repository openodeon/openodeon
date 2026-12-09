package com.openodeon.app.device

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import com.openodeon.app.sync.OfflineStore
import com.openodeon.core.CallFailure
import com.openodeon.core.DeviceFailure
import com.openodeon.core.deviceRetryMs
import com.openodeon.generated.OpenodeonJson
import java.time.Duration
import java.time.Instant
import kotlinx.serialization.serializer

/** Where this install stands with the event's server. */
sealed interface DeviceStatus {
    /** No server in this build: nothing to register with. */
    data object Unavailable : DeviceStatus

    /** The attendee deleted their data: no registration until they ask to sync again ([DeviceSync.resume]). */
    data object Paused : DeviceStatus

    data object Unregistered : DeviceStatus

    data class Registered(val id: String) : DeviceStatus
}

/**
 * Registration, the profile the server keeps and the favorites upload of this install.
 *
 * - **Registration** on first use and after `401 device_unauthorized`: a challenge, its proof of
 *   work on [cpu], then `POST /v1/devices`. The identity goes to [identities]; its id becomes the
 *   store's device id.
 * - **The device id switch.** Favorites made before registration carry the store's earlier id (a
 *   local UUID, or a previous install id after a `401` or a deletion), and the server refuses an
 *   entry naming another device. Adopting an identity rewrites every such entry under the new id
 *   with `setFavorite(item, state, 0)`: same state, `updatedAt` one millisecond later, pending.
 *   That runs before every upload, so a crash between `setDeviceId` and the rewrite heals on the
 *   next round, and it holds [OfflineStore.favoriteLock] so a toggle cannot interleave.
 * - **Profile**: `PATCH` when what [profile] answers differs from what the server last took (the
 *   push token, the locale, the permission, the app version) and at least once a day.
 * - **Favorites**: pending entries in batches of 500, the answer merged into the store with the
 *   same Rust merge, the batch acknowledged. An entry the server can never take (`400` or `422`
 *   with its index) is acknowledged and dropped rather than blocking the queue.
 * - **Stats** ([sendStats]): what the store drains, posted, acknowledged on 204. A body
 *   that fails stays pending in the store and goes with the next send.
 *
 * Rounds run one at a time in [scope]; requests made during one start the next. A failed round is
 * retried after the core's `deviceRetryMs` (30 s doubling to 30 min, ±20 %, never
 * shorter than `Retry-After`; none for `503 organization_suspended`) and when the network comes
 * back. Whether the attendee
 * deleted their data is kept by [identities], beside the identity. Nothing here blocks the
 * interface.
 */
class DeviceSync(
    private val api: DeviceApi?,
    /** The event's id, which registration names; null while unknown (no registration then). */
    private val eventId: suspend () -> String?,
    private val store: OfflineStore,
    private val identities: IdentityStore,
    private val profile: suspend () -> DeviceProfile,
    private val scope: CoroutineScope,
    private val onFavoritesMerged: suspend () -> Unit = {},
    private val now: () -> Instant = Instant::now,
    private val log: (String) -> Unit = {},
    private val cpu: CoroutineDispatcher = Dispatchers.Default,
    private val debounceMs: Long = 2_000,
    /** The default network is up; stats are not sent without one. */
    private val online: () -> Boolean = { true },
    /** A draw in [0, 1) for the retry's jitter. */
    private val random: () -> Double = { kotlin.random.Random.nextDouble() },
    /**
     * False in openodeon Go: the identity is only for claiming test tickets, so a round registers
     * and sends the profile, and never the store's favorites.
     */
    private val favorites: Boolean = true,
) {
    private val _status = MutableStateFlow<DeviceStatus>(if (api == null) DeviceStatus.Unavailable else DeviceStatus.Unregistered)
    val status: StateFlow<DeviceStatus> = _status.asStateFlow()

    private val lock = Mutex()
    private val statsLock = Mutex()
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private var worker: Job? = null
    private var retry: Job? = null
    private var debounce: Job? = null

    @Volatile private var failures = 0

    /** Starts the worker and asks for a round. */
    fun start() {
        if (_status.value == DeviceStatus.Unavailable) return
        if (worker == null) worker = scope.launch { for (signal in wake) round() }
        request()
    }

    /** Asks for a round: registration if needed, the profile, pending favorites. Never blocks. */
    fun request() {
        if (_status.value == DeviceStatus.Unavailable) return
        retry?.cancel()
        wake.trySend(Unit)
    }

    /** A favorite was toggled: its upload is debounced. */
    fun favoriteChanged() {
        if (_status.value == DeviceStatus.Unavailable) return
        debounce?.cancel()
        debounce = scope.launch {
            delay(debounceMs)
            request()
        }
    }

    /** The network is back: a round that failed runs again now. */
    fun onNetworkAvailable() {
        if (failures > 0) request()
    }

    /** After a deletion, the attendee asked to sync with the server again: registers anew. */
    suspend fun resume() {
        if (withContext(Dispatchers.IO) { identities.paused() }) {
            withContext(Dispatchers.IO) { identities.setPaused(false) }
            log("device: resumed")
        }
        if (_status.value == DeviceStatus.Paused) _status.value = DeviceStatus.Unregistered
        request()
    }

    private suspend fun round() {
        try {
            sync()
            failures = 0
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            failures++
            val failure = (e as? DeviceException)?.let { DeviceFailure.Call(CallFailure(it.status, it.code), it.retryAfterSeconds) }
                ?: DeviceFailure.Call(CallFailure(null, null), null)
            val wait = deviceRetryMs(failures, failure, random())
            if (wait == null) {
                // An answer, not an outage (CONTRACT.md): no retry until the next foreground or request.
                log("device round failed ($e); not retried")
                return
            }
            log("device round failed ($e), retry in ${wait / 1000} s")
            retry?.cancel()
            retry = scope.launch {
                delay(wait)
                wake.trySend(Unit)
            }
        }
    }

    /**
     * One round, for the worker and for tests: registers if needed (again after a `401`), adopts the
     * identity, patches the profile if due and uploads pending favorites. Throws what failed.
     */
    suspend fun sync() = lock.withLock {
        val api = api ?: return@withLock
        if (withContext(Dispatchers.IO) { identities.paused() }) {
            _status.value = DeviceStatus.Paused
            return@withLock
        }
        var registeredAgain = false
        while (true) {
            try {
                val identity = identities.load() ?: register(
                    api,
                    eventId() ?: run {
                        log("device: no event id yet, not registering")
                        return@withLock
                    },
                )
                if (favorites) adopt(identity)
                _status.value = DeviceStatus.Registered(identity.id)
                patchIfDue(api, identity)
                if (favorites) drain(api, identity)
                return@withLock
            } catch (e: DeviceException) {
                if (!e.unauthorized || registeredAgain) throw e
                // The server no longer knows this install: forget it, register again and post
                // every favorite again under the new id (adopt rewrites them).
                log("device: unauthorized, registering again")
                registeredAgain = true
                identities.clear()
                store.run {
                    setSetting(KEY_PROFILE, null)
                    setSetting(KEY_PATCHED_AT, null)
                }
                _status.value = DeviceStatus.Unregistered
            }
        }
    }

    /**
     * The identity a call of My tickets is made under: the install's, registered first when it has
     * none yet (a claim from a link can come before the first round has registered). Null without
     * a server, while the attendee's data is deleted ([DeviceStatus.Paused]) or before the event's
     * id is known; throws what registration failed with.
     */
    suspend fun identityForTickets(): DeviceIdentity? {
        if (api == null || withContext(Dispatchers.IO) { identities.paused() }) return null
        withContext(Dispatchers.IO) { identities.load() }?.let { return it }
        sync()
        return withContext(Dispatchers.IO) { identities.load() }
    }

    /** The registered install's id, if any; never registers. */
    suspend fun registeredId(): String? = withContext(Dispatchers.IO) { identities.load() }?.id

    /**
     * A call of My tickets was answered `401 device_unauthorized`: the server no longer knows the
     * install. It is forgotten and the next [identityForTickets] or round registers again.
     */
    suspend fun forget(identity: DeviceIdentity) = lock.withLock {
        if (identities.load() != identity) return@withLock
        log("device: unauthorized, registering again")
        identities.clear()
        store.run {
            setSetting(KEY_PROFILE, null)
            setSetting(KEY_PATCHED_AT, null)
        }
        _status.value = DeviceStatus.Unregistered
    }

    private suspend fun register(api: DeviceApi, eventId: String): DeviceIdentity {
        val p = profile()
        val challenge = api.challenge(eventId)
        val started = System.nanoTime()
        val pow = withContext(cpu) { ProofOfWork.solve(challenge.challenge, challenge.bits) }
        log("device: proof of work of ${challenge.bits} bits in ${(System.nanoTime() - started) / 1_000_000} ms, ${pow.substringAfterLast(':').toLong() + 1} tries")
        val identity = api.register(eventId, pow, PLATFORM, p)
        identities.save(identity)
        recordProfile(p)
        log("device: registered")
        return identity
    }

    /** Makes [identity]'s id the store's device id and rewrites entries written under another. */
    private suspend fun adopt(identity: DeviceIdentity) = store.favoriteLock.withLock {
        val rewritten = store.run {
            if (deviceId() != identity.id) setDeviceId(identity.id)
            val foreign = decode(favorites()).filter { it.deviceId != identity.id }
            for (f in foreign) setFavorite(f.itemId, f.favorite, 0)
            foreign.size
        }
        if (rewritten > 0) log("device: $rewritten favorites now under the install id")
    }

    private suspend fun patchIfDue(api: DeviceApi, identity: DeviceIdentity) {
        val p = profile()
        val (last, at) = store.run { setting(KEY_PROFILE) to setting(KEY_PATCHED_AT)?.toLongOrNull() }
        val sent = last?.let { runCatching { OpenodeonJson.decodeFromString(serializer<DeviceProfile>(), it) }.getOrNull() }
        val fresh = at != null && Duration.between(Instant.ofEpochMilli(at), now()) < DAY
        if (sent == p && fresh) return
        api.update(identity, p)
        recordProfile(p)
        log("device: profile sent")
    }

    private suspend fun recordProfile(p: DeviceProfile) = store.run {
        setSetting(KEY_PROFILE, OpenodeonJson.encodeToString(serializer<DeviceProfile>(), p))
        setSetting(KEY_PATCHED_AT, now().toEpochMilli().toString())
    }

    private suspend fun drain(api: DeviceApi, identity: DeviceIdentity) {
        var adoptedAgain = false
        repeat(MAX_BATCHES) {
            val batch = decode(store.run { pendingFavorites(BATCH.toUInt()) })
            if (batch.isEmpty()) return
            val (ok, bad) = batch.partition { valid(it, identity.id) }
            if (bad.isNotEmpty()) {
                log("device: dropping ${bad.size} favorites the server cannot take: ${bad.map { it.itemId }}")
                store.run { ackFavorites(encode(bad)) }
            }
            if (ok.isEmpty()) return@repeat
            try {
                val merged = api.mergeFavorites(identity, ok)
                store.favoriteLock.withLock {
                    store.run {
                        mergeFavorites(encode(merged))
                        ackFavorites(encode(ok))
                    }
                }
                onFavoritesMerged()
            } catch (e: DeviceException) {
                val index = e.index
                when {
                    e.status == 422 && e.code == "device_mismatch" && !adoptedAgain -> {
                        adoptedAgain = true
                        adopt(identity)
                    }
                    (e.status == 400 || e.status == 422) && index != null && index in ok.indices -> {
                        log("device: the server refused ${ok[index].itemId} (${e.code}), dropping it")
                        store.run { ackFavorites(encode(listOf(ok[index]))) }
                    }
                    e.status == 422 && e.code == "too_many_favorites" -> {
                        log("device: the server holds as many favorites as it takes")
                        return
                    }
                    else -> throw e
                }
            }
        }
    }

    /**
     * Deletes this install on the server (`DELETE /v1/devices/{id}`) with its favorites there, then
     * forgets the identity and what was pending. Local favorites stay. No registration follows until
     * the attendee favorites something or allows notifications. Throws when the server cannot be
     * reached; a server that no longer knows the install counts as done.
     */
    suspend fun deleteData() = lock.withLock {
        val identity = identities.load()
        if (identity != null && api != null) {
            try {
                api.delete(identity)
            } catch (e: DeviceException) {
                if (!e.unauthorized) throw e
            }
        }
        withContext(Dispatchers.IO) {
            identities.setPaused(true)
            identities.clear()
        }
        store.favoriteLock.withLock {
            store.run {
                setSetting(KEY_PROFILE, null)
                setSetting(KEY_PATCHED_AT, null)
                while (true) {
                    val pending = pendingFavorites(BATCH.toUInt())
                    if (decode(pending).isEmpty()) break
                    ackFavorites(pending)
                }
            }
        }
        if (_status.value != DeviceStatus.Unavailable) _status.value = DeviceStatus.Paused
        log("device: data deleted")
    }

    /**
     * Sends the store's pending counts: `drainStats`, `POST /stats`, and `ackStats` with
     * the same body on 204, until nothing is left (at most [MAX_STATS_BODIES] bodies). Only for a
     * registered install that is not paused, with a network. One send at a time: a second drain
     * before the first body's ack would send the same counts twice. A body that fails is dropped
     * and its counts stay pending. Answers the bodies sent; never throws but cancellation.
     */
    suspend fun sendStats(): Int = statsLock.withLock {
        val api = api ?: return@withLock 0
        if (!online() || withContext(Dispatchers.IO) { identities.paused() }) return@withLock 0
        val identity = identities.load() ?: return@withLock 0
        var sent = 0
        while (sent < MAX_STATS_BODIES) {
            val body = try {
                store.run { drainStats(now().toEpochMilli()) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log("stats: drain failed: $e")
                null
            } ?: break
            try {
                api.sendStats(identity, body)
                store.run { ackStats(body) }
                sent++
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log("stats: not sent ($e), kept for the next send")
                // The server no longer knows this install: the next round registers again.
                if ((e as? DeviceException)?.unauthorized == true) request()
                break
            }
        }
        if (sent > 0) log("stats: $sent sent")
        sent
    }

    /** Reads whether a deletion paused this install, for the status at launch. */
    suspend fun loadStatus() {
        if (_status.value == DeviceStatus.Unavailable) return
        _status.value = when {
            withContext(Dispatchers.IO) { identities.paused() } -> DeviceStatus.Paused
            else -> identities.load()?.let { DeviceStatus.Registered(it.id) } ?: DeviceStatus.Unregistered
        }
    }

    companion object {
        const val PLATFORM = "android"

        /** Entries one `POST /favorites` takes. */
        const val BATCH = 500
        private const val MAX_BATCHES = 20

        /** Stats bodies one send posts at most; what is left goes with the next. */
        const val MAX_STATS_BODIES = 5
        private val DAY: Duration = Duration.ofHours(24)

        const val KEY_PROFILE = "device.profile"
        const val KEY_PATCHED_AT = "device.patchedAt"

        private val ITEM_ID = Regex("^[a-z][a-z_]{0,31}:[A-Za-z0-9_-]{1,64}$")
        private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L
        private val LIST = ListSerializer(serializer<FavoriteEntry>())

        /** Whether the server can take [f] from install [id] (the server's favorite schema). */
        fun valid(f: FavoriteEntry, id: String): Boolean =
            ITEM_ID.matches(f.itemId) && f.updatedAt in 0..MAX_SAFE_INTEGER && f.deviceId == id

        fun decode(json: String): List<FavoriteEntry> = OpenodeonJson.decodeFromString(LIST, json)

        fun encode(list: List<FavoriteEntry>): String = OpenodeonJson.encodeToString(LIST, list)
    }
}
