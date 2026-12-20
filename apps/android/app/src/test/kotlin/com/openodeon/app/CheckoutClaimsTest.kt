package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.device.DeviceIdentity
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
}
