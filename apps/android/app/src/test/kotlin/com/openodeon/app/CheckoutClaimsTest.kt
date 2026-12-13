package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.device.DeviceException
import com.openodeon.app.device.DeviceIdentity
import com.openodeon.app.navigation.ClaimKind
import com.openodeon.app.tickets.CheckoutClaims
import com.openodeon.app.tickets.CheckoutCode
import com.openodeon.app.tickets.ClaimStatus
import com.openodeon.app.tickets.MemoryCheckoutCodes
import com.openodeon.app.tickets.MemoryPendingClaims
import com.openodeon.app.tickets.MyTickets
import java.time.Instant
import java.util.UUID

/**
 * A checkout the app opens with a claim code: its address, when the app asks about it, and what
 * each answer does (the order claimed and the app brought back, an order that ended, a refusal to
 * wait), a code kept through a relaunch, and "Save to the app" claiming the order first.
 */
class CheckoutClaimsTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = scope.cancel()

    private val tickets = "https://fest.example/tickets"
    private val order = "0b7e0a6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.AbCdEfGhIjKlMnOpQrSt_-"

    // ------------------------------------------------------------------ the address and the schedule

    @Test
    fun aCodeIs32RandomBytesInBase64url() {
        val a = CheckoutClaims.newCode()
        assertTrue(a, Regex("^[A-Za-z0-9_-]{43}$").matches(a))
        assertFalse(a == CheckoutClaims.newCode())
    }

    @Test
    fun onlyTheCheckoutGetsACodeInItsFragment() {
        assertTrue(CheckoutClaims.isCheckout("$tickets?source=app", tickets))
        assertTrue(CheckoutClaims.isCheckout("$tickets?session=s1&source=go", tickets))
        assertTrue(CheckoutClaims.isCheckout("https://fest.example/tickets?test=k&source=go", "https://fest.example/tickets?test=k"))
        assertFalse(CheckoutClaims.isCheckout(tickets, tickets))
        assertFalse(CheckoutClaims.isCheckout("$tickets?source=web", tickets))
        assertFalse(CheckoutClaims.isCheckout("https://other.example/tickets?source=app", tickets))
        assertFalse(CheckoutClaims.isCheckout("https://fest.example/order/x?source=app", tickets))
        assertFalse(CheckoutClaims.isCheckout("$tickets?source=app", null))
        assertEquals("$tickets?source=app#claim=CODE", CheckoutClaims.withCode("$tickets?source=app#top", "CODE"))
        assertFalse(CheckoutCode("SECRET", 1).toString().contains("SECRET"))
    }

    @Test
    fun whileTheTabIsOpenEveryFourSecondsThenFifteenUntil45Minutes() {
        val open = 1_000_000L
        assertEquals(4_000L, CheckoutClaims.nextDelay(open, open, null, 0))
        assertEquals(4_000L, CheckoutClaims.nextDelay(open + 9 * 60_000, open, null, 0))
        assertEquals(15_000L, CheckoutClaims.nextDelay(open + 10 * 60_000, open, null, 0))
        assertEquals(15_000L, CheckoutClaims.nextDelay(open + 44 * 60_000, open, null, 0))
        assertNull(CheckoutClaims.nextDelay(open + 45 * 60_000, open, null, 0))
    }

    @Test
    fun afterwardsABurstOfAboutTwoMinutesThenNothing() {
        val start = 5_000L
        assertEquals(0L, CheckoutClaims.nextDelay(start, null, start, 0))
        // The second ask 2 s after the start, whenever the first one ended.
        assertEquals(1_700L, CheckoutClaims.nextDelay(start + 300, null, start, 1))
        assertEquals(0L, CheckoutClaims.nextDelay(start + 9_000, null, start, 3))
        val offsets = (0 until CheckoutClaims.BURST.size).map { CheckoutClaims.nextDelay(start, null, start, it)!! / 1000 }
        assertEquals(listOf(0L, 2, 4, 7, 11, 16, 22, 30, 40, 50, 60, 75, 90, 105, 120), offsets)
        assertNull(CheckoutClaims.nextDelay(start + 121_000, null, start, CheckoutClaims.BURST.size))
        assertNull(CheckoutClaims.nextDelay(start, null, null, 0))
    }

    @Test
    fun codesAreKeptAnHour() {
        val now = 10 * 3_600_000L
        val codes = (0 until 3).map { CheckoutCode("c$it", now - it * 60_000L) } + CheckoutCode("old", now - 3_600_000L)
        assertEquals(listOf("c0", "c1", "c2"), CheckoutClaims.live(codes, now).map { it.code })
    }

    // ------------------------------------------------------------------ the answers

    private class Ids(val server: TicketsTest.FakeServer) {
        var current: DeviceIdentity? = null

        fun identity(): DeviceIdentity = current ?: DeviceIdentity(UUID.randomUUID().toString(), UUID.randomUUID().toString()).also {
            server.secrets[it.id] = it.secret
            current = it
        }
    }

    private fun ticket(id: String) = JsonObject(
        Fixtures.obj("id" to id, "ticketTypeId" to "t1", "name" to "Pass", "state" to "valid", "test" to false, "price" to 0, "orderCode" to "AB12CD", "capability" to "manage", "personalized" to false),
    )

    private class Setup(val my: MyTickets, val server: TicketsTest.FakeServer, val codes: MemoryCheckoutCodes, var front: Int = 0)

    private fun setup(
        server: TicketsTest.FakeServer = TicketsTest.FakeServer().apply { links[order] = listOf(ticket("a"), ticket("b")) },
        codes: MemoryCheckoutCodes = MemoryCheckoutCodes(),
        store: com.openodeon.app.sync.OfflineStore = Fixtures.store(),
        ids: Ids = Ids(server),
        pending: MemoryPendingClaims = MemoryPendingClaims(),
    ): Setup {
        lateinit var s: Setup
        val my = MyTickets(
            api = server,
            store = store,
            pending = pending,
            identity = { ids.identity() },
            forget = { },
            paused = { false },
            locale = { "en" },
            eventId = { "e1" },
            scope = scope,
            now = { Instant.now() },
            codes = codes,
            onCheckoutClaimed = { s.front++ },
            returnDwellMs = 0,
        )
        s = Setup(my, server, codes)
        return s
    }

    /** Opens the checkout, as the Custom Tab does: its claim code. */
    /** Opens the checkout and waits for the ask that goes at once, which names the code as the install's. */
    private fun open(s: Setup): String {
        val before = s.server.asked.size
        val url = s.my.openingCheckout("$tickets?source=app", tickets)
        assertTrue(url, url.startsWith("$tickets?source=app#claim="))
        val until = System.currentTimeMillis() + 5_000
        while (s.server.asked.size == before && System.currentTimeMillis() < until) Thread.sleep(10)
        assertTrue("asked at once", s.server.asked.size > before)
        return url.substringAfter("#claim=")
    }

    @Test
    fun anAddressThatIsNoCheckoutStaysAsItIs() {
        val s = setup()
        assertEquals("https://fest.example/news", s.my.openingCheckout("https://fest.example/news", tickets))
        assertTrue(s.codes.load().isEmpty())
    }

    @Test
    fun waitingThenClaimedStoresTheTicketsAndBringsTheAppBack() = runBlocking {
        val s = setup()
        val code = open(s)
        assertEquals(listOf(code), s.codes.load().map { it.code })
        // Opened again, the same code: one to ask about however often the checkout opens.
        assertEquals(code, open(s))
        assertEquals(listOf(code), s.codes.load().map { it.code })
        s.my.setPassChoice(mapOf("t1" to 2))
        s.my.askRound()
        assertEquals(listOf(code), s.server.asked.distinct())
        assertTrue(s.my.state.value.tickets.isEmpty())
        assertEquals(0, s.front)
        // Paid: claimed, kept, the app back over the tab and My tickets shown.
        s.server.checkouts[code] = order
        s.my.askRound()
        assertEquals(listOf("a", "b"), s.my.state.value.tickets.map { it.id })
        assertEquals(ClaimStatus.Done(listOf("a", "b")), s.my.state.value.claim)
        assertTrue(s.my.state.value.landed)
        assertEquals(1, s.front)
        assertTrue(s.codes.load().isEmpty())
        assertTrue("what was chosen is bought", s.my.state.value.passChoice.isEmpty())
        s.my.consumeLanded()
        assertFalse(s.my.state.value.landed)
        // The code is spent: nothing more is asked.
        val asked = s.server.asked.size
        s.my.askRound()
        assertEquals(asked, s.server.asked.size)
    }

    @Test
    fun anOrderThatEndedIsAskedAboutWhileTheTabIsOpenAndDroppedOnceClosed() = runBlocking {
        val s = setup()
        val code = open(s)
        s.server.checkouts[code] = "ended"
        s.my.askRound()
        // The buyer may hold again in the same tab.
        assertEquals(1, s.codes.load().size)
        s.my.checkoutClosed()
        s.my.askRound()
        assertTrue(s.codes.load().isEmpty())
        assertEquals(0, s.front)
        assertNull(s.my.state.value.claim)
    }

    @Test
    fun aRefusalToWaitHoldsTheNextRoundBack() = runBlocking {
        val s = setup()
        open(s)
        s.server.refuse = DeviceException(429, "rate_limited", retryAfterSeconds = 30)
        val before = System.currentTimeMillis()
        s.my.askRound()
        assertTrue(s.my.waitUntil >= before + 30_000)
        s.server.refuse = DeviceException(429, "rate_limited")
        val again = System.currentTimeMillis()
        s.my.askRound()
        assertTrue(s.my.waitUntil >= again + CheckoutClaims.MIN_BACKOFF_MS)
        // Nothing lost: the code waits.
        assertEquals(1, s.codes.load().size)
    }

    @Test
    fun aCodeWaitingIsAskedAboutAgainAtTheNextLaunch() = runBlocking {
        val server = TicketsTest.FakeServer().apply { links[order] = listOf(ticket("a")) }
        val codes = MemoryCheckoutCodes()
        val ids = Ids(server)
        val store = Fixtures.store()
        val first = setup(server, codes, store, ids)
        val code = open(first)
        // The app goes away before the order is paid; it is paid meanwhile.
        server.checkouts[code] = order
        val second = setup(server, codes, store, ids)
        second.my.start()
        var waited = 0
        while (second.my.state.value.tickets.isEmpty() && waited < 5_000) {
            delay(50)
            waited += 50
        }
        assertEquals(listOf("a"), second.my.state.value.tickets.map { it.id })
        assertTrue(codes.load().isEmpty())
        // At launch no tab is open: My tickets shows, the app is not brought anywhere.
        assertEquals(0, second.front)
        assertTrue(second.my.state.value.landed)
    }

    @Test
    fun whenSaveToTheAppClaimedFirstTheCodeChangesNothingThatShows() = runBlocking {
        val s = setup()
        val code = open(s)
        s.my.claim(ClaimKind.Order, order)
        assertEquals(ClaimStatus.Done(listOf("a", "b")), s.my.state.value.claim)
        s.my.dismissClaim()
        // The link brought the app in front: the tab is closed.
        s.my.checkoutClosed()
        s.server.checkouts[code] = order
        s.my.askRound()
        assertEquals(listOf("a", "b"), s.my.state.value.tickets.map { it.id })
        assertNull(s.my.state.value.claim)
        assertFalse(s.my.state.value.landed)
        assertEquals(0, s.front)
        assertTrue(s.codes.load().isEmpty())
    }

    @Test
    fun theOrdersLinkEmptiesWhatWasChosenOnlyWhileACheckoutWaits() = runBlocking {
        // A link opened with no checkout waiting (a mail's): what is chosen stays.
        val plain = setup()
        plain.my.setPassChoice(mapOf("t1" to 2))
        plain.my.claim(ClaimKind.Order, order)
        assertEquals(listOf("a", "b"), plain.my.state.value.tickets.map { it.id })
        assertEquals(mapOf("t1" to 2), plain.my.state.value.passChoice)
        // "Save to the app" of the checkout's order page, before the code was answered: bought.
        val s = setup()
        open(s)
        s.my.setPassChoice(mapOf("t1" to 2))
        s.my.chooseSession("s1", mapOf("t1" to 1))
        s.my.claim(ClaimKind.Order, order)
        assertEquals(ClaimStatus.Done(listOf("a", "b")), s.my.state.value.claim)
        assertTrue(s.my.state.value.passChoice.isEmpty())
        assertTrue(s.my.state.value.sessionChoices.isEmpty())
    }
}
