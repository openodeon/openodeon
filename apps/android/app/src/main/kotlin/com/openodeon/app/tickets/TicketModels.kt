package com.openodeon.app.tickets

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.SessionAvailability
import com.openodeon.generated.SessionUpsert
import com.openodeon.generated.TicketAvailability
import com.openodeon.generated.TicketScope
import com.openodeon.generated.TicketTypeItem
import kotlinx.serialization.serializer
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.time.Instant

/** A pass's uses: its bookings that stand, and how many it books at once (`PassUses`). */
@Serializable
data class PassUses(val uses: Int = 0, val maxUses: Int? = null, val usesLeft: Int? = null)

/** The session a ticket is for, as the server names it in the order's locale (`OrderSession`). */
@Serializable
data class TicketSession(
    val id: String? = null,
    val label: String? = null,
    val title: String? = null,
    val startsAt: String? = null,
    val endsAt: String? = null,
    val placeId: String? = null,
    val placeName: String? = null,
    val cancelled: Boolean = false,
)

/**
 * A ticket this install claimed, as `GET /v1/devices/{id}/tickets` serves it (`DeviceTicket`) and
 * the store keeps it. Read leniently: a field this build does not know is ignored, one it needs
 * and lacks has its default.
 */
@Serializable
data class DeviceTicket(
    val id: String,
    val ticketTypeId: String? = null,
    val sessionId: String? = null,
    /** The type's name in the locale. */
    val name: String = "",
    val holderName: String? = null,
    /** `valid`, `cancelled` or `blocked`. */
    val state: String = VALID,
    val test: Boolean = false,
    val price: Long = 0,
    /** The QR code's text, while the ticket is valid and its order paid. */
    val secret: String? = null,
    /** A pass that books sessions: its uses. */
    val pass: PassUses? = null,
    /** A booking: the pass that booked it. */
    val bookedWith: String? = null,
    val orderCode: String? = null,
    /** `manage` or `view`: a pass claimed with `manage` books from the app. */
    val capability: String = "view",
    val personalized: Boolean = false,
    val session: TicketSession? = null,
    /** The ticket's page on the website, for Share. */
    val shareUrl: String? = null,
    /**
     * Brought by the install's verified address, not by a link: it leaves with the address, and is
     * not removed alone (`409 order_from_email`).
     */
    val byEmail: Boolean = false,
) {
    val sessionKey: String? get() = sessionId ?: session?.id
    val valid: Boolean get() = state == VALID
    val manages: Boolean get() = capability == MANAGE

    companion object {
        const val VALID = "valid"
        const val CANCELLED = "cancelled"
        const val BLOCKED = "blocked"
        const val MANAGE = "manage"

        fun decode(json: String): DeviceTicket? = runCatching { OpenodeonJson.decodeFromString(serializer<DeviceTicket>(), json) }.getOrNull()
    }
}

/** A booking a new one would overlap (`BookingConflict`). */
@Serializable
data class BookingConflict(val bookingId: String? = null, val sessionId: String? = null, val title: String? = null, val startsAt: String? = null, val endsAt: String? = null)

/** Whether a pass books one session now (`PassSession`). */
@Serializable
data class PassSession(
    val session: TicketSession,
    /** `bookable`, `booked`, `cancelled`, `closed`, `notOpen`, `noUsesLeft`, `overlaps` or `soldOut`. */
    val state: String,
    val ticketTypeId: String? = null,
    val bookingId: String? = null,
    val conflict: BookingConflict? = null,
    val opensAt: String? = null,
    val closesAt: String? = null,
)

/** `GET /v1/devices/{id}/tickets/{ticketId}/sessions` (`PassSessions`). */
@Serializable
data class PassSessions(val ticketId: String, val uses: PassUses = PassUses(), val sessions: List<PassSession> = emptyList())

