package com.openodeon.app

import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.device.DeviceException
import com.openodeon.app.device.DeviceIdentity
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.ClaimKind
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.tickets.Availability
import com.openodeon.app.tickets.ClaimStatus
import com.openodeon.app.tickets.MemoryPendingClaims
import com.openodeon.app.tickets.MyTickets
import com.openodeon.app.tickets.PendingClaim
import com.openodeon.app.tickets.QrCode
import com.openodeon.app.tickets.SaleOption
import com.openodeon.app.tickets.TicketApi
import com.openodeon.app.tickets.TicketRules
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.SessionUpsert
import com.openodeon.generated.TicketTypeItem
import com.openodeon.generated.TicketsBlockItem
import java.io.IOException
import java.time.Instant
import java.util.UUID

/**
 * My tickets: the buyer's links in both forms and what they refuse (the grammar of
 * `packages/schema/src/app-link.ts`, the install referrer), claims through the real store and a
 * server faked in memory (a claim, a link kept while offline and claimed later, refusals, `401`
 * and registering again, revoked links, a store rebuilt and restored), the groups of My tickets,
 * what a session's button and the `sale` style offer, and the QR code read back.
 */
class TicketsTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = scope.cancel()

    // ------------------------------------------------------------------ links

    private val order = "0b7e0a6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b"
    private val mac = "AbCdEfGhIjKlMnOpQrSt_-"
    private val orderToken = "$order.$mac"
    private val viewToken = "1a7e0a6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.v.$mac"
    private val manageToken = "1a7e0a6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.m.$mac"
    private val config = LinkConfig(scheme = "chanclachella", hosts = listOf("fest.example"), path = "/app")

    @Test
    fun aBadTokenSaysSoAndNeverOpensTheHome() {
        val bad = listOf(
            "order/${order.uppercase()}.$mac", // the uuid in upper case
            "order/$viewToken", // a ticket's token on an order
            "ticket/$orderToken", // an order's token on a ticket
            "ticket/1a7e0a6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.x.$mac", // another kind
            "order/$order.${mac.drop(1)}", // a MAC of 21
            "order/$order.${mac}A", // and of 23
            "order/$order.AbCdEfGhIjKlMnOpQrSt+/", // not base64url
            "order",
            "order/$orderToken/more",
            "order/%ZZ",
        )
        for (t in bad) {
            val link = AppLinks.fromTarget(t)
            assertTrue("$t: $link", link is AppLink.BadClaim)
            assertTrue(t, AppLinks.fromWebTarget(t) is AppLink.BadClaim)
            assertFalse(t, AppLinks.isHome("https://fest.example/app/$t", config))
            assertTrue(t, AppLinks.fromAddress("chanclachella://$t", config) is AppLink.BadClaim)
        }
        assertEquals(AppLink.BadClaim(ClaimKind.Ticket), AppLinks.fromTarget("TICKET/nope"))
    }

    @Test
    fun aTokenIsNeverInALinksText() {
        val claim = AppLinks.fromTarget("order/$orderToken")!!
        assertFalse(claim.toString().contains(mac))
        assertFalse(PendingClaim(ClaimKind.Ticket, viewToken).toString().contains(mac))
        // A push names no buyer's link.
        assertNull(AppLinks.fromPush(Fixtures.obj("kind" to "order", "token" to orderToken)))
    }

    // ------------------------------------------------------------------ claims

    /** The device calls of My tickets, in memory: links, claims per install, revocation. */
    class FakeServer : TicketApi {
        /** What each link opens: an order's token its tickets, a ticket's token that ticket. */
        val links = mutableMapOf<String, List<JsonObject>>()
        val claims = mutableMapOf<String, MutableSet<String>>()
        val revoked = mutableSetOf<String>()
        val bodies = mutableListOf<String>()
        val secrets = mutableMapOf<String, String>()

        @Volatile var offline = false

        @Volatile var refuse: DeviceException? = null

        private fun auth(identity: DeviceIdentity) {
            if (offline) throw IOException("offline")
            refuse?.let { throw it }
            if (secrets[identity.id] != identity.secret) throw DeviceException(401, "device_unauthorized")
        }

        private fun held(device: String): List<JsonObject> =
            claims[device].orEmpty().filter { it !in revoked }.flatMap { links[it].orEmpty() }.distinctBy { it["id"] }

        private fun answer(device: String, claimed: List<JsonObject>? = null): String = JsonObject(
            buildMap {
                put("tickets", JsonArray((held(device) + byEmail(device)).distinctBy { it["id"] }))
                claimed?.let { c -> put("claimed", JsonArray(c.map { it["id"]!! })) }
            },
        ).toString()

        override suspend fun claim(identity: DeviceIdentity, kind: ClaimKind, token: String, locale: String): String {
            auth(identity)
            bodies += token
            val opened = links[token]?.takeIf { token !in revoked } ?: throw DeviceException(404, "order_not_found")
            claims.getOrPut(identity.id) { mutableSetOf() } += token
            return answer(identity.id, opened)
        }

        override suspend fun tickets(identity: DeviceIdentity, locale: String): String {
            auth(identity)
            return answer(identity.id)
        }

        /** What each claim code stands for: `waiting`, `ended`, or the token of its paid order. */
        val checkouts = mutableMapOf<String, String>()

        /** The codes asked about, in order. */
        val asked = mutableListOf<String>()

        /** The install that took each code: another is answered `ended`. */
        private val takenBy = mutableMapOf<String, String>()

        override suspend fun claimCode(identity: DeviceIdentity, code: String, locale: String): String {
            auth(identity)
            asked += code
            val state = checkouts[code] ?: "waiting"
            if (state == "waiting" || state == "ended") return """{"state":"$state"}"""
            if (takenBy.getOrPut(code) { identity.id } != identity.id) return """{"state":"ended"}"""
            claims.getOrPut(identity.id) { mutableSetOf() } += state
            val opened = links[state].orEmpty()
            return JsonObject(
                mapOf(
                    "state" to JsonPrimitive("claimed"),
                    "tickets" to JsonArray(held(identity.id)),
                    "claimed" to JsonArray(opened.map { it["id"]!! }),
                ),
            ).toString()
        }

        override suspend fun remove(identity: DeviceIdentity, ticketId: String) {
            auth(identity)
            claims[identity.id]?.removeAll { t -> links[t].orEmpty().any { it["id"]!!.jsonPrimitive.content == ticketId } }
        }

        override suspend fun passSessions(identity: DeviceIdentity, passId: String, locale: String) = error("not used")

        override suspend fun book(identity: DeviceIdentity, passId: String, sessionId: String, locale: String) = error("not used")

        override suspend fun cancelBooking(identity: DeviceIdentity, passId: String, bookingId: String, locale: String) = error("not used")

        override suspend fun availability(eventId: String) = """{"eventId":"$eventId","editionId":null,"open":true,"sessions":{},"ticketTypes":{"t1":"fewLeft"}}"""

        /** The checkout catalogs asked for: event, locale and test key. */
        val catalogs = mutableListOf<Triple<String, String, String?>>()

        override suspend fun checkout(eventId: String, locale: String, testKey: String?): String {
            if (offline) throw IOException("offline")
            catalogs += Triple(eventId, locale, testKey)
            return """{"eventId":"$eventId","editionId":"ed1","open":true,"locale":"$locale","currency":"EUR","questions":[],"sessions":{"s1":[{"ticketTypeId":"a","price":1200},{"ticketTypeId":"r","price":800}]}}"""
        }

        // A verified address: an order made on the web with [webEmail] brings [webTickets].

        val webEmail = "ana+fest@example.org"
        val emailCode = "123456"
        var webTickets: List<JsonObject> = emptyList()

        @Volatile var mailAvailable = true
        val verified = mutableMapOf<String, String>()
        private val codeFor = mutableMapOf<String, String>()

        /** The address's tickets each device shows, `byEmail`. */
        private fun byEmail(device: String): List<JsonObject> =
            if (verified[device] == webEmail) webTickets.map { JsonObject(it + ("byEmail" to JsonPrimitive(true))) } else emptyList()

        override suspend fun email(identity: DeviceIdentity): String {
            auth(identity)
            val email = verified[identity.id]
            return JsonObject(
                mapOf(
                    "available" to JsonPrimitive(mailAvailable),
                    "email" to JsonPrimitive(email),
                    "name" to JsonPrimitive(if (email == webEmail) "Ana María" else null),
                ),
            ).toString()
        }

        override suspend fun sendEmailCode(identity: DeviceIdentity, email: String, locale: String) {
            auth(identity)
            if (!mailAvailable) throw DeviceException(409, "mail_not_configured")
            if ('@' !in email) throw DeviceException(400, "invalid_body")
            codeFor[identity.id] = email.lowercase()
        }

        override suspend fun verifyEmail(identity: DeviceIdentity, email: String, code: String, locale: String): String {
            auth(identity)
            if (codeFor[identity.id] != email.lowercase() || code != emailCode) throw DeviceException(422, "code_invalid")
            verified[identity.id] = email.lowercase()
            codeFor.remove(identity.id)
            return answer(identity.id)
        }

        override suspend fun removeEmail(identity: DeviceIdentity) {
            auth(identity)
            verified.remove(identity.id)
        }
    }

    /** An install's identity as DeviceSync gives it: registered on first use, forgotten on `401`. */
    private class Identities(val server: FakeServer) {
        var current: DeviceIdentity? = null
        var registrations = 0

        suspend fun identity(): DeviceIdentity = current ?: DeviceIdentity(UUID.randomUUID().toString(), UUID.randomUUID().toString()).also {
            registrations++
            server.secrets[it.id] = it.secret
            current = it
        }

        fun forget(identity: DeviceIdentity) {
            if (current == identity) current = null
        }
    }

    private fun ticket(id: String, session: String? = null, state: String = "valid", startsAt: String? = null) = Fixtures.obj(
        "id" to id,
        "ticketTypeId" to "t1",
        "sessionId" to session,
        "name" to "Day ticket",
        "state" to state,
        "test" to false,
        "price" to 1200,
        "secret" to if (state == "valid") "SECRET$id" else null,
        "orderCode" to "AB12CD",
        "capability" to "manage",
        "personalized" to false,
        "session" to session?.let { mapOf("id" to it, "title" to "Show $it", "startsAt" to startsAt, "cancelled" to false) },
    )

    private fun tickets(server: FakeServer, ids: Identities, store: com.openodeon.app.sync.OfflineStore = Fixtures.store(), pending: MemoryPendingClaims = MemoryPendingClaims()) = MyTickets(
        identityId = { ids.current?.id },
        api = server,
        store = store,
        pending = pending,
        identity = { ids.identity() },
        forget = { ids.forget(it) },
        locale = { "en" },
        eventId = { "e1" },
        scope = scope,
    )

    @Test
    fun aClaimStoresTheOrdersTicketsUnderTheInstallsIdentity() = runBlocking {
        val server = FakeServer().apply { links[orderToken] = listOf(ticket("a"), ticket("b")) }
        val ids = Identities(server)
        val pending = MemoryPendingClaims()
        val my = tickets(server, ids, pending = pending)
        // No identity yet: the claim registers the install first.
        my.claim(ClaimKind.Order, orderToken)
        assertEquals(1, ids.registrations)
        assertEquals(ClaimStatus.Done(listOf("a", "b")), my.state.value.claim)
        assertEquals(listOf("a", "b"), my.state.value.tickets.map { it.id })
        assertEquals("SECRETa", my.state.value.tickets.first().secret)
        assertTrue(pending.load().isEmpty())
        assertEquals(listOf(orderToken), server.bodies)
    }

    @Test
    fun aLinkClaimedOfflineIsKeptAndClaimedOnceOnline() = runBlocking {
        val server = FakeServer().apply {
            links[viewToken] = listOf(ticket("v"))
            offline = true
        }
        val ids = Identities(server).apply { identity() }
        val pending = MemoryPendingClaims()
        val my = tickets(server, ids, pending = pending)
        my.claim(ClaimKind.Ticket, viewToken)
        assertEquals(ClaimStatus.Waiting(offline = true), my.state.value.claim)
        assertEquals(listOf(PendingClaim(ClaimKind.Ticket, viewToken)), pending.load())
        assertEquals(1, my.state.value.pending)
        assertTrue(my.state.value.tickets.isEmpty())
        server.offline = false
        my.retryPending()
        assertEquals(ClaimStatus.Done(listOf("v")), my.state.value.claim)
        assertTrue(pending.load().isEmpty())
        assertEquals(listOf("v"), my.state.value.tickets.map { it.id })
    }

    @Test
    fun revokedLinksTakeTheirTicketsOffThePhoneOnRefresh() = runBlocking {
        val other = "2b7e0a6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.$mac"
        val server = FakeServer().apply {
            links[orderToken] = listOf(ticket("a"))
            links[other] = listOf(ticket("b"))
        }
        val ids = Identities(server)
        val my = tickets(server, ids)
        my.claim(ClaimKind.Order, orderToken)
        my.claim(ClaimKind.Order, other)
        assertEquals(setOf("a", "b"), my.state.value.tickets.map { it.id }.toSet())
        server.revoked += orderToken
        assertTrue(my.refresh())
        assertEquals(listOf("b"), my.state.value.tickets.map { it.id })
        // Removed from this phone on the server: gone here too.
        my.remove("b")
        assertTrue(my.state.value.tickets.isEmpty())
        // Offline, what the phone holds stays and the state says so.
        server.links[orderToken] = listOf(ticket("a"))
        server.revoked.clear()
        my.claim(ClaimKind.Order, orderToken)
        server.offline = true
        assertFalse(my.refresh())
        assertTrue(my.state.value.offline)
        assertEquals(listOf("a"), my.state.value.tickets.map { it.id })
    }

    /** A ticket that carries its own manage link, as the server serves a claimed one. */
    private fun withLink(id: String, token: String) = JsonObject(ticket(id) + ("manageToken" to JsonPrimitive(token)))

    @Test
    fun anIdentityThatKnowsNoneOfTheTicketsNeverWipesThem() = runBlocking {
        val manage = "3c8f1b7f-2d3e-4f60-9bac-1d2e3f4a5b6c.$mac"
        val server = FakeServer().apply { links[orderToken] = listOf(withLink("a", manage)) }
        val ids = Identities(server)
        val my = tickets(server, ids)
        my.claim(ClaimKind.Order, orderToken)
        // Another server with the same event: the install registers there, which knows no link.
        ids.current = null
        assertTrue(my.refresh())
        assertEquals(listOf("a"), my.state.value.tickets.map { it.id })
        assertTrue(my.refresh())
        assertEquals("kept, and claimed again at each call", listOf("a"), my.state.value.tickets.map { it.id })
        // Once a stored link is taken under the new identity, its answers replace the tickets.
        server.links[manage] = listOf(withLink("a", manage))
        assertTrue(my.refresh())
        assertEquals(listOf("a"), my.state.value.tickets.map { it.id })
        server.revoked += manage
        assertTrue(my.refresh())
        assertTrue(my.state.value.tickets.isEmpty())
    }

    // ------------------------------------------------------------------ a verified address

    // ------------------------------------------------------------------ what shows

    private fun session(vararg pairs: Pair<String, Any?>): SessionUpsert = OpenodeonJson.decodeFromString(
        SessionUpsert.serializer(),
        Fixtures.obj("id" to "s1", "title" to "Show", "schemaVersion" to 1, "position" to 0, "status" to "published", "updatedAt" to "2027-07-01T00:00:00Z", *pairs).toString(),
    )

    /** A state this build does not know is never sold: no card link, no session button, no choice. */
    @Test
    fun anUnknownAvailabilityIsNeverSold() {
        fun item(json: String) = OpenodeonJson.decodeFromString(TicketsBlockItem.serializer(), json)
        val paused = item("""{"id":"a","name":"Pass","availability":"paused","link":{"kind":"url","url":"https://fest.example/buy"}}""")
        assertEquals(TicketRules.CardOffer.Nothing, TicketRules.cardOffer(paused.availability))
        assertEquals(TicketRules.CardOffer.Buy, TicketRules.cardOffer(item("""{"id":"a","name":"Pass","availability":"onSale"}""").availability))
        assertEquals(TicketRules.CardOffer.Buy, TicketRules.cardOffer(item("""{"id":"a","name":"Pass"}""").availability))
        assertEquals(TicketRules.CardOffer.SoldOut, TicketRules.cardOffer(item("""{"id":"a","name":"Pass","availability":"soldOut"}""").availability))
        assertEquals(TicketRules.CardOffer.ComingSoon, TicketRules.cardOffer(item("""{"id":"a","name":"Pass","availability":"comingSoon"}""").availability))

        val now = Instant.parse("2027-07-10T12:00:00Z")
        val url = "https://fest.example/tickets"
        val native = arrayOf<Pair<String, Any?>>("sellsNatively" to true, "saleUntil" to "2027-07-10T20:00:00Z")
        assertEquals(TicketRules.SessionSale.None, TicketRules.sessionSale(session(*native, "availability" to "paused"), url, null, now))
        val live = Availability(open = true, sessions = mapOf("s1" to Availability.SessionState("paused")))
        assertEquals(TicketRules.SessionSale.None, TicketRules.sessionSale(session(*native, "availability" to "onSale"), url, live, now))
        assertEquals(TicketRules.SessionSale.None, TicketRules.sessionSale(session("availability" to "paused"), url, null, now))

        val type = OpenodeonJson.decodeFromString(TicketTypeItem.serializer(), """{"id":"t","name":"Pass","kind":"admission","scope":"edition","price":1000,"position":0,"status":"published","schemaVersion":1}""")
        val option = TicketRules.option(type, 1000, "paused", now)
        assertEquals(SaleOption.Closed.Unavailable, option.closed)
        assertTrue(TicketRules.lines(mapOf("t" to 1), listOf(option)).isEmpty())
        assertNull(TicketRules.option(type, 1000, "onSale", now).closed)
    }

    /** A step from 0 goes to the fewest per order, a step down from it to 0, never above the most; the total counts what can be chosen. */
    @Test
    fun theStepsAndTheTotal() {
        assertEquals(1, TicketRules.step(0, 1, 1, 10))
        assertEquals(4, TicketRules.step(0, 1, 4, 10))
        assertEquals(0, TicketRules.step(4, -1, 4, 10))
        assertEquals(4, TicketRules.step(5, -1, 4, 10))
        assertEquals(10, TicketRules.step(10, 1, 1, 10))
        assertEquals(0, TicketRules.step(0, -1, 1, 10))
        assertEquals(4, TicketRules.step(0, 1, 6, 4))
        val options = listOf(
            SaleOption("pass", "Pass", price = 12_000, max = 4),
            SaleOption("day", "Friday", price = 4_550, fewLeft = true),
            SaleOption("gone", "Saturday", price = 4_550, closed = SaleOption.Closed.SoldOut),
        )
        assertEquals(3 to 28_550L, TicketRules.total(mapOf("pass" to 2, "day" to 1, "gone" to 3, "other" to 1), options))
        assertEquals(listOf(4), TicketRules.lines(mapOf("pass" to 9), options).map { it.second })
    }

    @Test
    fun theQrCodeReadsBackAsTheSecretWithItsQuietZone() {
        // Base45 text as the server signs it, about the length of a real secret.
        val alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"
        val random = java.util.Random(7)
        val secret = (1..120).map { alphabet[random.nextInt(alphabet.length)] }.joinToString("")
        val code = QrCode.of(secret)!!
        // Version 5 (37 modules) at level L in alphanumeric mode, and 4 light modules on each side.
        assertEquals(37 + 2 * QrCode.QUIET, code.size)
        for (i in 0 until code.size) {
            for (q in 0 until QrCode.QUIET) {
                assertFalse(code.isDark(i, q))
                assertFalse(code.isDark(q, i))
                assertFalse(code.isDark(i, code.size - 1 - q))
                assertFalse(code.isDark(code.size - 1 - q, i))
            }
        }
        val scale = 6
        val side = code.size * scale
        val source = RGBLuminanceSource(side, side, code.pixels(scale))
        val read = QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source)), mapOf(DecodeHintType.PURE_BARCODE to true))
        assertEquals(secret, read.text)
        assertNull(QrCode.of(""))
    }
}
