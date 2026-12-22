package com.openodeon.scan

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import com.openodeon.core.CheckInOutcome
import com.openodeon.core.ScanConnectivity
import com.openodeon.core.ScanCounts
import com.openodeon.core.ScanEdition
import com.openodeon.core.ScanEngine
import com.openodeon.core.ScanException
import com.openodeon.core.ScanList
import com.openodeon.core.ScanOwnScan
import com.openodeon.core.ScanPending
import com.openodeon.core.ScanProfile
import com.openodeon.core.ScanRequest
import com.openodeon.core.ScanResponse
import com.openodeon.core.ScanResult
import com.openodeon.core.ScanStart
import com.openodeon.core.ScanStatus
import com.openodeon.core.ScanSyncStep
import com.openodeon.core.ScanTicketMatch
import com.openodeon.core.ScanUndoResult
import com.openodeon.core.ScanUndoStart
import com.openodeon.core.ScanUnpairReason
import com.openodeon.core.parseScanPairingCode
import com.openodeon.core.scanPairRequest
import com.openodeon.core.scanProbeIntervalMs
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

enum class Phase { Opening, Failed, Pairing, Paired }

enum class Screen { Lists, Scanner, Search, Device }

/** Why pairing did not happen, or why the device is back on the pairing screen. */
sealed interface PairingProblem {
    data object NotACode : PairingProblem
    data object Invalid : PairingProblem
    data object Suspended : PairingProblem
    data object Unreachable : PairingProblem
    data object Failed : PairingProblem
    data class Unpaired(val reason: ScanUnpairReason) : PairingProblem
}

data class PairingUi(val busy: Boolean = false, val problem: PairingProblem? = null)

/** A result on screen. [id] grows with each one, so the same outcome twice plays twice. */
data class ShownResult(val id: Long, val result: ScanResult) {
    val feedback: Feedback get() = feedbackOf(result)

    /** A result with the type's `checkInText` stays until dismissed. */
    val stays: Boolean get() = result.outcome == CheckInOutcome.OK && result.checkInText != null
}

/** One of this device's scans that may still be undone, with what it showed when known. */
data class RecentScan(val scan: ScanOwnScan, val label: String?)

sealed interface Notice {
    data class Undo(val result: ScanUndoResult) : Notice
    data object NothingToUndo : Notice
    data object NeedsConnection : Notice
    data object Failed : Notice
}

data class SearchUi(
    val query: String = "",
    val matches: List<ScanTicketMatch> = emptyList(),
    val searching: Boolean = false,
    val checkingIn: String? = null,
)

data class ScanState(
    val phase: Phase = Phase.Opening,
    val pairing: PairingUi = PairingUi(),
    val status: ScanStatus? = null,
    val edition: ScanEdition? = null,
    val lists: List<ScanList> = emptyList(),
    val screen: Screen = Screen.Lists,
    val listId: String? = null,
    val syncing: Boolean = false,
    val syncFailed: Boolean = false,
    val suspended: Boolean = false,
    val result: ShownResult? = null,
    val counts: ScanCounts? = null,
    val recent: List<RecentScan> = emptyList(),
    val notice: Notice? = null,
    val search: SearchUi = SearchUi(),
    val torch: Boolean = false,
    /** An invite link was opened on a paired scanner: it is not used, and a dialog says why. */
    val linkWhilePaired: Boolean = false,
) {
    val list: ScanList? get() = lists.firstOrNull { it.id == listId }
    val names: Boolean get() = status?.device?.profile == ScanProfile.NAMES
    val online: Boolean get() = status?.connectivity == ScanConnectivity.Online
}

/**
 * openodeon Scan's flow over the engine: pairing, sync rounds, scans online first or on the
 * device, undo, search, counts, expiry and unpairing (CONTRACT.md, "openodeon Scan"). Every engine
 * call runs on [engineDispatcher] (one thread: the calls block on SQLite and follow each other in
 * order); the calls the engine describes go through [transport] with the token from [tokens].
 * Nothing here touches Android, so the tests drive it against a fake server.
 */
