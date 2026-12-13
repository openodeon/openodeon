package com.openodeon.app.tickets

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import com.openodeon.app.device.DeviceException
import com.openodeon.app.device.DeviceIdentity
import com.openodeon.app.device.KeystoreSeal
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.ClaimKind
import com.openodeon.app.sync.OfflineStore
import com.openodeon.generated.OpenodeonJson
import java.io.File
import java.io.IOException
import java.time.Instant
import kotlinx.serialization.serializer

/** A buyer's link waiting to be claimed. Its [token] is a secret: [toString] leaves it out. */
@Serializable
class PendingClaim(val kind: ClaimKind, val token: String) {
    override fun equals(other: Any?) = other is PendingClaim && other.kind == kind && other.token == token

    override fun hashCode() = kind.hashCode() * 31 + token.hashCode()

    override fun toString() = "PendingClaim($kind)"
}

/**
 * The links an install could not claim yet (offline, the server unreachable), kept until a claim
 * gets an answer. Never in the store, preferences or a log: [SealedPendingClaims] keeps them in a
 * file sealed by the Keystore.
 */
interface PendingClaims {
    fun load(): List<PendingClaim>

    fun save(claims: List<PendingClaim>)
}

class MemoryPendingClaims(private var claims: List<PendingClaim> = emptyList()) : PendingClaims {
    override fun load() = claims

    override fun save(claims: List<PendingClaim>) {
        this.claims = claims
    }
}

/**
 * The pending links in [file] under `noBackupFilesDir`, AES-GCM sealed with the Keystore key of the
 * install's identity ([KeystoreSeal]): not in any backup or device transfer, deleted once empty.
 */
class SealedPendingClaims(private val file: File, private val seal: KeystoreSeal = KeystoreSeal(KeystoreSeal.DEVICE_ALIAS)) : PendingClaims {
    private val list = ListSerializer(serializer<PendingClaim>())

    override fun load(): List<PendingClaim> =
        seal.open(file)?.let { runCatching { OpenodeonJson.decodeFromString(list, it.decodeToString()) }.getOrNull() }.orEmpty()

    override fun save(claims: List<PendingClaim>) {
        if (claims.isEmpty()) file.delete() else seal.seal(file, OpenodeonJson.encodeToString(list, claims).encodeToByteArray())
    }
}

/** Why a link was not claimed. */
enum class ClaimFailure {
    /** `404 order_not_found`: another event's, revoked, forged, or no such order or ticket. */
    NotFound,

    /** `409 order_anonymized`: the buyer's data were erased. */
    Anonymized,

    /** Not an order's or a ticket's link at all ([com.openodeon.app.navigation.AppLink.BadClaim]). */
    Invalid,

    /** The attendee deleted their data on the server: no identity to claim under until they sync again. */
    Paused,

    /** This build has no server. */
    Unavailable,
}

sealed interface ClaimStatus {
    data object Working : ClaimStatus

    /** Claimed: [ids] are the tickets the link opens that show (none while the order is not paid). */
    data class Done(val ids: List<String>) : ClaimStatus

    /** No answer ([offline]: no connection; else the server unreachable or busy): the link is kept and claimed later. */
    data class Waiting(val offline: Boolean = true) : ClaimStatus

    data class Failed(val reason: ClaimFailure) : ClaimStatus

    /** An address was verified: it brought [count] tickets (0: none yet). */
    data class EmailFound(val count: Int) : ClaimStatus
}

/** The address this install verified, as the phone keeps it: the buyer's [name] for the checkout, and the device id it was verified under. */
@Serializable
data class EmailLink(val email: String, val name: String? = null, val device: String)

/** Why a step of verifying an address did not go through. */
sealed interface EmailFailure {
    /** `400`: not an address. */
    data object InvalidAddress : EmailFailure

    /** `409 mail_not_configured`: the install sends no mail; the feature hides. */
    data object Unavailable : EmailFailure

    /** `429`: try again after [seconds]. */
    data class RateLimited(val seconds: Long) : EmailFailure

    /** `502 mail_unavailable`: the mail could not be sent. */
    data object MailFailed : EmailFailure

    /** `422 code_invalid`, whatever the reason. */
    data object CodeInvalid : EmailFailure

    data object Offline : EmailFailure

    data object Paused : EmailFailure
}

/** A step of verifying an address the server refused or could not get. */
class EmailException(val failure: EmailFailure, cause: Throwable? = null) : Exception(failure.toString(), cause)