/**
 * `GET /v1/events/{id}/availability`: the state of the moment of each native session and each pass
 * or day ticket type, never a count. [fetchedAt] is when the app read it (epoch ms); a state read
 * earlier stays shown offline, without a claim of being current.
 */
@Serializable
data class Availability(
    val open: Boolean = false,
    val sessions: Map<String, SessionState> = emptyMap(),
    val ticketTypes: Map<String, String> = emptyMap(),
    val fetchedAt: Long = 0,
) {
    @Serializable
    data class SessionState(val availability: String? = null, val types: Map<String, String> = emptyMap())

    companion object {
        fun decode(json: String, at: Long): Availability? =
            runCatching { OpenodeonJson.decodeFromString(serializer<Availability>(), json).copy(fetchedAt = at) }.getOrNull()
    }
}

/** A price of a type for a session, as the checkout's catalog gives it (minor units). */
@Serializable
data class SessionPrice(val ticketTypeId: String, val price: Long)

/** What the app reads of the checkout's catalog (`GET /v1/events/{id}/checkout`): the sessions' prices. */
@Serializable
data class CheckoutCatalog(val open: Boolean = false, val sessions: Map<String, List<SessionPrice>> = emptyMap()) {
    companion object {
        fun decode(json: String): CheckoutCatalog? = runCatching { OpenodeonJson.decodeFromString(serializer<CheckoutCatalog>(), json) }.getOrNull()
    }
}

/**
 * A type the person can choose in the app (the `sale` block, a session's sheet): its price in
 * minor units of `ticketsCurrency`, the fewest and most per order, and what keeps it from being
 * chosen now ([closed]).
 */
data class SaleOption(
    val id: String,
    val name: String,
    val description: String? = null,
    /** The days a day ticket is valid on (`yyyy-mm-dd`). */
    val days: List<String> = emptyList(),
    val price: Long,
    val min: Int = 1,
    val max: Int = TicketRules.DEFAULT_MAX,
    val fewLeft: Boolean = false,
    val closed: Closed? = null,
) {
    sealed interface Closed {
        data object SoldOut : Closed
        data object InCheckout : Closed
        data object Ended : Closed

        /** Not on sale yet: from [at], when known. */
        data class Opens(val at: Instant?) : Closed

        /** A state this build does not know: never chosen, and nothing said about it. */
        data object Unavailable : Closed
    }
}

/** The groups of My tickets, each in its order. */
data class TicketGroups(
    /** Tickets for sessions to come, by the session's start. */
    val upcoming: List<DeviceTicket>,
    /** Passes and day tickets: no session of their own. */
    val passes: List<DeviceTicket>,
    /** Over, cancelled or blocked: shown dimmed, their state said in words. */
    val past: List<DeviceTicket>,
) {
    val isEmpty: Boolean get() = upcoming.isEmpty() && passes.isEmpty() && past.isEmpty()
}

