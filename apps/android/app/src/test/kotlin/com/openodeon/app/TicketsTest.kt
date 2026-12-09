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
import com.openodeon.app.sync.Feeds
import com.openodeon.app.tickets.Availability
import com.openodeon.app.tickets.CheckoutClaims
import com.openodeon.app.tickets.ClaimFailure
import com.openodeon.app.tickets.ClaimStatus
import com.openodeon.app.tickets.DeviceTicket
import com.openodeon.app.tickets.EmailException
import com.openodeon.app.tickets.EmailFailure
import com.openodeon.app.tickets.MemoryPendingClaims
import com.openodeon.app.tickets.MyTickets
import com.openodeon.app.tickets.PendingClaim
import com.openodeon.app.tickets.QrCode
import com.openodeon.app.tickets.SaleOption
import com.openodeon.app.tickets.SessionPrice
import com.openodeon.app.tickets.TicketApi
import com.openodeon.app.tickets.TicketCallException
import com.openodeon.app.tickets.TicketRules
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.SessionAvailability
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
    fun buyersLinksInBothForms() {
        assertEquals(AppLink.Claim(ClaimKind.Order, orderToken), AppLinks.fromAddress("chanclachella://order/$orderToken", config))
        assertEquals(AppLink.Claim(ClaimKind.Ticket, viewToken), AppLinks.fromAddress("chanclachella://ticket/$viewToken", config))
        assertEquals(AppLink.Claim(ClaimKind.Ticket, manageToken), AppLinks.fromAddress("https://fest.example/app/ticket/$manageToken", config))
        assertEquals(AppLink.Claim(ClaimKind.Order, orderToken), AppLinks.fromAddress("https://FEST.example/app/order/$orderToken/", config))
        // The kind in any case, a query ignored.
        assertEquals(AppLink.Claim(ClaimKind.Order, orderToken), AppLinks.fromTarget("Order/$orderToken?source=app"))
    }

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
    fun theInstallReferrerNeverCarriesABuyersLink() {
        assertNull(AppLinks.fromReferrer("utm_source=x&odeon_link=order%2F$orderToken"))
        assertNull(AppLinks.fromReferrer("odeon_link=ticket%2F$viewToken"))
        assertNull(AppLinks.fromReferrer("odeon_link=ticket%2Fnope"))
        // Other targets still come through.
        assertTrue(AppLinks.fromReferrer("odeon_link=session%2Fabc") is AppLink.To)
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
        paused = { false },
        locale = { "en" },
        eventId = { "e1" },
        scope = scope,
    )

    /** A session's prices from the catalog (the types' names are the store's); the choice of passes is kept, 0 drops it. */
    @Test
    fun aSessionsCatalogAndThePassChoice() = runBlocking {
        val server = FakeServer()
        val my = tickets(server, Identities(server))
        assertEquals(listOf(SessionPrice("a", 1200), SessionPrice("r", 800)), my.sessionPrices("s1", "https://fest.example/tickets?test=k"))
        assertEquals(Triple("e1", "en", "k"), server.catalogs.single())
        assertEquals(emptyList<SessionPrice>(), my.sessionPrices("s2", null))
        server.offline = true
        assertNull(my.sessionPrices("s1", null))
        my.choosePass("p1", 2)
        my.choosePass("p2", 1)
        my.choosePass("p2", 0)
        assertEquals(mapOf("p1" to 2), my.state.value.passChoice)
    }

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
    fun aBusyServerKeepsTheLinkAndARefusalDropsIt() = runBlocking {
        val server = FakeServer().apply { refuse = DeviceException(503, "unavailable") }
        val ids = Identities(server).apply { identity() }
        val pending = MemoryPendingClaims()
        val my = tickets(server, ids, pending = pending)
        my.claim(ClaimKind.Order, orderToken)
        assertEquals(ClaimStatus.Waiting(offline = false), my.state.value.claim)
        assertEquals(1, pending.load().size)
        server.refuse = null
        my.retryPending()
        // The server knows no such order: said, and the link dropped.
        assertEquals(ClaimStatus.Failed(ClaimFailure.NotFound), my.state.value.claim)
        assertTrue(pending.load().isEmpty())
        server.refuse = DeviceException(409, "order_anonymized")
        my.claim(ClaimKind.Order, orderToken)
        assertEquals(ClaimStatus.Failed(ClaimFailure.Anonymized), my.state.value.claim)
        assertTrue(pending.load().isEmpty())
    }

    @Test
    fun anInstallTheServerForgotRegistersAgainAndClaims() = runBlocking {
        val server = FakeServer().apply { links[orderToken] = listOf(ticket("a")) }
        val ids = Identities(server)
        val old = ids.identity()
        server.secrets.remove(old.id)
        val my = tickets(server, ids)
        my.claim(ClaimKind.Order, orderToken)
        assertEquals(2, ids.registrations)
        assertEquals(ClaimStatus.Done(listOf("a")), my.state.value.claim)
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
    fun aNewIdentityClaimsTheStoredTicketsBeforeItsAnswerReplacesThem() = runBlocking {
        val manage = "3c8f1b7f-2d3e-4f60-9bac-1d2e3f4a5b6c.$mac"
        val server = FakeServer().apply {
            links[orderToken] = listOf(withLink("a", manage))
            links[manage] = listOf(withLink("a", manage))
        }
        val ids = Identities(server)
        val my = tickets(server, ids)
        my.claim(ClaimKind.Order, orderToken)
        // Registered anew elsewhere (another address, a lost Keystore entry): a new device id.
        ids.current = null
        assertTrue(my.refresh())
        assertEquals(2, ids.registrations)
        assertEquals(listOf("a"), my.state.value.tickets.map { it.id })
        assertEquals("claimed again with the ticket's own link", manage, server.bodies.last())
        // From then on the new identity's answers replace the stored tickets.
        server.revoked += manage
        server.revoked += orderToken
        assertTrue(my.refresh())
        assertTrue(my.state.value.tickets.isEmpty())
    }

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

    private fun emailCall(block: suspend () -> Unit): EmailFailure? = runBlocking {
        try {
            block()
            null
        } catch (e: EmailException) {
            e.failure
        }
    }

    @Test
    fun anAddressFoundByEmailBringsItsTickets() = runBlocking {
        val manage = "3c8f1b7f-2d3e-4f60-9bac-1d2e3f4a5b6c.$mac"
        val server = FakeServer().apply {
            links[orderToken] = listOf(withLink("a", manage))
            webTickets = listOf(withLink("w", "4d9f1b7f-2d3e-4f60-9bac-1d2e3f4a5b6c.m.$mac"))
        }
        val ids = Identities(server)
        val my = tickets(server, ids)
        my.claim(ClaimKind.Order, orderToken)
        // Offered once the server said it sends mail (My tickets asks when it shows).
        my.readEmailOffer()
        assertTrue(my.state.value.offersEmail)
        my.sendEmailCode(" Ana+Fest@example.org ")
        assertTrue(my.codeWaiting(server.webEmail))
        assertEquals(EmailFailure.CodeInvalid, emailCall { my.verifyEmail(server.webEmail, "654321") })
        assertEquals(1, my.verifyEmail(server.webEmail, server.emailCode))
        val s = my.state.value
        assertEquals(ClaimStatus.EmailFound(1), s.claim)
        assertEquals(listOf("a", "w"), s.tickets.map { it.id })
        assertTrue(s.tickets.last().byEmail)
        assertEquals(server.webEmail, s.emailLink?.email)
        assertEquals("Ana María", s.emailLink?.name)
        assertFalse(s.emailLapsed)
        assertFalse("the code is spent", my.codeWaiting(server.webEmail))
        // The checkout the app opens is filled with the address and the name, in the fragment.
        val opened = my.openingCheckout("https://fest.example/tickets?source=app", "https://fest.example/tickets")
        assertTrue(opened, opened.endsWith("&email=ana%2Bfest%40example.org&name=Ana%20Mar%C3%ADa"))
    }

    /** The entry shows only once the server said it sends mail, and the answer is kept; the same on iOS. */
    @Test
    fun findingByEmailIsOfferedOnlyOnceTheServerSaidItSendsMail() = runBlocking {
        val server = FakeServer().apply { mailAvailable = false }
        val ids = Identities(server)
        val store = Fixtures.store()
        val my = tickets(server, ids, store)
        my.reload()
        assertFalse("unknown: hidden", my.state.value.offersEmail)
        my.readEmailOffer()
        assertEquals(false, my.state.value.emailAvailable)
        assertFalse(my.state.value.offersEmail)
        server.mailAvailable = true
        val again = tickets(server, ids, store)
        again.reload()
        assertEquals("kept", false, again.state.value.emailAvailable)
        // A refresh reads it again.
        again.refresh(force = true)
        assertTrue(again.state.value.offersEmail)
        val third = tickets(server, ids, store)
        third.reload()
        assertTrue(third.state.value.offersEmail)
    }

    @Test
    fun anAddressWithoutOrdersSaysSoAndAServerWithoutMailHidesTheEntry() = runBlocking {
        val server = FakeServer()
        val my = tickets(server, Identities(server))
        my.sendEmailCode("bea@example.org")
        assertEquals(0, my.verifyEmail("bea@example.org", server.emailCode))
        assertEquals(ClaimStatus.EmailFound(0), my.state.value.claim)
        server.mailAvailable = false
        assertEquals(EmailFailure.Unavailable, emailCall { my.sendEmailCode("bea@example.org") })
        assertFalse(my.state.value.offersEmail)
        server.refuse = DeviceException(429, "rate_limited", retryAfterSeconds = 300)
        assertEquals(EmailFailure.RateLimited(300), emailCall { my.sendEmailCode("bea@example.org") })
    }

    @Test
    fun aNewIdentityKeepsTheTicketsTheAddressBroughtUntilItIsConfirmedAgain() = runBlocking {
        val manage = "3c8f1b7f-2d3e-4f60-9bac-1d2e3f4a5b6c.$mac"
        val webManage = "4d9f1b7f-2d3e-4f60-9bac-1d2e3f4a5b6c.m.$mac"
        val server = FakeServer().apply {
            links[orderToken] = listOf(withLink("a", manage))
            links[manage] = listOf(withLink("a", manage))
            links[webManage] = listOf(withLink("w", webManage))
            webTickets = listOf(withLink("w", webManage))
        }
        val ids = Identities(server)
        val my = tickets(server, ids)
        my.claim(ClaimKind.Order, orderToken)
        my.sendEmailCode(server.webEmail)
        my.verifyEmail(server.webEmail, server.emailCode)
        // Registered anew: the new identity has no address.
        ids.current = null
        assertTrue(my.refresh())
        assertEquals(listOf("a", "w"), my.state.value.tickets.map { it.id }.sorted())
        assertTrue("My tickets asks to confirm the address again", my.state.value.emailLapsed)
        assertFalse("not claimed by its link", webManage in server.bodies)
        assertTrue(my.refresh())
        assertTrue("kept at every answer until then", my.state.value.tickets.any { it.id == "w" })
        // Confirmed again: the server's answers stand from then on.
        my.sendEmailCode(server.webEmail)
        my.verifyEmail(server.webEmail, server.emailCode)
        assertFalse(my.state.value.emailLapsed)
        my.removeEmail()
        assertNull(my.state.value.emailLink)
        assertEquals("the address's ticket left, the link's stayed", listOf("a"), my.state.value.tickets.map { it.id })
    }

    @Test
    fun deletingTheDataForgetsTheAddressAndKeepsWhatItBrought() = runBlocking {
        val server = FakeServer().apply { webTickets = listOf(ticket("w")) }
        val my = tickets(server, Identities(server))
        my.sendEmailCode(server.webEmail)
        my.verifyEmail(server.webEmail, server.emailCode)
        my.sendEmailCode(server.webEmail)
        my.forgetEmail()
        assertNull(my.state.value.emailLink)
        assertNull("no code screen waits", my.state.value.codeSent)
        assertTrue(my.state.value.emailLapsed)
        assertEquals(listOf("w"), my.state.value.tickets.map { it.id })
    }

    @Test
    fun theCheckoutsFragment() {
        val url = "https://fest.example/tickets?session=s1&source=app"
        val code = "A".repeat(43)
        assertEquals("$url#claim=$code", CheckoutClaims.withCode(url, code))
        assertEquals("$url#claim=$code&email=a%2Bb%40x.org&name=Zo%C3%AB%20%26%20Co%20%3D%201", CheckoutClaims.withCode(url, code, "a+b@x.org", "Zoë & Co = 1"))
        assertEquals("$url#claim=$code&email=a%40x.org", CheckoutClaims.withCode(url, code, "a@x.org", null))
    }

    @Test
    fun theTicketsOfToday() {
        val zone = java.time.ZoneId.of("Europe/Paris")
        // The festival day starts at 06:00 in Paris.
        val day = { i: Instant -> i.atZone(zone).minusHours(6).toLocalDate().toString() }
        val now = Instant.parse("2027-07-10T23:30:00Z")
        fun t(id: String, type: String = "s", start: String? = null, end: String? = null, state: String = "valid") = DeviceTicket(
            id = id, ticketTypeId = type, sessionId = start?.let { "s-$id" }, name = id, state = state, secret = "S",
            session = start?.let { com.openodeon.app.tickets.TicketSession(id = "s-$id", startsAt = it, endsAt = end) },
        )
        fun type(id: String, scope: String, days: String? = null) = OpenodeonJson.decodeFromString(
            TicketTypeItem.serializer(),
            """{"id":"$id","name":"$id","kind":"admission","scope":"$scope",${days?.let { "\"days\":[\"$it\"]," } ?: ""}"price":0,"position":0,"status":"published","schemaVersion":1,"updatedAt":"2027-01-01T00:00:00Z"}""",
        )
        val all = listOf(
            t("late", start = "2027-07-11T00:00:00Z"),
            t("ended", start = "2027-07-10T18:00:00Z", end = "2027-07-10T20:00:00Z"),
            t("early", start = "2027-07-10T22:00:00Z"),
            t("tomorrow", start = "2027-07-11T18:00:00Z"),
            t("cancelled", start = "2027-07-10T22:00:00Z", state = "cancelled"),
            t("pass", type = "p"),
            t("day10", type = "d10"),
            t("day11", type = "d11"),
            t("unknown", type = "x"),
        )
        val types = listOf(type("p", "edition"), type("d10", "days", "2027-07-10"), type("d11", "days", "2027-07-11"))
        assertEquals(listOf("early", "late", "pass", "day10"), TicketRules.today(all, types, "2027-07-09", "2027-07-11", now, day).map { it.id })
        assertEquals(emptyList<String>(), TicketRules.today(all, types, "2027-07-09", "2027-07-11", Instant.parse("2027-07-13T12:00:00Z"), day).map { it.id })
    }

    @Test
    fun aRebuiltStoreIsRestoredFromTheServer() = runBlocking {
        val server = FakeServer().apply { links[orderToken] = listOf(ticket("a"), ticket("b")) }
        val ids = Identities(server)
        tickets(server, ids).claim(ClaimKind.Order, orderToken)
        // Another store file: what a store rebuilt after corruption starts with. The identity stayed in the Keystore.
        val fresh = Fixtures.store()
        val my = tickets(server, ids, store = fresh)
        my.reload()
        assertTrue(my.state.value.tickets.isEmpty())
        // Nothing held and no claim known: nothing asked, until the store says it was rebuilt.
        assertTrue(my.refresh())
        assertTrue(my.state.value.tickets.isEmpty())
        my.recovered = true
        assertTrue(my.refresh())
        assertEquals(listOf("a", "b"), my.state.value.tickets.map { it.id })
    }

    @Test
    fun aBookingCallWithoutAConnectionSaysSo() = runBlocking {
        val server = FakeServer().apply { offline = true }
        val my = tickets(server, Identities(server).apply { identity() })
        val e = runCatching { my.remove("a") }.exceptionOrNull()
        assertTrue(e is TicketCallException && e.offline)
    }

    @Test
    fun availabilityIsReadAndKeptForOffline() = runBlocking {
        val server = FakeServer()
        val store = Fixtures.store()
        val my = tickets(server, Identities(server), store = store)
        my.refreshAvailability()
        assertEquals("fewLeft", my.state.value.availability?.ticketTypes?.get("t1"))
        val again = tickets(server, Identities(server).apply { server.offline = true }, store = store)
        again.start()
        assertEquals("fewLeft", again.state.value.availability?.ticketTypes?.get("t1"))
    }

    // ------------------------------------------------------------------ what shows

    private fun decoded(o: JsonObject) = DeviceTicket.decode(o.toString())!!

    @Test
    fun myTicketsInThreeGroups() {
        val now = Instant.parse("2027-07-10T12:00:00Z")
        val list = listOf(
            decoded(ticket("late", "s2", startsAt = "2027-07-11T20:00:00Z")),
            decoded(ticket("pass")),
            decoded(ticket("early", "s1", startsAt = "2027-07-10T20:00:00Z")),
            decoded(ticket("over", "s0", startsAt = "2027-07-09T20:00:00Z")),
            decoded(ticket("gone", "s3", state = "cancelled", startsAt = "2027-07-12T20:00:00Z")),
        )
        val groups = TicketRules.group(list, now)
        assertEquals(listOf("early", "late"), groups.upcoming.map { it.id })
        assertEquals(listOf("pass"), groups.passes.map { it.id })
        assertEquals(listOf("gone", "over"), groups.past.map { it.id })
    }

    private fun session(vararg pairs: Pair<String, Any?>): SessionUpsert = OpenodeonJson.decodeFromString(
        SessionUpsert.serializer(),
        Fixtures.obj("id" to "s1", "title" to "Show", "schemaVersion" to 1, "position" to 0, "status" to "published", "updatedAt" to "2027-07-01T00:00:00Z", *pairs).toString(),
    )

    @Test
    fun aSessionsButton() {
        val now = Instant.parse("2027-07-10T12:00:00Z")
        val url = "https://fest.example/tickets"
        val native = arrayOf<Pair<String, Any?>>("sellsNatively" to true, "saleUntil" to "2027-07-10T20:00:00Z", "availability" to "onSale")
        assertEquals(TicketRules.SessionSale.Buy("$url?session=s1&source=app", SessionAvailability.OnSale), TicketRules.sessionSale(session(*native), url, null, now))
        // Without ticketsUrl, or not native: its own link.
        assertEquals(TicketRules.SessionSale.External, TicketRules.sessionSale(session(*native), null, null, now))
        assertEquals(TicketRules.SessionSale.External, TicketRules.sessionSale(session("sellsNatively" to false), url, null, now))
        // After saleUntil, cancelled: no button.
        assertEquals(TicketRules.SessionSale.None, TicketRules.sessionSale(session(*native), url, null, Instant.parse("2027-07-10T20:00:00Z")))
        assertEquals(TicketRules.SessionSale.None, TicketRules.sessionSale(session(*native, "cancelledAt" to "2027-07-01T00:00:00Z"), url, null, now))
        // Coming soon from onSaleAt, computed here whatever the feed says.
        assertEquals(TicketRules.SessionSale.ComingSoon(Instant.parse("2027-07-10T13:00:00Z")), TicketRules.sessionSale(session(*native, "onSaleAt" to "2027-07-10T13:00:00Z"), url, null, now))
        // The state of the moment over the feed's.
        val live = Availability(open = true, sessions = mapOf("s1" to Availability.SessionState("inCheckout")))
        assertEquals(SessionAvailability.InCheckout, (TicketRules.sessionSale(session(*native), url, live, now) as TicketRules.SessionSale.Buy).state)
        assertEquals("https://x.example/tickets?lang=fr&source=app", TicketRules.checkout("https://x.example/tickets?lang=fr"))
    }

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

    /** openodeon Go's test checkout: its key stays, Go names itself, and its sessions sell before sales open. */
    @Test
    fun goSellsOnTheTestCheckout() {
        val now = Instant.parse("2027-07-10T12:00:00Z")
        val url = "https://fest.example/tickets?test=Abc-_123"
        assertEquals("$url&source=app", TicketRules.checkout(url))
        assertEquals("$url&session=s1&source=go", TicketRules.checkout(url, session = "s1", source = "go"))
        // Not native yet (sales closed), its stored state and link aside: it sells in the test checkout.
        val closed = session("sellsNatively" to false, "availability" to "soldOut", "saleUntil" to "2027-07-01T00:00:00Z")
        assertEquals(TicketRules.SessionSale.Buy("$url&session=s1&source=app", SessionAvailability.OnSale), TicketRules.sessionSale(closed, url, null, now, setOf("s1")))
        assertEquals(TicketRules.SessionSale.External, TicketRules.sessionSale(closed, url, null, now, setOf("s2")))
        assertEquals(TicketRules.SessionSale.None, TicketRules.sessionSale(session("sellsNatively" to false, "cancelledAt" to "2027-07-01T00:00:00Z"), url, null, now, setOf("s1")))
    }

    @Test
    fun theSaleStylesCards() {
        val now = SchemaFixtures.now
        val feed = SchemaFixtures.feeds.getValue(Feeds.TICKET_TYPES).map { OpenodeonJson.decodeFromJsonElement(TicketTypeItem.serializer(), it) }
        val extra = listOf(
            OpenodeonJson.decodeFromString(TicketTypeItem.serializer(), """{"id":"day","name":"Saturday","kind":"admission","scope":"days","days":["2027-07-10"],"price":0,"saleFrom":"2027-07-20T00:00:00Z","position":0,"status":"published","schemaVersion":1}"""),
            OpenodeonJson.decodeFromString(TicketTypeItem.serializer(), """{"id":"code","name":"Crew","kind":"admission","scope":"edition","price":0,"requiresCode":true,"position":3,"status":"published","schemaVersion":1}"""),
            OpenodeonJson.decodeFromString(TicketTypeItem.serializer(), """{"id":"ended","name":"Early bird","kind":"admission","scope":"edition","price":100,"saleUntil":"2027-06-01T00:00:00Z","position":4,"status":"published","schemaVersion":1}"""),
        )
        val cards = TicketRules.saleOptions(feed + extra, Availability(open = true, ticketTypes = mapOf("7c700000-0000-4000-8000-000000000001" to "soldOut")), now)
        // The session-scope type, the one that needs a code and the one whose sale ended are left out.
        assertEquals(listOf("day", "7c700000-0000-4000-8000-000000000001"), cards.map { it.id })
        assertEquals(SaleOption.Closed.Opens(Instant.parse("2027-07-20T00:00:00Z")), cards[0].closed)
        assertEquals(listOf("2027-07-10"), cards[0].days)
        assertEquals(SaleOption.Closed.SoldOut, cards[1].closed)
        // A day ticket is offered until the end of its sale the feed serves (the server's: at the latest when its last day ends).
        val saturday = OpenodeonJson.decodeFromString(TicketTypeItem.serializer(), """{"id":"sat","name":"Saturday","kind":"admission","scope":"days","days":["2027-07-10"],"price":0,"saleUntil":"2027-07-10T22:00:00Z","position":0,"status":"published","schemaVersion":1}""")
        assertEquals(listOf("sat"), TicketRules.saleOptions(listOf(saturday), null, Instant.parse("2027-07-10T21:59:59Z")).map { it.id })
        assertEquals(emptyList<String>(), TicketRules.saleOptions(listOf(saturday), null, Instant.parse("2027-07-10T22:00:00Z")).map { it.id })
        assertEquals(189.0, TicketRules.amount(18900, "EUR"), 0.0)
        assertEquals(18900.0, TicketRules.amount(18900, "JPY"), 0.0)
    }

    /** A choice made in the app: its lines in the address, then `hold=1`; a session's after it; Go's key first, the claim in the fragment. */
    @Test
    fun theAddressOfAChoice() {
        assertEquals("https://fest.example/tickets?t1=2&t3=1&hold=1&source=app", TicketRules.checkout("https://fest.example/tickets", lines = listOf("t1" to 2, "t2" to 0, "t3" to 1)))
        val url = TicketRules.checkout("https://fest.example/tickets?test=k", session = "s1", lines = listOf("a" to 2), source = "go")
        assertEquals("https://fest.example/tickets?test=k&session=s1&a=2&hold=1&source=go", url)
        assertEquals("https://fest.example/tickets?source=app", TicketRules.checkout("https://fest.example/tickets", lines = listOf("t1" to 0)))
        assertTrue(CheckoutClaims.isCheckout(url, "https://fest.example/tickets?test=k"))
        assertEquals("$url#claim=C0de", CheckoutClaims.withCode(url, "C0de"))
        assertEquals("k", TicketRules.testKey("https://fest.example/tickets?test=k"))
        assertNull(TicketRules.testKey("https://fest.example/tickets"))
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

    /** A session's choices: the types its catalog prices, at those prices, with their states for it. */
    @Test
    fun aSessionsChoices() {
        val type = { id: String, name: String, pos: Int -> OpenodeonJson.decodeFromString(TicketTypeItem.serializer(), """{"id":"$id","name":"$name","kind":"admission","scope":"session","price":999,"minPerOrder":2,"position":$pos,"status":"published","schemaVersion":1}""") }
        val types = listOf(type("r", "Reduced", 1), type("a", "Adult", 0), type("x", "Other", 2))
        val availability = Availability(open = true, sessions = mapOf("s1" to Availability.SessionState("fewLeft", mapOf("a" to "fewLeft", "r" to "soldOut"))))
        val options = TicketRules.sessionOptions("s1", listOf(SessionPrice("a", 1200), SessionPrice("r", 800)), types, availability, Instant.parse("2027-07-10T12:00:00Z"))
        assertEquals(listOf("a" to 1200L, "r" to 800L), options.map { it.id to it.price })
        assertTrue(options[0].fewLeft)
        assertEquals(2, options[0].min)
        assertEquals(SaleOption.Closed.SoldOut, options[1].closed)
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

    @Test
    fun aClaimsAnswerNamesWhatItOpened() {
        assertEquals(listOf("a"), TicketRules.claimedIds(JsonObject(mapOf("tickets" to JsonArray(emptyList()), "claimed" to JsonArray(listOf(JsonPrimitive("a"))))).toString()))
        assertEquals(emptyList<String>(), TicketRules.claimedIds("""{"tickets":[]}"""))
    }
}