/** What My tickets shows. */
data class TicketsState(
    /** The store has been read once. */
    val loaded: Boolean = false,
    /** In the server's order. */
    val tickets: List<DeviceTicket> = emptyList(),
    val refreshing: Boolean = false,
    /** The last call to the server got no answer: what shows is what the phone holds. */
    val offline: Boolean = false,
    /** The last claim of a link, until dismissed. */
    val claim: ClaimStatus? = null,
    /** Links waiting to be claimed. */
    val pending: Int = 0,
    /** The last state of the moment read, kept offline. */
    val availability: Availability? = null,
    /** This build talks to a server. */
    val available: Boolean = true,
    /**
     * A checkout's order was just claimed with its code and brought new tickets: My tickets is to
     * show ([MyTickets.consumeLanded]).
     */
    val landed: Boolean = false,
    /**
     * The passes and day tickets chosen in the `sale` block: a quantity per type id. Kept while the
     * app runs, until the bar's Clear, and emptied once a checkout the app opened was paid and
     * claimed.
     */
    val passChoice: Map<String, Int> = emptyMap(),
    /** What was chosen in a session's sheet, by session id, kept as [passChoice] is: closing the sheet keeps it. */
    val sessionChoices: Map<String, Map<String, Int>> = emptyMap(),
    /** The address this install verified; null when none. */
    val emailLink: EmailLink? = null,
    /**
     * The install can verify an address (`GET …/email`'s `available`), as last read and kept in the
     * store; null until the server said ([MyTickets.readEmailOffer]).
     */
    val emailAvailable: Boolean? = null,
    /**
     * The phone holds tickets an address brought that the install's identity has no verified
     * address for now (it registered again, or its data were deleted): they stay, and My tickets
     * asks to confirm the address again.
     */
    val emailLapsed: Boolean = false,
    /** The address a code was last sent to, and when (epoch ms): the code's step shows again while it is good. */
    val codeSent: Pair<String, Long>? = null,
) {
    /**
     * "Find my tickets by email" is offered: a server known to send mail (never while unknown). In
     * openodeon Go too, where the address brings the orders bought for real with it, never test
     * orders. The same rule as iOS's.
     */
    val offersEmail: Boolean get() = available && emailAvailable == true
}

/** A call of a pass's booking that the server refused or could not get, by its error code. */
class TicketCallException(val code: String?, val offline: Boolean, cause: Throwable? = null) : Exception(code ?: "offline", cause)

/**
 * My tickets (G3): the install's claimed tickets as the store keeps them, claims of buyers'
 * links, refreshes from the server, removal, a pass's bookings, and the state of the moment of
 * what the event sells.
 *
 * - **Claims** run under the install's identity ([identity]; it registers first when the install
 *   has none yet). A link is kept in [pending] (sealed, [SealedPendingClaims]) until the server
 *   answers it: claimed, the store takes the answer's tickets (`replaceTickets`); refused, it is
 *   dropped and said why; no answer, it is claimed again on the next launch, foreground or network.
 * - **Refresh** (`GET /v1/devices/{id}/tickets`) replaces the store's tickets with the server's
 *   set, so a ticket the server stops returning (its links revoked, removed elsewhere) goes. It
 *   runs on launch, foreground, a pull and after a claim, once the install holds or held tickets, and
 *   after the store was rebuilt ([recovered]), which restores them.
 * - `401` forgets the identity ([forget]) and tries once more under a new one.
 * - The stored tickets belong to the identity they were claimed under ([KEY_OWNER]). Under any
 *   other one (registered again, or anew against another address) they are claimed again with
 *   their own links before a call ([adopt]); until one of those claims is taken, an answer adds to
 *   the stored tickets and removes none, so an identity that knows nothing never wipes them.
 * - **A checkout the app opened** ([openingCheckout]) carries the install's claim code, kept in
 *   [codes] (sealed, [SealedCheckoutCodes]): the one still waiting is used again. The app asks the server about it on [CheckoutClaims]'
 *   schedule (while the Custom Tab is open, then in bursts back in the foreground and at launch):
 *   once its order is paid, the order is claimed under the install's identity as its link claims
 *   it, the code is dropped, what was chosen is emptied, and when that brought tickets the install
 *   did not hold,
 *   [onCheckoutClaimed] brings the app back over the Custom Tab, a moment later
 *   ([CheckoutClaims.RETURN_DWELL_MS]: the order page says the app is coming), and My tickets shows them
 *   ([TicketsState.landed]). When "Save to the app" claimed the order first, it brings nothing new
 *   and nothing more shows. An order that ended drops its code once the tab is closed.
 * - **A verified address** ([EmailLink], [KEY_EMAIL]) brings the install the orders made with it
 *   (`byEmail` tickets). Those are never claimed again with their links under a new identity: the
 *   new identity has no address, so they stay as they are ([TicketsState.emailLapsed]) until the
 *   address is confirmed again, and only removing the address takes them off.
 */
