package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.push.LaunchIntent
import com.openodeon.app.sync.OfflineStore
import com.openodeon.app.update.Gate
import com.openodeon.core.Store
import com.openodeon.core.StoreException

/**
 * What keeps the app working when things go wrong: a store that cannot be opened, a feed that
 * fails, an edition that moves during a round, a stream that reconnects, a suspended
 * organization, an intent from another app, retries that would come in lockstep.
 */
class ResilienceTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val stub = Stub()

    @After
    fun tearDown() = scope.cancel()

    private suspend fun AppModel.awaitState(check: (AppModel.State) -> Boolean): AppModel.State =
        withTimeout(10_000) { state.first(check) }

    @Test
    fun aStoreThatCannotBeOpenedIsAFailedStateWithARetry() = runBlocking {
        val path = Fixtures.storePath()
        var full = true
        val store = OfflineStore.opening {
            if (full) throw StoreException.Unavailable("database or disk is full")
            Store.open(path)
        }
        val model = Fixtures.model(null, store, scope)
        assertFalse(model.start())
        assertNotNull(model.state.value.failed)
        assertFalse(model.state.value.ready)
        full = false
        model.retry()
        val state = model.awaitState { it.ready }
        assertNull(state.failed)
        assertNotNull(state.snapshot)
    }

    @Test
    fun aSuspendedOrganizationHidesTheContentAcrossARestart() = runBlocking {
        val path = Fixtures.storePath()
        val store = Fixtures.store(path)
        val model = Fixtures.model(stub, store, scope)
        model.start()
        val serve = Fixtures.serveBundle()
        stub.handler = { r ->
            if (r.url.encodedPath.contains("/feeds/")) {
                Stub.Reply(503, Fixtures.json("error" to mapOf("code" to "organization_suspended")))
            } else {
                serve(r)
            }
        }
        model.refresh()
        assertTrue(model.state.value.suspended)
        assertEquals(Gate.Maintenance(null), model.state.value.gate)
        store.store.close()
        val restarted = Fixtures.model(stub, Fixtures.store(path), scope)
        restarted.start()
        assertEquals(Gate.Maintenance(null), restarted.state.value.gate)
        // Resumed: the next round that reads its feeds shows the content again.
        stub.handler = Fixtures.serveBundle()
        restarted.refresh()
        assertFalse(restarted.state.value.suspended)
        assertEquals(Gate.Open, restarted.state.value.gate)
    }

    @Test
    fun onlyTheAppsOwnNotificationsOpenOutsideTargetsAndCountOpens() {
        val config = LinkConfig("fete", listOf("fete.example"), "/app")
        fun odeon(link: String) = """{"v":1,"notificationId":"n-1","eventId":"e","link":$link}"""
        val web = odeon("""{"kind":"url","url":"https://evil.example/"}""")
        val phone = odeon("""{"kind":"phone","phone":"+3312345678"}""")
        val session = odeon("""{"kind":"entity","entity":"session","id":"s1"}""")

        val ours = LaunchIntent.read(web, fromNotification = true, null, config)
        assertEquals(AppLink.To(Destination.Web("https://evil.example/")), ours.link)
        assertEquals("n-1", ours.pushOpened)

        val forged = LaunchIntent.read(web, fromNotification = false, null, config)
        assertNull(forged.link)
        assertNull(forged.pushOpened)
        assertNull(LaunchIntent.read(phone, fromNotification = false, null, config).link)
        // An in-app target is what a deep link could open anyway.
        val inApp = LaunchIntent.read(session, fromNotification = false, null, config)
        assertEquals(AppLink.To(Destination.Session("s1")), inApp.link)
        assertNull(inApp.pushOpened)
        // Without a usable `odeon` link, the intent's address.
        assertEquals(AppLink.To(Destination.Place("p1")), LaunchIntent.read(null, fromNotification = false, "fete://place/p1", config).link)
    }
}