object TicketRules {
    /** The ids of the tickets in a server answer (`DeviceTickets` or `DeviceClaimResult`); `claimed` of a claim. */
    fun claimedIds(answer: String): List<String> = runCatching {
        val o = OpenodeonJson.parseToJsonElement(answer) as JsonObject
        (o["claimed"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
    }.getOrDefault(emptyList())

    /** The tickets of an answer (an object holding them as `tickets` or `items`, or an array), each as JSON text. */
    fun ticketObjects(answer: String): List<String> = runCatching {
        val root = OpenodeonJson.parseToJsonElement(answer)
        val list = root as? JsonArray ?: (root as? JsonObject)?.let { (it["tickets"] ?: it["items"]) as? JsonArray }
        list.orEmpty().filterIsInstance<JsonObject>().map { it.toString() }
    }.getOrDefault(emptyList())

    /**
     * The link a stored ticket is claimed again with: its own manage link, else its view link; none
     * for a booking, which comes with its pass, nor for a ticket an address brought, which stays the
     * address's.
     */
    fun reclaimToken(ticket: String): String? = runCatching {
        val o = OpenodeonJson.parseToJsonElement(ticket) as JsonObject
        if (o["bookedWith"] != null && o["bookedWith"] !is JsonNull) return@runCatching null
        if ((o["byEmail"] as? JsonPrimitive)?.contentOrNull == "true") return@runCatching null
        listOf("manageToken", "viewToken").firstNotNullOfOrNull { (o[it] as? JsonPrimitive)?.contentOrNull }
    }.getOrNull()

    /** When a ticket's session is over: its end, else its start; null without either. */
    private fun over(t: DeviceTicket): Instant? = (t.session?.endsAt ?: t.session?.startsAt)?.let { runCatching { Instant.parse(it) }.getOrNull() }

    /** Whether a ticket is shown dimmed under "past and cancelled". */
    fun isPast(t: DeviceTicket, now: Instant): Boolean =
        !t.valid || t.session?.cancelled == true || over(t)?.let { !it.isAfter(now) } == true

    /** How many of [tickets] are still to use at [now]: coming, and the passes (not past, cancelled or blocked). */
    fun current(tickets: List<DeviceTicket>, now: Instant): Int = tickets.count { !isPast(it, now) }

    /**
     * My tickets in three groups: tickets for sessions to come by start (a pass's bookings among
     * them), passes and day tickets in the server's order, then what is over, cancelled or blocked,
     * the latest first.
     */
    fun group(tickets: List<DeviceTicket>, now: Instant): TicketGroups {
        val (past, live) = tickets.partition { isPast(it, now) }
        val (sessions, passes) = live.partition { it.sessionKey != null }
        return TicketGroups(
            upcoming = sessions.sortedWith(compareBy(nullsLast()) { it.session?.startsAt?.let { s -> runCatching { Instant.parse(s) }.getOrNull() } }),
            passes = passes,
            past = past.sortedByDescending { over(it) ?: Instant.EPOCH },
        )
    }

    /** Whether [tickets] hold ones an address brought that [link] does not account for under [device], the install's current identity. */
    fun emailLapsed(tickets: List<DeviceTicket>, link: EmailLink?, device: String?): Boolean =
        tickets.any { it.byEmail } && (link == null || link.device != device)

    /**
     * The stored tickets (JSON) an address brought that [answer] leaves out, while the address does
     * not stand under the identity [device] ([emailLapsed]): they are kept, not wiped.
     */
    fun lapsedTickets(held: List<String>, answer: String, link: EmailLink?, device: String?): List<String> {
        if (link != null && link.device == device) return emptyList()
        val answered = ticketObjects(answer).mapNotNull { DeviceTicket.decode(it)?.id }.toSet()
        return held.filter { row -> DeviceTicket.decode(row)?.let { it.byEmail && it.id !in answered } == true }
    }

    /**
     * The install's tickets usable today, which the home's card shows: valid and paid, and a
     * session's ticket (a pass's booking too) whose session starts on today's festival day and has
     * not ended; a `days` ticket that lists today; a pass (`edition` scope) while today is a day of
     * the edition ([startsOn] to [endsOn]). [festivalDay] is the core's rule (`dayStartsAt` in the
     * event's zone). A ticket of a type not among [types] is left out. Sessions first, by start; then
     * day tickets and passes.
     */
    fun today(
        tickets: List<DeviceTicket>,
        types: List<TicketTypeItem>,
        startsOn: String?,
        endsOn: String?,
        now: Instant,
        festivalDay: (Instant) -> String,
    ): List<DeviceTicket> {
        val day = festivalDay(now)
        val byId = types.associateBy { it.id }
        val sessions = mutableListOf<Pair<DeviceTicket, Instant>>()
        val days = mutableListOf<DeviceTicket>()
        for (t in tickets) {
            if (!t.valid || t.secret == null || t.session?.cancelled == true) continue
            if (t.sessionKey != null) {
                val start = t.session?.startsAt?.let(::parse) ?: continue
                if (festivalDay(start) != day) continue
                if (t.session.endsAt?.let(::parse)?.let { !it.isAfter(now) } == true) continue
                sessions += t to start
            } else {
                val type = byId[t.ticketTypeId] ?: continue
                val usable = when (type.scope) {
                    TicketScope.Days -> day in type.days.orEmpty()
                    TicketScope.Edition -> startsOn != null && startsOn <= day && day <= (endsOn ?: startsOn)
                    else -> false
                }
                if (usable) days += t
            }
        }
        return sessions.sortedBy { it.second }.map { it.first } + days
    }

    /** The passes that book sessions from this install: claimed with `manage`, valid. */
    fun bookingPasses(tickets: List<DeviceTicket>): List<DeviceTicket> = tickets.filter { it.pass != null && it.manages && it.valid }

    /** A pass's bookings among the install's tickets. */
    fun bookingsOf(passId: String, tickets: List<DeviceTicket>): List<DeviceTicket> = tickets.filter { it.bookedWith == passId }

    // ------------------------------------------------------------ selling

    /** A price of the `ticket-types` feed (minor units of [currency]) as a decimal amount. */
    fun amount(minor: Long, currency: String?): Double {
        val digits = runCatching { java.util.Currency.getInstance(currency?.uppercase()).defaultFractionDigits }.getOrNull()?.takeIf { it >= 0 } ?: 2
        var d = minor.toDouble()
        repeat(digits) { d /= 10 }
        return d
    }

    /** The most per order of a type that sets none, as the checkout offers. */
    const val DEFAULT_MAX = 10

    /**
     * The choices of the `sale` style: the public `edition` and `days` admissions of the feed (the
     * feed serves no hidden type), not `requiresCode`, whose sale has not ended, in their order,
     * each with what keeps it from being chosen now ([option]). The feed's `saleUntil` is the
     * server's end of the sale, at the latest when a day ticket's last day or the edition ends, so
     * no day rule of the app's is needed, and it holds offline.
     */
    fun saleOptions(types: List<TicketTypeItem>, availability: Availability?, now: Instant): List<SaleOption> =
        types.asSequence()
            .filter { (it.scope == TicketScope.Edition || it.scope == TicketScope.Days) && it.kind.wire == "admission" && it.requiresCode != true }
            .filter { t -> t.saleUntil?.let { parse(it) }?.isAfter(now) ?: true }
            .sortedBy { it.position }
            .map { t -> option(t, t.price.toLong(), availability?.ticketTypes?.get(t.id), now) }
            .filter { it.closed != SaleOption.Closed.Ended }
            .toList()

    /**
     * A session's choices: the types its [prices] name (the checkout's catalog), in the feed's
     * order, each at its price for the session and with its state of the moment for it.
     */
    fun sessionOptions(sessionId: String, prices: List<SessionPrice>, types: List<TicketTypeItem>, availability: Availability?, now: Instant): List<SaleOption> {
        val byId = prices.associate { it.ticketTypeId to it.price }
        return types.filter { it.id in byId }.sortedBy { it.position }
            .map { option(it, byId.getValue(it.id), availability?.sessions?.get(sessionId)?.types?.get(it.id), now) }
    }

    /**
     * [t] at [price], its state of the moment [state] when known: its sale's dates first, then the
     * state. Only `onSale` and `fewLeft`, or no state, leave it free to choose.
     */
    fun option(t: TicketTypeItem, price: Long, state: String?, now: Instant): SaleOption {
        val from = t.saleFrom?.let(::parse)?.takeIf { it.isAfter(now) }
        val until = t.saleUntil?.let(::parse)?.takeIf { !it.isAfter(now) }
        val closed = when {
            from != null -> SaleOption.Closed.Opens(from)
            until != null -> SaleOption.Closed.Ended
            else -> when (state?.let(SessionAvailability::fromWire)) {
                SessionAvailability.OnSale, SessionAvailability.FewLeft, null -> null
                SessionAvailability.SoldOut -> SaleOption.Closed.SoldOut
                SessionAvailability.InCheckout -> SaleOption.Closed.InCheckout
                SessionAvailability.Ended -> SaleOption.Closed.Ended
                SessionAvailability.ComingSoon -> SaleOption.Closed.Opens(null)
                is SessionAvailability.Unknown -> SaleOption.Closed.Unavailable
            }
        }
        return SaleOption(
            id = t.id, name = t.name, description = t.description, days = if (t.scope == TicketScope.Days) t.days.orEmpty() else emptyList(),
            price = price, min = (t.minPerOrder ?: 1).coerceAtLeast(1), max = (t.maxPerOrder ?: DEFAULT_MAX).coerceAtLeast(1),
            fewLeft = state == "fewLeft", closed = closed,
        )
    }

    /**
     * The quantity one step [by] (+1 or −1) leads to from [q]: up from 0 straight to [min], down
     * from [min] straight to 0, never above [max] (the checkout's own rule).
     */
    fun step(q: Int, by: Int, min: Int, max: Int): Int {
        val low = min.coerceAtLeast(1)
        return if (by > 0) (if (q < low) low else q + 1).coerceAtMost(max) else if (q <= low) 0 else q - 1
    }

    /** The lines of a choice that hold: chosen, of a type that can be chosen now, in [options]' order, each within its limits. */
    fun lines(choice: Map<String, Int>, options: List<SaleOption>): List<Pair<SaleOption, Int>> = options.mapNotNull { o ->
        val q = choice[o.id] ?: 0
        if (o.closed != null || q <= 0) null else o to q.coerceIn(o.min, o.max)
    }

    /** How many tickets and what they cost (minor units) at the prices shown. */
    fun total(choice: Map<String, Int>, options: List<SaleOption>): Pair<Int, Long> =
        lines(choice, options).fold(0 to 0L) { (n, sum), (o, q) -> (n + q) to (sum + q * o.price) }

    /** What a session that sells natively offers on its screen. */
    sealed interface SessionSale {
        /** Not native, or no `ticketsUrl`: the session's own `tickets` link, as before. */
        data object External : SessionSale

        /** Cancelled, past its `saleUntil`, `ended`, or a state this build does not know: no button. */
        data object None : SessionSale

        /** The checkout, open now; [state] says what to add (few left, in checkouts, sold out). */
        data class Buy(val url: String, val state: SessionAvailability) : SessionSale

        /** On sale from [at]. */
        data class ComingSoon(val at: Instant?) : SessionSale
    }

    /**
     * A session's ticket button (CONTRACT.md, In the apps): one that `sellsNatively` leads to
     * `{ticketsUrl}?session={id}&source=app` until its `saleUntil`, saying its state of the moment
     * ([availability] when it lists the session, else the feed's); before `onSaleAt` it is coming
     * soon, computed here.
     */
    fun sessionSale(
        session: SessionUpsert,
        ticketsUrl: String?,
        availability: Availability?,
        now: Instant,
        testSessions: Collection<String> = emptyList(),
    ): SessionSale {
        // openodeon Go before sales open: the session sells in the test checkout, and its feed
        // item still shows what it showed before (its own link, its stored state).
        val testOnly = session.sellsNatively != true && session.id in testSessions
        if ((session.sellsNatively != true && !testOnly) || ticketsUrl == null) {
            return when (session.availability) {
                is SessionAvailability.Unknown -> SessionSale.None
                SessionAvailability.OnSale, SessionAvailability.ComingSoon, SessionAvailability.FewLeft,
                SessionAvailability.InCheckout, SessionAvailability.SoldOut, SessionAvailability.Ended, null -> SessionSale.External
            }
        }
        if (session.cancelledAt != null) return SessionSale.None
        if (testOnly) return SessionSale.Buy(checkout(ticketsUrl, session = session.id), SessionAvailability.OnSale)
        if (session.saleUntil?.let(::parse)?.let { !it.isAfter(now) } == true) return SessionSale.None
        val onSaleAt = session.onSaleAt?.let(::parse)
        if (onSaleAt != null && onSaleAt.isAfter(now)) return SessionSale.ComingSoon(onSaleAt)
        val live = availability?.sessions?.get(session.id)?.availability?.let(SessionAvailability::fromWire)
        val state = live ?: session.availability ?: SessionAvailability.OnSale
        return when (state) {
            SessionAvailability.OnSale, SessionAvailability.FewLeft, SessionAvailability.InCheckout, SessionAvailability.SoldOut ->
                SessionSale.Buy(checkout(ticketsUrl, session = session.id), state)
            SessionAvailability.Ended, is SessionAvailability.Unknown -> SessionSale.None
            SessionAvailability.ComingSoon -> SessionSale.ComingSoon(onSaleAt)
        }
    }

    /** What a card of the `tickets` block offers for its availability. */
    enum class CardOffer { Buy, SoldOut, ComingSoon, Nothing }

    /**
     * The buy link only on sale (no availability is on sale); a state this build does not know
     * offers neither a link nor a badge.
     */
    fun cardOffer(availability: TicketAvailability?): CardOffer = when (availability) {
        TicketAvailability.OnSale, null -> CardOffer.Buy
        TicketAvailability.SoldOut -> CardOffer.SoldOut
        TicketAvailability.ComingSoon -> CardOffer.ComingSoon
        is TicketAvailability.Unknown -> CardOffer.Nothing
    }

    /** What the checkout's orders say they came from: openodeon Go's, whose order page opens Go, or the event's app. */
    val SOURCE: String = if (com.openodeon.app.BuildConfig.GO) "go" else "app"

    /**
     * The checkout in the in-app browser: `{ticketsUrl}?source=app` (`source=go` in openodeon Go),
     * keeping the query `ticketsUrl` has (Go's test checkout, `?test={key}`). With what the person
     * chose: `session={id}` for a session's, then `{ticketTypeId}={n}` per line and `hold=1`, so the
     * checkout holds them on arrival.
     */
    fun checkout(ticketsUrl: String, session: String? = null, lines: List<Pair<String, Int>> = emptyList(), source: String = SOURCE): String {
        val sep = if ('?' in ticketsUrl) "&" else "?"
        val enc = { v: String -> java.net.URLEncoder.encode(v, "UTF-8") }
        val chosen = lines.filter { it.second > 0 }
        val params = listOfNotNull(session?.let { "session=" + enc(it) }) +
            chosen.map { (id, q) -> enc(id) + "=" + q } +
            listOfNotNull("hold=1".takeIf { chosen.isNotEmpty() }, "source=$source")
        return ticketsUrl + sep + params.joinToString("&")
    }

    /** The test key of Go's test checkout in [ticketsUrl], if any. */
    fun testKey(ticketsUrl: String?): String? = ticketsUrl?.toHttpUrlOrNull()?.queryParameter("test")

    private fun parse(iso: String): Instant? = runCatching { Instant.parse(iso) }.getOrNull()
}

/**
 * openodeon Go's draft (`ticketsTest`): the sessions that sell in the test checkout whether or not
 * sales are open; empty for any other snapshot.
 */
fun com.openodeon.generated.SnapshotEvent.testSessions(): Set<String> =
    if (ticketsTest == true && !ticketsUrl.isNullOrEmpty()) ticketsTestSessions.orEmpty().toSet() else emptySet()

/** openodeon Go's draft: the checkout is the test checkout, and where it sells says so. */
val com.openodeon.generated.SnapshotEvent.sellsInTestMode: Boolean
    get() = ticketsTest == true && !ticketsUrl.isNullOrEmpty()