class MyTickets(
    private val api: TicketApi?,
    private val store: OfflineStore,
    private val pending: PendingClaims,
    private val identity: suspend () -> DeviceIdentity?,
    private val forget: suspend (DeviceIdentity) -> Unit,
    private val paused: suspend () -> Boolean,
    private val locale: () -> String,
    private val eventId: () -> String?,
    private val scope: CoroutineScope,
    private val now: () -> Instant = Instant::now,
    private val log: (String) -> Unit = {},
    private val codes: CheckoutCodes = MemoryCheckoutCodes(),
    /** A checkout's order was claimed while its Custom Tab may still be in front: bring the app back. */
    var onCheckoutClaimed: () -> Unit = {},
    /** The registered identity's id, without registering. */
    private val identityId: suspend () -> String? = { null },
    /** How long the order page's confirmation stays up before [onCheckoutClaimed]; tests wait none. */
    private val returnDwellMs: Long = CheckoutClaims.RETURN_DWELL_MS,
) {
    private val _state = MutableStateFlow(TicketsState(available = api != null))
    val state: StateFlow<TicketsState> = _state.asStateFlow()

    private val claims = Mutex()
    private val refreshes = Mutex()

    /** The store was rebuilt when opened: its tickets are gone and are restored from the server. */
    @Volatile var recovered: Boolean = false

    /** After the store opened: what it holds, the cached availability, then the server's. */
    suspend fun start() {
        if (store.run { recovery() } != null) recovered = true
        reload()
        val cached = store.run { setting(KEY_AVAILABILITY) }?.let { Availability.decode(it.substringAfter(':'), it.substringBefore(':').toLongOrNull() ?: 0) }
        _state.update { it.copy(availability = cached, pending = withContext(Dispatchers.IO) { pending.load() }.size) }
        scope.launch { retryPending() }
        scope.launch { refresh() }
        started = true
        askCodes()
    }

    @Volatile private var started = false

    fun onForeground() {
        if (!started) return
        scope.launch { retryPending() }
        scope.launch { refresh() }
        // Back from the checkout's Custom Tab, or from anywhere: the codes waiting are asked about.
        tabOpenedAt = null
        askCodes()
    }

    // Checkouts opened with a claim code.

    /** The checkout's Custom Tab opened then, and the app has not come back to the front since. */
    @Volatile private var tabOpenedAt: Long? = null
    private var burstStartedAt: Long? = null
    private var burstAsked = 0
    private var backoffUntil = 0L
    private var asking: Job? = null

    /**
     * The address to open for [url]: the checkout of [ticketsUrl] gets the claim code still
     * waiting, its hour starting anew, else a new one, kept first, and the app asks about it while
     * the Custom Tab is open. Any other address is itself.
     */
    fun openingCheckout(url: String, ticketsUrl: String?): String {
        if (api == null || !CheckoutClaims.isCheckout(url, ticketsUrl)) return url
        val at = now().toEpochMilli()
        val code = CheckoutCode(CheckoutClaims.live(codes.load(), at).firstOrNull()?.code ?: CheckoutClaims.newCode(), at)
        codes.save(listOf(code))
        tabOpenedAt = at
        log("tickets: checkout opened with a claim code")
        askCodes()
        // The verified address and its buyer's name fill the checkout's form (`#…&email=&name=`).
        val link = _state.value.emailLink
        return CheckoutClaims.withCode(url, code.code, link?.email, link?.name)
    }

    /** The app's Activity is in front again: a checkout's Custom Tab that was open is closed. */
    fun checkoutClosed() {
        if (tabOpenedAt == null) return
        tabOpenedAt = null
        askCodes()
    }

    /** My tickets was shown for [TicketsState.landed]. */
    fun consumeLanded() = _state.update { it.copy(landed = false) }

    /** (Re)starts the asks: the tab's schedule while it is open, else a new burst. */
    private fun askCodes() {
        if (api == null) return
        synchronized(this) {
            burstStartedAt = now().toEpochMilli()
            burstAsked = 0
            asking?.cancel()
            asking = scope.launch { askLoop() }
        }
    }

    private suspend fun askLoop() {
        // The first ask of an opening goes at once: it names the code as this install's on the
        // server, so the order the checkout holds is the install's from then on.
        var first = tabOpenedAt != null
        while (true) {
            val at = now().toEpochMilli()
            val live = CheckoutClaims.live(withContext(Dispatchers.IO) { codes.load() }, at)
            if (live.isEmpty()) return
            val wait = if (first) 0L else CheckoutClaims.nextDelay(at, tabOpenedAt, burstStartedAt, burstAsked) ?: return
            first = false
            kotlinx.coroutines.delay(maxOf(wait, backoffUntil - at))
            if (tabOpenedAt == null) burstAsked++
            askRound()
        }
    }

    /** Asks once about each code still worth asking about, until a refusal says to wait. */
    internal suspend fun askRound() {
        val live = CheckoutClaims.live(withContext(Dispatchers.IO) { codes.load() }, now().toEpochMilli())
        for (code in live) {
            if (!ask(code)) break
        }
    }

    /** When the next round may run, after a `429`; 0 when it need not wait. */
    internal val waitUntil: Long get() = backoffUntil

    /** Asks about one code; false to stop this round (a refusal to wait, no identity). */
    private suspend fun ask(code: CheckoutCode): Boolean = claims.withLock {
        val api = api ?: return@withLock false
        try {
            val held = store.run { tickets().map { it.id }.toSet() }
            val owned = authed { id -> api.claimCode(id, code.code, locale()) } ?: return@withLock false
            when (val answer = CheckoutClaims.parse(owned.answer)) {
                is CodeAnswer.Claimed -> {
                    keep(Owned(answer.answer, owned.owned))
                    store.run { setSetting(KEY_CLAIMED, "1") }
                    dropCode(code)
                    reload()
                    val fresh = answer.claimed.any { it !in held }
                    log("tickets: checkout's order claimed${if (fresh) "" else ", already held"}")
                    // What was chosen is bought, whichever way its tickets came.
                    _state.update { it.copy(passChoice = emptyMap(), sessionChoices = emptyMap()) }
                    // New here, or brought by a refresh while the checkout's tab is still open (the
                    // order is the install's from its hold): said, and the app comes back over it.
                    val front = tabOpenedAt != null
                    if (fresh || (front && answer.claimed.isNotEmpty())) {
                        _state.update { it.copy(claim = ClaimStatus.Done(answer.claimed), landed = true) }
                        // The tickets are kept; the page that says the app is coming stays up a moment,
                        // unless the person closed the tab meanwhile.
                        if (front && returnDwellMs <= 0) {
                            onCheckoutClaimed()
                        } else if (front) {
                            scope.launch {
                                kotlinx.coroutines.delay(returnDwellMs)
                                if (tabOpenedAt != null) onCheckoutClaimed()
                            }
                        }
                    }
                }
                CodeAnswer.Ended -> if (tabOpenedAt == null) {
                    dropCode(code)
                    log("tickets: checkout's order ended")
                }
                CodeAnswer.Waiting, null -> if (com.openodeon.app.BuildConfig.DEBUG) log("tickets: checkout's order not paid yet")
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: DeviceException) {
            when {
                e.status == 429 -> {
                    backoffUntil = now().toEpochMilli() + maxOf((e.retryAfterSeconds ?: 0) * 1000, CheckoutClaims.MIN_BACKOFF_MS)
                    false
                }
                // A code the server refuses as none: never asked again.
                e.status == 400 -> {
                    dropCode(code)
                    true
                }
                else -> true
            }
        } catch (e: Exception) {
            log("tickets: claim code not answered (${e.javaClass.simpleName})")
            true
        }
    }

    private suspend fun dropCode(code: CheckoutCode) = withContext(Dispatchers.IO) { codes.save(codes.load().filter { it != code }) }

    fun onNetworkAvailable() {
        if (started && _state.value.pending > 0) scope.launch { retryPending() }
    }

    fun dismissClaim() = _state.update { it.copy(claim = null) }

    /** Reads the store's tickets into [state]. */
    suspend fun reload() {
        val (held, link, available) = store.run { Triple(tickets().mapNotNull { DeviceTicket.decode(it.data) }, setting(KEY_EMAIL), setting(KEY_EMAIL_AVAILABLE)) }
        val kept = link?.let { runCatching { OpenodeonJson.decodeFromString(serializer<EmailLink>(), it) }.getOrNull() }
        if (device == null) device = runCatching { identityId() }.getOrNull()
        _state.update {
            it.copy(loaded = true, tickets = held, emailLink = kept, emailAvailable = available?.let { a -> a == "1" }, emailLapsed = TicketRules.emailLapsed(held, kept, device))
        }
    }

    /** The device id of the identity the last call ran under. */
    @Volatile private var device: String? = null

    /** A buyer's link the person opened: kept until the server answers, then claimed. */
    suspend fun claim(kind: ClaimKind, token: String) {
        val claim = PendingClaim(kind, token)
        if (api == null) {
            _state.update { it.copy(claim = ClaimStatus.Failed(ClaimFailure.Unavailable)) }
            return
        }
        withContext(Dispatchers.IO) { pending.save(pending.load().filter { it != claim } + claim) }
        _state.update { it.copy(claim = ClaimStatus.Working, pending = it.pending + 1) }
        // An order's link that brings tickets while a checkout the app opened waits is that
        // checkout's ("Save to the app" on its order page): what was chosen is bought.
        val fromCheckout = kind == ClaimKind.Order &&
            (tabOpenedAt != null || withContext(Dispatchers.IO) { CheckoutClaims.live(codes.load(), now().toEpochMilli()) }.isNotEmpty())
        val status = attempt(api, claim)
        _state.update {
            if (fromCheckout && status is ClaimStatus.Done && status.ids.isNotEmpty()) {
                it.copy(claim = status, passChoice = emptyMap(), sessionChoices = emptyMap())
            } else {
                it.copy(claim = status)
            }
        }
    }

    /** A buyer's link the person opened ([AppLink.Claim], [AppLink.BadClaim]): claimed in the app's scope. */
    fun open(link: AppLink) {
        when (link) {
            is AppLink.Claim -> scope.launch { claim(link.kind, link.token) }
            is AppLink.BadClaim -> invalidLink()
            else -> Unit
        }
    }

    /** A link that is no order's or ticket's: said, nothing claimed. */
    fun invalidLink() = _state.update { it.copy(claim = ClaimStatus.Failed(ClaimFailure.Invalid)) }

    /** Claims what waits, one at a time; the status of a link the person sees waiting follows. */
    suspend fun retryPending() {
        if (api == null) return
        val waiting = withContext(Dispatchers.IO) { pending.load() }
        _state.update { it.copy(pending = waiting.size) }
        for (claim in waiting) {
            val status = attempt(api, claim)
            if (_state.value.claim is ClaimStatus.Waiting || status is ClaimStatus.Done) _state.update { it.copy(claim = status) }
            if (status is ClaimStatus.Waiting) break
        }
    }

    private suspend fun attempt(api: TicketApi, claim: PendingClaim): ClaimStatus = claims.withLock {
        // Claimed meanwhile by another attempt.
        if (claim !in withContext(Dispatchers.IO) { pending.load() }) return@withLock ClaimStatus.Done(emptyList())
        val status = try {
            val owned = authed { id -> api.claim(id, claim.kind, claim.token, locale()) }
            if (owned == null) {
                if (paused()) ClaimStatus.Failed(ClaimFailure.Paused) else ClaimStatus.Waiting()
            } else {
                val answer = owned.answer
                keep(owned)
                store.run { setSetting(KEY_CLAIMED, "1") }
                reload()
                log("tickets: ${claim.kind.name.lowercase()} claimed")
                ClaimStatus.Done(TicketRules.claimedIds(answer))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: DeviceException) {
            when {
                e.status == 404 -> ClaimStatus.Failed(ClaimFailure.NotFound)
                e.status == 409 && e.code == "order_anonymized" -> ClaimStatus.Failed(ClaimFailure.Anonymized)
                e.status == 400 || e.status == 409 || e.status == 403 || e.status == 422 -> ClaimStatus.Failed(ClaimFailure.NotFound)
                else -> ClaimStatus.Waiting(offline = false)
            }
        } catch (e: Exception) {
            log("tickets: claim not answered (${e.javaClass.simpleName}), kept")
            ClaimStatus.Waiting()
        }
        if (status !is ClaimStatus.Waiting && status != ClaimStatus.Failed(ClaimFailure.Paused)) {
            withContext(Dispatchers.IO) { pending.save(pending.load().filter { it != claim }) }
        }
        val left = withContext(Dispatchers.IO) { pending.load() }.size
        _state.update { it.copy(pending = left, offline = (status as? ClaimStatus.Waiting)?.offline == true) }
        status
    }

    /**
     * The server's set replaces the store's ([force]: whatever the install held). Without a claim
     * ever made and nothing held, nothing is asked. False when the server could not be asked.
     */
    suspend fun refresh(force: Boolean = false): Boolean = refresh(force, keepEmail = true)

    /** [keepEmail]: tickets an address brought stay while the address lapsed; false once the person removed it. */
    private suspend fun refresh(force: Boolean, keepEmail: Boolean): Boolean = refreshes.withLock {
        if (api == null) return@withLock false
        val due = force || recovered || _state.value.tickets.isNotEmpty() || store.run { setting(KEY_CLAIMED) } != null
        if (!due) return@withLock true
        _state.update { it.copy(refreshing = true) }
        try {
            // The address first: what it says decides whether tickets it brought stay ([keep]).
            try {
                authed { id -> api.email(id) }?.let { applyEmail(it.answer) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log("tickets: address not read (${(e as? DeviceException)?.status ?: e.javaClass.simpleName})")
            }
            val owned = authed { id -> api.tickets(id, locale()) } ?: return@withLock false
            keep(owned, keepEmail)
            val count = store.run {
                setSetting(KEY_CLAIMED, "1")
                tickets().size
            }
            recovered = false
            reload()
            _state.update { it.copy(offline = false) }
            log("tickets: $count held")
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log("tickets: refresh failed (${(e as? DeviceException)?.status ?: e.javaClass.simpleName})")
            _state.update { it.copy(offline = e !is DeviceException || e.status >= 500 || e.status == 429) }
            false
        } finally {
            _state.update { it.copy(refreshing = false) }
        }
    }

    /** Removes [ticketId] from this install on the server, then shows the server's set. Throws a [TicketCallException]. */
    suspend fun remove(ticketId: String) {
        call { api, id -> api.remove(id, ticketId) }
        refresh(force = true)
    }

    /** What the pass [passId] books, for a session's screen. Throws a [TicketCallException]. */
    suspend fun passSessions(passId: String): PassSessions {
        val answer = call { api, id -> api.passSessions(id, passId, locale()) }.answer
        return runCatching { OpenodeonJson.decodeFromString(serializer<PassSessions>(), answer) }.getOrElse { throw TicketCallException("invalid_answer", false, it) }
    }

    /** Books [sessionId] with the pass [passId]; the store takes the install's tickets the server answers. */
    suspend fun book(passId: String, sessionId: String) {
        keep(call { api, id -> api.book(id, passId, sessionId, locale()) })
        reload()
    }

    suspend fun cancelBooking(passId: String, bookingId: String) {
        keep(call { api, id -> api.cancelBooking(id, passId, bookingId, locale()) })
        reload()
    }

    /** The state of the moment of what the event sells, read again when older than 20 seconds. */
    /** Sets how many of pass or day ticket [typeId] are chosen in the `sale` block (0: none). */
    fun choosePass(typeId: String, quantity: Int) = _state.update {
        it.copy(passChoice = if (quantity > 0) it.passChoice + (typeId to quantity) else it.passChoice - typeId)
    }

    /** Sets the `sale` block's whole choice: empty for Clear, the earlier one for Undo. */
    fun setPassChoice(choice: Map<String, Int>) = _state.update { it.copy(passChoice = choice.filterValues { q -> q > 0 }) }

    /** Keeps what is chosen in [sessionId]'s sheet (empty: nothing). */
    fun chooseSession(sessionId: String, choice: Map<String, Int>) = _state.update {
        val kept = choice.filterValues { q -> q > 0 }
        it.copy(sessionChoices = if (kept.isEmpty()) it.sessionChoices - sessionId else it.sessionChoices + (sessionId to kept))
    }

    /**
     * The public types [sessionId] sells and their prices for it, from the checkout's catalog on the
     * event's API address (with the test key of Go's test checkout in [ticketsUrl]); null when it
     * could not be read. Their names are the store's `ticket-types`, which the feed plan names while
     * the event sells.
     */
    suspend fun sessionPrices(sessionId: String, ticketsUrl: String?): List<SessionPrice>? {
        val event = eventId() ?: return null
        api ?: return null
        return try {
            val catalog = CheckoutCatalog.decode(api.checkout(event, locale(), TicketRules.testKey(ticketsUrl))) ?: return null
            catalog.sessions[sessionId].orEmpty()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log("tickets: checkout catalog not read (${(e as? DeviceException)?.status ?: e.javaClass.simpleName})")
            null
        }
    }

    suspend fun refreshAvailability() {
        val event = eventId() ?: return
        api ?: return
        val at = now().toEpochMilli()
        if (at - (_state.value.availability?.fetchedAt ?: 0) < AVAILABILITY_TTL_MS) return
        try {
            val json = api.availability(event)
            val read = Availability.decode(json, at) ?: return
            _state.update { it.copy(availability = read) }
            store.run { setSetting(KEY_AVAILABILITY, "$at:$json") }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log("tickets: availability not read (${(e as? DeviceException)?.status ?: e.javaClass.simpleName})")
        }
    }

    /** An answer, and whether the stored tickets are the identity's it came under ([adopt]). */
    private class Owned<T>(val answer: T, val owned: Boolean)

    /**
     * [block] under the install's identity, once the stored tickets are claimed under it ([adopt]);
     * null when there is none to use. `401` registers again once.
     */
    private suspend fun <T> authed(block: suspend (DeviceIdentity) -> T): Owned<T>? {
        var identity = identity() ?: return null
        return try {
            val owned = adopt(identity)
            Owned(block(identity), owned)
        } catch (e: DeviceException) {
            if (!e.unauthorized) throw e
            forget(identity)
            identity = identity() ?: return null
            val owned = adopt(identity)
            Owned(block(identity), owned)
        }
    }

    /**
     * Whether the stored tickets are [identity]'s: none stored, claimed under it, or claimed again
     * under it now with their own links (at least one claim taken). Records it as their owner.
     */
    private suspend fun adopt(identity: DeviceIdentity): Boolean {
        device = identity.id
        // Tickets an address brought do not count: they are not claimed again, and stay ([keep]).
        val (owner, held) = store.run { setting(KEY_OWNER) to tickets().map { it.data }.filter { DeviceTicket.decode(it)?.byEmail != true } }
        if (owner == identity.id) return true
        if (held.isNotEmpty() && reclaim(identity, held) == 0) return false
        store.run { setSetting(KEY_OWNER, identity.id) }
        return true
    }

    /**
     * The links the stored tickets carry (a ticket's own manage link, else its view link), each
     * claimed under [identity]. A booking comes with its pass. How many claims were taken.
     */
    private suspend fun reclaim(identity: DeviceIdentity, held: List<String>): Int {
        val api = api ?: return 0
        var taken = 0
        for (data in held) {
            val token = TicketRules.reclaimToken(data) ?: continue
            try {
                api.claim(identity, ClaimKind.Ticket, token, locale())
                taken++
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log("tickets: a stored ticket not claimed again (${(e as? DeviceException)?.status ?: e.javaClass.simpleName})")
            }
        }
        return taken
    }

    /**
     * An answer of the install's tickets: it replaces the stored ones when they are the identity's,
     * else adds to them. While the address lapsed ([keepEmail]), the stored tickets it brought stay
     * beside the answer.
     */
    private suspend fun keep(owned: Owned<String>, keepEmail: Boolean = true) {
        val link = _state.value.emailLink
        val device = device
        store.run {
            if (owned.owned) {
                val kept = if (keepEmail) TicketRules.lapsedTickets(tickets().map { it.data }, owned.answer, link, device) else emptyList()
                if (kept.isEmpty()) {
                    replaceTickets(owned.answer)
                } else {
                    replaceTickets((TicketRules.ticketObjects(owned.answer) + kept).joinToString(",", "[", "]"))
                }
            } else {
                TicketRules.ticketObjects(owned.answer).forEach { upsertTicket(it) }
            }
        }
    }

    // A verified address.

    /** Mails a 6-digit code to [email] (`POST …/email`). Throws an [EmailException]. */
    suspend fun sendEmailCode(email: String) {
        val address = email.trim()
        emailCall { api, id -> api.sendEmailCode(id, address, locale()) }
        _state.update { it.copy(codeSent = address to now().toEpochMilli(), offline = false) }
    }

    /** Whether a code sent to [email] is still good. */
    fun codeWaiting(email: String): Boolean {
        val (to, at) = _state.value.codeSent ?: return false
        return to.equals(email.trim(), ignoreCase = true) && now().toEpochMilli() - at < CODE_TTL_MS
    }

    /**
     * Links [email] with the [code] it got (`POST …/email/verify`): the tickets it brings are
     * stored, and My tickets says how many. Returns that count. Throws an [EmailException].
     */
    suspend fun verifyEmail(email: String, code: String): Int {
        val address = email.trim()
        val owned = claims.withLock { emailCall { api, id -> api.verifyEmail(id, address, code, locale()) } }
        device?.let { saveEmail(EmailLink(address.lowercase(), _state.value.emailLink?.name, it)) }
        keep(owned, keepEmail = false)
        store.run { setSetting(KEY_CLAIMED, "1") }
        reload()
        val found = TicketRules.ticketObjects(owned.answer).mapNotNull { DeviceTicket.decode(it) }.count { it.byEmail && it.bookedWith == null }
        _state.update { it.copy(codeSent = null, claim = ClaimStatus.EmailFound(found), offline = false) }
        // The buyer's name of the address's latest order, for the checkout.
        api?.let { api -> runCatching { authed { id -> api.email(id) }?.let { applyEmail(it.answer) } } }
        log("tickets: address verified, $found found")
        return found
    }

    /** Removes the address (`DELETE …/email`): the tickets it brought leave this phone, those a link claimed stay. Throws an [EmailException]. */
    suspend fun removeEmail() {
        emailCall { api, id -> api.removeEmail(id) }
        saveEmail(null)
        // What the address found is no longer on this phone.
        _state.update { it.copy(codeSent = null, claim = it.claim.takeUnless { c -> c is ClaimStatus.EmailFound }) }
        refresh(force = true, keepEmail = false)
    }

    /** The person deleted their data: the address and a code waiting are forgotten here too; the tickets it brought stay, waiting for the address to be confirmed again. */
    suspend fun forgetEmail() {
        _state.update { it.copy(codeSent = null) }
        saveEmail(null)
        reload()
    }

    /**
     * Whether to offer finding tickets by email, read once while unknown, when My tickets shows
     * (registering the install when it has no identity yet); the answer is kept, and every refresh
     * reads it again.
     */
    suspend fun readEmailOffer() {
        if (api == null || _state.value.emailAvailable != null) return
        try {
            authed { id -> api.email(id) }?.let { applyEmail(it.answer) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log("tickets: address not read (${(e as? DeviceException)?.status ?: e.javaClass.simpleName})")
        }
    }

    /** What the server says of the install's address (`DeviceEmail`). */
    private suspend fun applyEmail(answer: String) {
        val o = runCatching { OpenodeonJson.parseToJsonElement(answer) as kotlinx.serialization.json.JsonObject }.getOrNull() ?: return
        fun text(key: String) = (o[key] as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content
        val available = (o["available"] as? kotlinx.serialization.json.JsonPrimitive)?.content != "false"
        if (available != _state.value.emailAvailable) {
            store.run { setSetting(KEY_EMAIL_AVAILABLE, if (available) "1" else "0") }
            _state.update { it.copy(emailAvailable = available) }
        }
        val device = device ?: return
        val email = text("email")
        if (email != null) {
            saveEmail(EmailLink(email, text("name"), device))
        } else if (_state.value.emailLink?.device == device) {
            // Gone on the server under this identity (erased): what it brought waits for a new one.
            saveEmail(null)
        }
    }

    private suspend fun saveEmail(link: EmailLink?) {
        store.run { setSetting(KEY_EMAIL, link?.let { OpenodeonJson.encodeToString(serializer<EmailLink>(), it) }) }
        _state.update { it.copy(emailLink = link, emailLapsed = TicketRules.emailLapsed(it.tickets, link, device)) }
    }

    /** A step of the address under the install's identity: an [EmailException] for what went wrong. */
    private suspend fun <T> emailCall(block: suspend (TicketApi, DeviceIdentity) -> T): Owned<T> {
        val api = api ?: throw EmailException(EmailFailure.Offline)
        return try {
            authed { id -> block(api, id) } ?: throw EmailException(if (paused()) EmailFailure.Paused else EmailFailure.Offline)
        } catch (e: CancellationException) {
            throw e
        } catch (e: EmailException) {
            throw e
        } catch (e: DeviceException) {
            throw EmailException(
                when {
                    e.status == 429 -> EmailFailure.RateLimited(e.retryAfterSeconds ?: 60)
                    e.status == 400 -> EmailFailure.InvalidAddress
                    e.status == 409 && e.code == "mail_not_configured" -> {
                        store.run { setSetting(KEY_EMAIL_AVAILABLE, "0") }
                        _state.update { it.copy(emailAvailable = false) }
                        EmailFailure.Unavailable
                    }
                    e.status == 422 -> EmailFailure.CodeInvalid
                    e.status == 502 -> EmailFailure.MailFailed
                    else -> EmailFailure.Offline
                },
                e,
            )
        } catch (e: IOException) {
            _state.update { it.copy(offline = true) }
            throw EmailException(EmailFailure.Offline, e)
        }
    }

    /** A call that needs an answer now: a [TicketCallException] with the server's code, or offline. */
    private suspend fun <T> call(block: suspend (TicketApi, DeviceIdentity) -> T): Owned<T> {
        val api = api ?: throw TicketCallException(null, offline = true)
        return try {
            authed { id -> block(api, id) } ?: throw TicketCallException(if (paused()) "paused" else null, offline = !paused())
        } catch (e: CancellationException) {
            throw e
        } catch (e: TicketCallException) {
            throw e
        } catch (e: DeviceException) {
            throw TicketCallException(e.code, offline = e.status >= 500 && e.code != "organization_suspended", e)
        } catch (e: IOException) {
            throw TicketCallException(null, offline = true, e)
        }
    }

    companion object {
        /** A claim was made once: refreshes ask the server even with nothing held. */
        const val KEY_CLAIMED = "tickets.claimed"

        /** The device id the stored tickets were claimed under. */
        const val KEY_OWNER = "tickets.owner"

        /** The verified address ([EmailLink] as JSON), and whether the install sends mail (`0` when not). */
        const val KEY_EMAIL = "tickets.email"
        const val KEY_EMAIL_AVAILABLE = "tickets.email.available"

        /** How long a code is good for (`DEVICE_EMAIL_CODE_TTL_MS`). */
        const val CODE_TTL_MS = 10 * 60 * 1000L

        /** The last availability read: `<epoch ms>:<json>`. */
        const val KEY_AVAILABILITY = "tickets.availability"
        const val AVAILABILITY_TTL_MS = 20_000L
    }
}