class ScanController(
    private val openEngine: () -> ScanEngine,
    private val transport: ScanTransport,
    private val tokens: TokenStore,
    private val scope: CoroutineScope,
    private val engineDispatcher: CoroutineDispatcher,
    private val clock: () -> Long = System::currentTimeMillis,
    private val platform: String? = null,
    private val appVersion: String? = null,
    private val locale: () -> String? = { null },
) {
    private val _state = MutableStateFlow(ScanState())
    val state: StateFlow<ScanState> = _state.asStateFlow()

    private var engine: ScanEngine? = null
    private var token: String? = null
    private val resultIds = AtomicLong()
    private val scanning = AtomicBoolean(false)
    private val syncMutex = Mutex()
    @Volatile private var syncAgain = false
    private var clearJob: Job? = null
    private var tickJob: Job? = null
    private var searchJob: Job? = null
    /** The refresh of the counts under way, its list, and whether it is asked for again meanwhile. */
    private var countsJob: Job? = null
    private var countsList: String? = null
    private var countsAgain = false
    private var lastProbe = 0L
    private var lastSync = 0L
    /** An invite link opened before the store was: used once the phase is known. */
    private var waitingLink: String? = null
    /** What each scan of this process showed, by nonce: the undo list's labels. */
    private val labels = HashMap<String, String>()

    private suspend fun <T> e(block: ScanEngine.() -> T): T = withContext(engineDispatcher) { checkNotNull(engine) { "an engine call before the store opened" }.block() }

    private suspend fun send(request: ScanRequest): ScanResponse? = transport.send(request, token)

    // --- opening, foreground, expiry ------------------------------------------------------------

    /** Open the store and show pairing or the lists; a paired device syncs. */
    fun start() {
        scope.launch { open() }
    }

    private suspend fun open() {
        _state.update { it.copy(phase = Phase.Opening) }
        val opened = runCatching { withContext(engineDispatcher) { openEngine() } }
        val eng = opened.getOrNull()
        if (eng == null) {
            waitingLink = null
            _state.update { it.copy(phase = Phase.Failed) }
            return
        }
        engine = eng
        token = tokens.load()
        guard {
            if (e { checkExpiry(clock()) }) throw ScanException.Unpaired(ScanUnpairReason.LOCAL_EXPIRY)
            val device = e { device() }
            if (device != null && token == null) {
                // The Keystore lost its key: the device cannot call the server again.
                e { wipe() }
            }
            if (device == null || token == null) {
                tokens.clear()
                _state.update { ScanState(phase = Phase.Pairing, pairing = it.pairing) }
                return@guard
            }
            e { setLocale(locale()) }
            _state.update { it.copy(phase = Phase.Paired) }
            useWaitingLink()
            refresh()
            sync()
        }
        useWaitingLink()
    }

    private fun useWaitingLink() {
        val link = waitingLink ?: return
        waitingLink = null
        openLink(link)
    }

    /** Try opening the store again after it failed. */
    fun retryOpen() {
        scope.launch { open() }
    }

    /**
     * The app came to the foreground: check the expiry, sync, and keep a clock running for the
     * header, the probe while local-first and a sync every minute until [background].
     */
    fun foreground() {
        tickJob?.cancel()
        tickJob = scope.launch {
            if (engine != null && _state.value.phase == Phase.Paired) {
                guard {
                    if (e { checkExpiry(clock()) }) throw ScanException.Unpaired(ScanUnpairReason.LOCAL_EXPIRY)
                }
                sync()
            }
            while (isActive) {
                delay(TICK_MS)
                tick()
            }
        }
    }

    fun background() {
        tickJob?.cancel()
        tickJob = null
    }

    /** The network came back: upload what waits and read what changed. */
    fun networkAvailable() {
        if (_state.value.phase == Phase.Paired) scope.launch { sync() }
    }

    private suspend fun tick() {
        if (engine == null || _state.value.phase != Phase.Paired) return
        guard {
            refreshStatus()
            val now = clock()
            val connectivity = _state.value.status?.connectivity
            if (connectivity is ScanConnectivity.LocalFirst && now - lastProbe >= scanProbeIntervalMs()) probe()
            if (connectivity == ScanConnectivity.Online && now - lastSync >= SYNC_EVERY_MS) sync()
        }
    }

    private suspend fun probe() {
        lastProbe = clock()
        val answer = send(e { probeRequest() })
        e { applyProbe(answer, clock()) }
        refreshStatus()
        if (_state.value.online) sync()
    }

    // --- pairing --------------------------------------------------------------------------------

    /** A pairing code read by the camera or pasted. */
    fun pair(text: String) {
        if (_state.value.pairing.busy || engine == null) return
        _state.update { it.copy(pairing = PairingUi(busy = true)) }
        scope.launch {
            val problem = pairNow(text.trim())
            _state.update { it.copy(pairing = PairingUi(busy = false, problem = problem)) }
        }
    }

    /**
     * An invite link's address opened the app (`openodeon-scan://pair?link=…`). On the pairing
     * screen it pairs as a code does. A paired scanner keeps its pairing, since pairing erases what
     * the device holds, scans waiting to upload among it: [ScanState.linkWhilePaired] says so.
     * While the store is opening the link waits for the phase; a store that did not open drops it.
     */
    fun openLink(text: String) {
        when (_state.value.phase) {
            Phase.Opening -> waitingLink = text
            Phase.Failed -> Unit
            Phase.Pairing -> pair(text)
            Phase.Paired -> _state.update { it.copy(linkWhilePaired = true) }
        }
    }

    fun dismissLinkWhilePaired() = _state.update { it.copy(linkWhilePaired = false) }

    private suspend fun pairNow(text: String): PairingProblem? {
        val code = try {
            parseScanPairingCode(text)
        } catch (_: ScanException) {
            return PairingProblem.NotACode
        }
        val response = send(scanPairRequest(code, platform, appVersion)) ?: return PairingProblem.Unreachable
        val pairing = try {
            e { applyPairing(code, response, clock()) }
        } catch (x: ScanException) {
            return when (x) {
                is ScanException.PairingInvalid -> PairingProblem.Invalid
                is ScanException.Suspended -> PairingProblem.Suspended
                is ScanException.Unreachable -> PairingProblem.Unreachable
                else -> PairingProblem.Failed
            }
        }
        tokens.save(pairing.token)
        token = pairing.token
        labels.clear()
        e { setLocale(locale()) }
        _state.value = ScanState(phase = Phase.Paired)
        guard {
            refresh()
            sync()
        }
        return null
    }

    // --- sync -----------------------------------------------------------------------------------

    /**
     * One sync round: uploads while anything is queued, then downloads until the server has no
     * more. A round asked for while one runs follows it.
     */
    suspend fun sync() {
        if (engine == null || _state.value.phase != Phase.Paired) return
        if (!syncMutex.tryLock()) {
            syncAgain = true
            return
        }
        try {
            do {
                syncAgain = false
                lastSync = clock()
                _state.update { it.copy(syncing = true) }
                val ok = guard(onFail = false) { round() } ?: false
                _state.update { it.copy(syncing = false, syncFailed = !ok && it.phase == Phase.Paired) }
                if (_state.value.phase == Phase.Paired) guard { refresh() }
            } while (syncAgain && ok)
            refreshCounts()
        } finally {
            syncMutex.unlock()
        }
    }

    private suspend fun round(): Boolean {
        e { beginSync() }
        while (true) {
            when (val step = e { nextSyncStep(clock()) }) {
                is ScanSyncStep.Upload -> {
                    val answer = send(step.request) ?: return false
                    e { applyUpload(answer) }
                }
                is ScanSyncStep.Download -> {
                    val answer = send(step.request) ?: return false
                    e { applySync(answer, clock()) }
                }
                ScanSyncStep.Done -> {
                    _state.update { it.copy(suspended = false) }
                    return true
                }
            }
        }
    }

    /** Sync now, from the header's button. */
    fun syncNow() {
        scope.launch { sync() }
    }

    // --- screens --------------------------------------------------------------------------------

    fun openList(id: String) {
        _state.update { it.copy(screen = Screen.Scanner, listId = id, result = null, counts = null, notice = null) }
        refreshCounts()
    }

    fun openSearch() {
        if (_state.value.names) _state.update { it.copy(screen = Screen.Search, search = SearchUi()) }
    }

    fun openDevice() {
        _state.update { it.copy(screen = Screen.Device) }
    }

    /** Back: search and the device screen to where they came from, the scanner to the lists. */
    fun back(): Boolean {
        val s = _state.value
        val to = when (s.screen) {
            Screen.Lists -> return false
            Screen.Scanner -> Screen.Lists
            Screen.Search -> Screen.Scanner
            Screen.Device -> if (s.listId != null) Screen.Scanner else Screen.Lists
        }
        _state.update { it.copy(screen = to, result = null, notice = null, listId = if (to == Screen.Lists) null else it.listId) }
        return true
    }

    fun setTorch(on: Boolean) = _state.update { it.copy(torch = on) }

    fun dismissNotice() = _state.update { it.copy(notice = null) }

    // --- scanning -------------------------------------------------------------------------------

    /**
     * A code read by the camera (or a debug build's injected text). On the pairing screen it is
     * a pairing code; on the scanner a ticket. While a scan waits for its answer, or a result
     * waits to be dismissed, codes are dropped.
     */
    fun onCode(text: String) {
        val s = _state.value
        when {
            s.phase == Phase.Pairing -> pair(text)
            s.phase == Phase.Paired && s.screen == Screen.Scanner && s.listId != null -> {
                if (s.result?.stays == true) return
                if (!scanning.compareAndSet(false, true)) return
                scope.launch {
                    try {
                        scan(text, s.listId)
                    } finally {
                        scanning.set(false)
                    }
                }
            }
        }
    }

    private suspend fun scan(text: String, listId: String) {
        guard(onFail = Unit, failed = { _state.update { it.copy(notice = Notice.Failed) } }) {
            val result = when (val start = e { beginScan(text, listId, clock()) }) {
                ScanStart.Ignored -> return@guard
                is ScanStart.Decided -> start.result
                is ScanStart.Ask -> ask(start.pending, start.request)
            }
            show(result)
        }
    }

    /** Send the scan with its 800 ms; no answer decides on the device with the same nonce. */
    private suspend fun ask(pending: ScanPending, request: ScanRequest): ScanResult {
        val answer = send(request)
        return if (answer == null) e { finishScanUnanswered(pending, clock()) } else e { finishScan(pending, answer, clock()) }
    }

    /**
     * Shows a result and reads what the device holds after it. The next scan waits for this, so
     * nothing here waits for the network.
     */
    private suspend fun show(result: ScanResult) {
        val shown = ShownResult(resultIds.incrementAndGet(), result)
        if (result.recorded) labelOf(result)?.let { labels[result.nonce] = it }
        _state.update { it.copy(result = shown, notice = null) }
        clearJob?.cancel()
        if (!shown.stays) {
            clearJob = scope.launch {
                delay(if (shown.feedback == Feedback.Ok) OK_SHOWN_MS else REFUSED_SHOWN_MS)
                _state.update { if (it.result?.id == shown.id) it.copy(result = null) else it }
            }
        }
        refresh()
        if (result.recorded) refreshCounts()
        val c = _state.value.status?.connectivity
        if (result.queued && c == ScanConnectivity.Online) scope.launch { sync() }
    }

    fun dismissResult() {
        clearJob?.cancel()
        _state.update { it.copy(result = null) }
    }

    /** The manual offline switch: decide on the device until it is off again. */
    fun setOffline(offline: Boolean) {
        scope.launch {
            guard {
                e { setOffline(offline) }
                refreshStatus()
                if (!offline) sync()
            }
        }
    }

    // --- undo -----------------------------------------------------------------------------------

    fun undoLast() {
        val last = _state.value.recent.firstOrNull()
        if (last == null) {
            _state.update { it.copy(notice = Notice.NothingToUndo) }
            return
        }
        undo(last.scan.nonce)
    }

    fun undo(nonce: String) {
        scope.launch {
            guard(onFail = Unit, failed = { _state.update { it.copy(notice = Notice.Failed) } }) {
                val result = when (val start = e { beginUndo(nonce, clock()) }) {
                    is ScanUndoStart.Done -> start.result
                    is ScanUndoStart.Ask -> {
                        val answer = send(start.request)
                        if (answer == null) e { finishUndoUnanswered(nonce, clock()) } else e { finishUndo(nonce, answer, clock()) }
                    }
                }
                _state.update { it.copy(notice = Notice.Undo(result), result = null) }
                refresh()
                refreshCounts()
                if (result == ScanUndoResult.QUEUED && _state.value.online) sync()
            }
        }
    }

    // --- search (names devices) -------------------------------------------------------------------

    /** What the device holds at once, then the server's answer while online. */
    fun search(query: String) {
        val listId = _state.value.listId ?: return
        _state.update { it.copy(search = it.search.copy(query = query)) }
        searchJob?.cancel()
        if (query.trim().length < 2) {
            _state.update { it.copy(search = it.search.copy(matches = emptyList(), searching = false)) }
            return
        }
        searchJob = scope.launch {
            delay(SEARCH_DEBOUNCE_MS)
            guard {
                val local = e { search(listId, query.trim(), SEARCH_LIMIT) }
                _state.update { it.copy(search = it.search.copy(matches = local, searching = it.online)) }
                if (_state.value.online) {
                    val answer = send(e { searchRequest(listId, query.trim()) })
                    val remote = answer?.let { runCatching { e { applySearch(it) } }.getOrNull() }
                    _state.update {
                        if (it.search.query != query) it
                        else it.copy(search = it.search.copy(matches = remote ?: local, searching = false))
                    }
                }
            }
        }
    }

    /** Check in a ticket found by search: online only, the device holds no secret for it. */
    fun checkIn(ticketId: String) {
        val listId = _state.value.listId ?: return
        _state.update { it.copy(search = it.search.copy(checkingIn = ticketId)) }
        scope.launch {
            guard(onFail = Unit, failed = { _state.update { it.copy(notice = Notice.Failed) } }) {
                val start = e { beginTicketCheckIn(ticketId, listId, clock()) }
                val result = when (start) {
                    is ScanStart.Ask -> {
                        val answer = send(start.request)
                        if (answer == null) {
                            _state.update { it.copy(notice = Notice.NeedsConnection) }
                            return@guard
                        }
                        e { finishScan(start.pending, answer, clock()) }
                    }
                    is ScanStart.Decided -> start.result
                    ScanStart.Ignored -> return@guard
                }
                _state.update { it.copy(screen = Screen.Scanner) }
                show(result)
            }
            _state.update { it.copy(search = it.search.copy(checkingIn = null)) }
        }
    }

    // --- unpairing ------------------------------------------------------------------------------

    /** "Unpair and erase": everything the device holds and its token. */
    fun unpair() {
        scope.launch {
            countsJob?.cancel()
            runCatching { e { wipe() } }
            tokens.clear()
            token = null
            labels.clear()
            _state.value = ScanState(phase = Phase.Pairing)
        }
    }

    private fun unpaired(reason: ScanUnpairReason) {
        tokens.clear()
        token = null
        labels.clear()
        clearJob?.cancel()
        countsJob?.cancel()
        _state.value = ScanState(phase = Phase.Pairing, pairing = PairingUi(problem = PairingProblem.Unpaired(reason)))
    }

    // --- reading the engine -----------------------------------------------------------------------

    private suspend fun refreshStatus() {
        val status = e { status(clock()) }
        _state.update { it.copy(status = status) }
    }

    private suspend fun refresh() {
        val now = clock()
        val status = e { status(now) }
        val lists = e { lists() }
        val edition = e { edition() }
        val recent = e { undoable(now) }.map { RecentScan(it, labels[it.nonce]) }
        _state.update { s ->
            s.copy(
                status = status,
                edition = edition,
                lists = lists,
                recent = recent,
                // A list gone from the device's scope closes its scanner.
                listId = s.listId?.takeIf { id -> lists.any { it.id == id } },
                screen = if (s.listId != null && lists.none { it.id == s.listId } && s.screen != Screen.Device) Screen.Lists else s.screen,
            )
        }
    }

    /**
     * Reads the counts of the list being scanned in the background: nothing waits for them. One
     * request at a time; asked for again meanwhile, one more follows it, so the last answer holds
     * every scan shown. For another list, the request under way is dropped.
     */
    private fun refreshCounts() {
        val listId = _state.value.listId ?: return
        if (countsJob?.isActive == true && countsList == listId) {
            countsAgain = true
            return
        }
        countsJob?.cancel()
        countsList = listId
        countsJob = scope.launch {
            guard {
                do {
                    countsAgain = false
                    readCounts(listId)
                } while (countsAgain)
            }
        }
    }

    /** Every device's counts while online, else what this one holds. */
    private suspend fun readCounts(listId: String) {
        val counts = if (_state.value.online) {
            val answer = send(e { countsRequest(listId) })
            answer?.let { runCatching { e { applyCounts(it) } }.getOrNull() }
        } else {
            null
        } ?: e { counts(listId) }
        _state.update { if (it.listId == listId) it.copy(counts = counts) else it }
    }

    /**
     * Runs [block], turning what the engine throws into what the screens show: unpaired back to
     * pairing, suspended as such; anything else is [failed] and answers [onFail].
     */
    private suspend fun <T> guard(onFail: T? = null, failed: () -> Unit = {}, block: suspend () -> T): T? = try {
        block()
    } catch (x: ScanException) {
        when (x) {
            is ScanException.Unpaired -> unpaired(x.reason)
            is ScanException.NotPaired -> unpaired(ScanUnpairReason.UNAUTHORIZED)
            is ScanException.Suspended -> _state.update { it.copy(suspended = true) }
            else -> failed()
        }
        onFail
    }

    companion object {
        const val TICK_MS = 1_000L
        const val SYNC_EVERY_MS = 60_000L
        const val OK_SHOWN_MS = 1_500L
        const val REFUSED_SHOWN_MS = 4_000L
        const val SEARCH_DEBOUNCE_MS = 250L
        const val SEARCH_LIMIT = 50u

        /** A line naming what a result was: holder, type, session. */
        fun labelOf(r: ScanResult): String? =
            listOfNotNull(r.holderName, r.typeName, r.sessionTitle).takeIf { it.isNotEmpty() }?.joinToString(" · ")
    }
}

/** The three kinds of result a gate tells apart by colour, icon, sound and haptic. */
enum class Feedback { Ok, Refused, Attention }

/** `ok` is Ok, unless the type asks staff to check something; a test ticket needs attention. */
fun feedbackOf(r: ScanResult): Feedback = when (r.outcome) {
    CheckInOutcome.OK -> if (r.checkInText != null) Feedback.Attention else Feedback.Ok
    CheckInOutcome.TEST -> Feedback.Attention
    else -> Feedback.Refused
}
