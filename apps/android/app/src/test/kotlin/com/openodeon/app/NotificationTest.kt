package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeEach
import com.openodeon.app.content.parseArray
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.navigation.Navigator
import com.openodeon.app.navigation.Route
import com.openodeon.app.navigation.Tabs
import com.openodeon.app.push.Push
import com.openodeon.app.push.PushMessage
import com.openodeon.app.reminders.AlarmScheduler
import com.openodeon.app.reminders.Reminder
import com.openodeon.app.reminders.ReminderPlan
import com.openodeon.app.reminders.Reminders
import com.openodeon.generated.SessionUpsert
import java.time.Instant

/**
 * Push payloads as FCM delivers them, every link kind resolved against the bundled
 * content and opened through the navigator, deep links, app links, the install referrer and the
 * reminder rules.
 */
class NotificationTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = scope.cancel()

    // Items of the bundled event (chanclachella).
    private val session = "b7e44d1e-0151-4445-9235-7a42fd0cffd8"
    private val article = "6d767da3-8476-43df-9545-35c29b082226"
    private val participant = "84f5c6a2-026e-4333-9089-c0601aabdfa2"
    private val place = "5821e069-1ebd-4b0d-b522-6c63f15467f4"

    private fun odeon(link: String?, v: Int = 1, extra: String = "") =
        """{"v":$v,"notificationId":"n-1","eventId":"ev-1"${link?.let { ""","link":$it""" } ?: ""}$extra}"""

    private fun parse(link: String?, v: Int = 1, extra: String = "") =
        PushMessage.parse(mapOf("odeon" to odeon(link, v, extra), "title" to "Doors open", "body" to "Gates A and B."))

    @Test
    fun theServersPayloadIsReadForEveryLinkKind() {
        val m = parse("""{"kind":"entity","entity":"session","id":"$session"}""")
        assertEquals("Doors open", m.title)
        assertEquals("Gates A and B.", m.body)
        assertEquals(1, m.v)
        assertEquals("n-1", m.notificationId)
        assertEquals("ev-1", m.eventId)
        assertFalse(m.test)
        assertEquals(AppLink.To(Destination.Session(session)), m.link)
        assertEquals(AppLink.To(Destination.Participant("p")), parse("""{"kind":"entity","entity":"participant","id":"p"}""").link)
        assertEquals(AppLink.To(Destination.Place("x")), parse("""{"kind":"entity","entity":"place","id":"x"}""").link)
        assertEquals(AppLink.To(Destination.Article("a")), parse("""{"kind":"entity","entity":"article","id":"a"}""").link)
        assertEquals(AppLink.Screen("info"), parse("""{"kind":"screen","screenId":"info"}""").link)
        assertEquals(AppLink.Page("pg"), parse("""{"kind":"page","pageId":"pg"}""").link)
        assertEquals(AppLink.To(Destination.Web("https://example.org/a")), parse("""{"kind":"url","url":"https://example.org/a"}""").link)
        assertEquals(AppLink.To(Destination.Email("hi@example.org")), parse("""{"kind":"email","email":"hi@example.org"}""").link)
        assertEquals(AppLink.To(Destination.Phone("+331")), parse("""{"kind":"phone","phone":"+331"}""").link)
        assertTrue(parse(null, extra = ""","test":true""").test)
    }

    @Test
    fun unknownVersionsKindsAndBrokenPayloadsNeverThrow() {
        // A newer payload: read the same way, unknown keys ignored.
        val newer = parse("""{"kind":"screen","screenId":"info","label":"x"}""", v = 7, extra = ""","priority":"high"""")
        assertEquals(7, newer.v)
        assertEquals(AppLink.Screen("info"), newer.link)
        assertNull(parse("""{"kind":"hologram","id":"1"}""").link)
        assertNull(parse("""{"kind":"entity","entity":"stage","id":"1"}""").link)
        assertNull(parse("""{"kind":"entity","entity":"session"}""").link)
        assertNull(parse("""{"kind":"url","url":"javascript:alert(1)"}""").link)
        assertNull(parse(""""a string"""").link)
        assertNull(parse("""{"kind":7}""").link)
        val broken = PushMessage.parse(mapOf("odeon" to "{not json", "title" to "T"))
        assertNull(broken.link)
        assertEquals("T", broken.title)
        val bare = PushMessage.parse(emptyMap())
        assertNull(bare.title)
        assertNull(PushMessage.linkOf(null))
    }

    @Test
    fun linksResolveOnlyToWhatTheAppHoldsAndOpenThroughTheNavigator() = runBlocking {
        val model = Fixtures.model(null, Fixtures.store(), scope)
        model.start()
        val s = model.state.value
        fun resolve(link: AppLink, pageUrl: (String) -> String? = { null }) = AppLinks.resolve(link, s.snapshot, s.content, s.lookups, pageUrl)
        for (d in listOf(Destination.Session(session), Destination.Article(article), Destination.Participant(participant), Destination.Place(place))) {
            assertEquals(AppLink.To(d), resolve(AppLink.To(d)))
        }
        // The bundled event has no custom collection: an item of one is not held.
        assertNull(resolve(AppLink.To(Destination.CollectionItem("food-trucks", "gone"))))
        // Removed since the notification was written: ignored.
        assertNull(resolve(AppLink.To(Destination.Session("gone"))))
        assertNull(resolve(AppLink.To(Destination.Participant("gone"))))
        assertNull(resolve(AppLink.Screen("removed-screen")))
        assertEquals(AppLink.Screen("info"), resolve(AppLink.Screen("info")))
        // A website page needs the site's address, which this snapshot does not carry.
        assertNull(resolve(AppLink.Page("pg")))
        assertEquals(AppLink.To(Destination.Web("https://chanclachella.example/p/pg")), resolve(AppLink.Page("pg")) { "https://chanclachella.example/p/$it" })
        assertEquals(AppLink.Settings, resolve(AppLink.Settings))

        val tabs = Tabs.of(s.snapshot)
        val nav = Navigator(tabs, Tabs.homeIndex(s.snapshot, tabs))
        val outside = mutableListOf<Destination>()
        AppLinks.open(AppLink.To(Destination.Session(session)), nav, outside::add)
        assertEquals(Route.Session(session), nav.current)
        // A tab's screen switches to that tab at its root.
        AppLinks.open(AppLink.Screen("lineup"), nav, outside::add)
        assertEquals("lineup", tabs[nav.currentTab].id)
        assertEquals(Route.Screen("lineup"), nav.current)
        // A screen of More is pushed.
        AppLinks.open(AppLink.Screen("info"), nav, outside::add)
        assertEquals(Route.Screen("info"), nav.current)
        AppLinks.open(AppLink.To(Destination.CollectionItem("food-trucks", "t1")), nav, outside::add)
        assertEquals(Route.CollectionItem("food-trucks", "t1"), nav.current)
        AppLinks.open(AppLink.Settings, nav, outside::add)
        assertEquals(Route.Settings, nav.current)
        AppLinks.open(AppLink.To(Destination.Web("https://example.org")), nav, outside::add)
        assertEquals(listOf<Destination>(Destination.Web("https://example.org")), outside)
    }

    @Test
    fun deepLinksInTheTenantSchemeNameTheSameTargets() {
        assertEquals(AppLink.To(Destination.Session("s1")), AppLinks.fromTarget("session/s1"))
        assertEquals(AppLink.To(Destination.Participant("p1")), AppLinks.fromTarget("participant/p1"))
        assertEquals(AppLink.To(Destination.Place("x")), AppLinks.fromTarget("place/x"))
        assertEquals(AppLink.To(Destination.Article("a")), AppLinks.fromTarget("article/a"))
        assertEquals(AppLink.Screen("info"), AppLinks.fromTarget("screen/info"))
        assertEquals(AppLink.Settings, AppLinks.fromTarget("settings"))
        assertEquals(AppLink.Settings, AppLinks.fromTarget("SETTINGS"))
        assertNull(AppLinks.fromTarget("session"))
        // A custom item: the collection's key (a slug), then the item's id.
        assertEquals(AppLink.To(Destination.CollectionItem("food-trucks", "t1")), AppLinks.fromTarget("collection/food-trucks/t1"))
        assertNull(AppLinks.fromTarget("collection/food-trucks/t1/extra"))
        assertNull(AppLinks.fromTarget("collection/food-trucks"))
        assertNull(AppLinks.fromTarget("collection/food-trucks/%20"))
        for (bad in listOf("Food-Trucks", "food_trucks", "-food", "food-", "food--trucks", "", "a/b")) {
            assertNull(bad, AppLinks.fromTarget("collection/$bad/t1"))
        }
        assertNull(AppLinks.fromTarget("wallet/1"))
        assertNull(AppLinks.fromTarget(""))
        assertNull(AppLinks.fromUri(null, LinkConfig(scheme = "fete")))
        // The address as an intent carries it.
        val fete = LinkConfig(scheme = "fete")
        assertEquals(AppLink.To(Destination.Session("s1")), AppLinks.fromAddress("fete://session/s1", fete))
        assertEquals(AppLink.To(Destination.Session("s1")), AppLinks.fromAddress("FETE://Session/s1", fete))
        assertEquals(AppLink.Settings, AppLinks.fromAddress("fete://settings", fete))
        assertEquals(AppLink.To(Destination.EventMap("m1", "place:p1")), AppLinks.fromAddress("fete://map/m1?feature=place%3Ap1", fete))
        assertNull(AppLinks.fromAddress("other://session/s1", fete))
        // Without a scheme in this build nothing is a deep link.
        assertNull(AppLinks.fromAddress("fete://session/s1", LinkConfig()))
    }

    private val web = LinkConfig("fete", listOf("fete.example.org", "app.fete.example"), "/app")

    @Test
    fun everyFormParsesTheGrammarOfTheIosAppAndTheServer() {
        // Ids are [A-Za-z0-9_-]{1,64}, segment counts exact, the feature an id or place:<id>.
        val refused = listOf(
            "session/abc/extra", "screen/x/y", "map/a/b", "collection/k/i/j", "collection/k",
            "session/ab%20c", "session/%2561bc", "map?feature=a%20b", "map?feature=place:a%20b",
            "session/" + "a".repeat(65), "collection/" + "k".repeat(65) + "/i", "settings/x",
            "participant/a.b", "place/a:b",
        )
        // Refused by the scheme; an app link opens the closest parent it reads, else the home.
        val parents = mapOf(
            "session/abc/extra" to AppLink.To(Destination.Session("abc")),
            "screen/x/y" to AppLink.Screen("x"),
            "map/a/b" to AppLink.To(Destination.EventMap("a", null)),
            "collection/k/i/j" to AppLink.To(Destination.CollectionItem("k", "i")),
        )
        for (target in refused) {
            assertEquals(target, parents[target], AppLinks.fromAddress("https://fete.example.org/app/$target", web))
            assertEquals(target, parents[target] == null, AppLinks.isHome("https://fete.example.org/app/$target", web))
            assertNull(target, AppLinks.fromAddress("fete://$target", web))
        }
        assertEquals(AppLink.To(Destination.Session("a".repeat(64))), AppLinks.fromAddress("fete://session/" + "a".repeat(64), web))
        assertEquals(AppLink.To(Destination.EventMap(null, "place:p-1_2")), AppLinks.fromAddress("fete://map?feature=place:p-1_2", web))
        assertEquals(AppLink.Settings, AppLinks.fromAddress("fete://settings", web))
        // Push entities follow the same id rule.
        assertNull(AppLinks.fromPush(kotlinx.serialization.json.Json.parseToJsonElement("""{"kind":"entity","entity":"session","id":"a b"}""") as kotlinx.serialization.json.JsonObject))

        // What every parser accepts beyond the strict form: a trailing slash, a kind in upper case,
        // query parameters it does not know.
        val lenient = mapOf(
            "session/s1/" to AppLink.To(Destination.Session("s1")),
            "collection/food-trucks/t1/" to AppLink.To(Destination.CollectionItem("food-trucks", "t1")),
            "map/" to AppLink.To(Destination.EventMap(null, null)),
            "SESSION/s1" to AppLink.To(Destination.Session("s1")),
            "Map/m1" to AppLink.To(Destination.EventMap("m1", null)),
            "COLLECTION/food-trucks/t1" to AppLink.To(Destination.CollectionItem("food-trucks", "t1")),
            "session/x?utm_source=mail" to AppLink.To(Destination.Session("x")),
            "map?feature=a&x=1" to AppLink.To(Destination.EventMap(null, "a")),
            "map?x=1&feature=a" to AppLink.To(Destination.EventMap(null, "a")),
            "screen/info?utm_source=mail&utm_medium=post" to AppLink.Screen("info"),
        )
        for ((target, link) in lenient) {
            assertEquals(target, link, AppLinks.fromAddress("https://fete.example.org/app/$target", web))
            assertEquals(target, link, AppLinks.fromAddress("fete://$target", web))
            assertEquals(target, link, AppLinks.fromReferrer("odeon_link=" + java.net.URLEncoder.encode(target, "UTF-8")))
        }
    }

    @Test
    fun anAppLinkIsOnlyOnALinkHostUnderTheLinkPath() {
        // The app's home: the app opens and goes nowhere.
        for (home in listOf("https://fete.example.org/app", "https://fete.example.org/app/", "https://fete.example.org/app?x=1", "https://fete.example.org/app#top", "https://fete.example.org/app/?x=1")) {
            assertTrue(home, AppLinks.isHome(home, web))
            assertNull(home, AppLinks.fromAddress(home, web))
        }
        val notOurs = listOf(
            "https://other.example.org/app/session/s1",
            "https://fete.example.org.evil.com/app/session/s1",
            "https://evil.com/fete.example.org/app/session/s1",
            "http://fete.example.org/app/session/s1",
            "https://fete.example.org/session/s1",
            "https://fete.example.org/",
            "https://fete.example.org",
            "https://fete.example.org/apple",
            "https://fete.example.org/app2/session/s1",
            "https://fete.example.org/App/session/s1",
            "https://fete.example.org/en/app/session/s1",
            "fete.example.org/app/session/s1",
        )
        for (address in notOurs) {
            assertNull(address, AppLinks.fromAddress(address, web))
        }
        // Without link hosts no https address is an app link.
        assertNull(AppLinks.fromAddress("https://fete.example.org/app/session/s1", web.copy(hosts = emptyList())))
        // A link path with the event's id, on an install without platform hostnames.
        val byId = LinkConfig("", listOf("odeon.example.org"), "/app/0b8f6a8e-3a43-4f5e-9d2a-1f6f0c2b8a11")
        assertEquals(AppLink.To(Destination.Session("s1")), AppLinks.fromAddress("https://odeon.example.org/app/0b8f6a8e-3a43-4f5e-9d2a-1f6f0c2b8a11/session/s1", byId))
        assertTrue(AppLinks.isHome("https://odeon.example.org/app/0b8f6a8e-3a43-4f5e-9d2a-1f6f0c2b8a11", byId))
        assertNull(AppLinks.fromAddress("https://odeon.example.org/app/session/s1", byId))
        assertNull(AppLinks.fromAddress("https://odeon.example.org/app/0b8f6a8e-3a43-4f5e-9d2a-1f6f0c2b8a12/session/s1", byId))
        assertNull(AppLinks.fromAddress("https://odeon.example.org/app/0b8f6a8e-3a43-4f5e-9d2a-1f6f0c2b8a11x/session/s1", byId))
    }

    private fun sessionsFixture(): List<SessionUpsert> =
        parseArray(com.openodeon.generated.OpenodeonJson.parseToJsonElement(Fixtures.data("en", "sessions.json").decodeToString()).let { (it as kotlinx.serialization.json.JsonObject)["upserts"].toString() })
            .decodeEach(ItemTypes.sessions)

    @Test
    fun remindersAreOnePerFavoriteSessionAheadOfItsStart() {
        val sessions = sessionsFixture()
        val timed = sessions.filter { it.startsAt != null }.sortedBy { it.startsAt }
        val a = timed[0]
        val b = timed[5]
        val untimed = sessions.firstOrNull { it.startsAt == null }
        val now = Instant.parse(a.startsAt).minusSeconds(3600)
        val plan = ReminderPlan.plan(sessions, setOfNotNull(a.id, b.id, untimed?.id), now, 15) { s, _ -> "body ${s.title}" }
        assertEquals(listOf(a.id, b.id), plan.map { it.sessionId })
        assertEquals(Instant.parse(a.startsAt).minusSeconds(15 * 60).toEpochMilli(), plan[0].fireAt)
        assertEquals("body ${a.title}", plan[0].body)
        // Reminder time passed (the session starts in 10 minutes, 15 asked): none, no burst of late ones.
        assertEquals(listOf(b.id), ReminderPlan.plan(sessions, setOf(a.id, b.id), Instant.parse(a.startsAt).minusSeconds(600), 15).map { it.sessionId })
        // Off: none.
        assertTrue(ReminderPlan.plan(sessions, setOf(a.id), now, null).isEmpty())
    }

    @Test
    fun aCancelledSessionGetsNoReminderAndLosesItsScheduledOne() {
        val sessions = sessionsFixture()
        val timed = sessions.filter { it.startsAt != null }.sortedBy { it.startsAt }
        val a = timed[0]
        val b = timed[5]
        val now = Instant.parse(a.startsAt).minusSeconds(3600)
        val before = ReminderPlan.plan(sessions, setOf(a.id, b.id), now, 15)
        assertEquals(listOf(a.id, b.id), before.map { it.sessionId })
        // `a` is cancelled after its reminder was set: the replan drops it and the diff cancels it.
        val cancelled = sessions.map { if (it.id == a.id) it.copy(cancelledAt = "2026-01-01T00:00:00Z") else it }
        val after = ReminderPlan.plan(cancelled, setOf(a.id, b.id), now, 15)
        assertEquals(listOf(b.id), after.map { it.sessionId })
        val (cancel, set) = ReminderPlan.diff(before, after)
        assertEquals(listOf(a.id), cancel)
        assertTrue(set.isEmpty())
    }

    @Test
    fun remindersFollowFavoritesTimesAndReboots() = runBlocking {
        val alarms = object : AlarmScheduler {
            val set = mutableListOf<String>()
            val cancelled = mutableListOf<String>()

            override fun set(reminder: Reminder) {
                set += "${reminder.sessionId}@${reminder.fireAt}"
            }

            override fun cancel(sessionId: String) {
                cancelled += sessionId
            }
        }
        val reminders = Reminders(Fixtures.store(), alarms)
        val r1 = Reminder("s1", "One", 10_000_000, 9_000_000, "b")
        val r2 = Reminder("s2", "Two", 20_000_000, 19_000_000, "b")
        reminders.update(listOf(r1, r2))
        assertEquals(listOf("s1@9000000", "s2@19000000"), alarms.set)
        // Unchanged: nothing touched.
        reminders.update(listOf(r1, r2))
        assertEquals(2, alarms.set.size)
        // s1 moved in a sync, s2 no longer a favorite.
        val moved = r1.copy(startsAt = 12_000_000, fireAt = 11_000_000)
        reminders.update(listOf(moved))
        assertEquals(listOf("s2"), alarms.cancelled)
        assertEquals("s1@11000000", alarms.set.last())
        // A reboot sets what is still ahead.
        alarms.set.clear()
        reminders.restore(nowMs = 11_500_000)
        assertTrue(alarms.set.isEmpty())
        assertTrue(reminders.current().isEmpty())
        reminders.update(listOf(moved))
        alarms.set.clear()
        reminders.restore(nowMs = 0)
        assertEquals(listOf("s1@11000000"), alarms.set)
        // Reminders off (the setting): all cancelled.
        reminders.update(emptyList())
        assertEquals(listOf("s2", "s1"), alarms.cancelled)
    }
}
