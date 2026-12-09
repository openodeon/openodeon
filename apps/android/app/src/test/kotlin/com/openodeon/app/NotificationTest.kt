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
import com.openodeon.app.device.DeviceServices
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.InstallLink
import com.openodeon.app.navigation.InstallReferrerSource
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.navigation.Navigator
import com.openodeon.app.navigation.PendingLinks
import com.openodeon.app.navigation.Route
import com.openodeon.app.navigation.Tabs
import com.openodeon.app.push.Push
import com.openodeon.app.push.PushMessage
import com.openodeon.app.push.PushTransport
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
    fun aMessageIsShownUnlessPushIsSwitchedOffAndItsTokenReachesTheServer() = runBlocking {
        var installed: ((Map<String, String>) -> Unit)? = null
        var tokenChanges = 0
        val transport = object : PushTransport {
            override val available = true
            var onToken: ((String) -> Unit)? = null

            override fun install(onToken: (String) -> Unit, onMessage: (Map<String, String>) -> Unit) {
                this.onToken = onToken
                installed = onMessage
            }

            override suspend fun token() = "fcm-1"
        }
        val push = Push(transport, null, onTokenChanged = { tokenChanges++ })
        push.install()
        push.fetchToken()
        assertEquals("fcm-1", push.token.value)
        transport.onToken!!("fcm-2")
        assertEquals("fcm-2", push.token.value)
        assertEquals(2, tokenChanges)
        installed!!(mapOf("odeon" to odeon("""{"kind":"screen","screenId":"info"}"""), "title" to "T"))
        assertEquals(AppLink.Screen("info"), push.onMessage(mapOf("odeon" to odeon("""{"kind":"screen","screenId":"info"}"""))).link)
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
    fun appLinksOnALinkHostNameTheSchemesTargets() {
        val cases = mapOf(
            "session/s1" to AppLink.To(Destination.Session("s1")),
            "participant/p1" to AppLink.To(Destination.Participant("p1")),
            "place/x" to AppLink.To(Destination.Place("x")),
            "article/a" to AppLink.To(Destination.Article("a")),
            "screen/info" to AppLink.Screen("info"),
            "collection/food-trucks/t1" to AppLink.To(Destination.CollectionItem("food-trucks", "t1")),
            "map" to AppLink.To(Destination.EventMap(null, null)),
            "map/m1" to AppLink.To(Destination.EventMap("m1", null)),
            "map?feature=f1" to AppLink.To(Destination.EventMap(null, "f1")),
            "map/m1?feature=place:p1" to AppLink.To(Destination.EventMap("m1", "place:p1")),
        )
        for ((target, link) in cases) {
            assertEquals(target, link, AppLinks.fromAddress("https://fete.example.org/app/$target", web))
            // Any of the hosts, the canonical one or not, in any case, with a port.
            assertEquals(target, link, AppLinks.fromAddress("https://APP.Fete.EXAMPLE/app/$target", web))
            assertEquals(target, link, AppLinks.fromAddress("https://app.fete.example:443/app/$target", web))
            // The scheme's form still answers beside them.
            assertEquals(target, link, AppLinks.fromAddress("fete://$target", web))
        }
        // Settings is not a web target: the app opens on its home.
        assertNull(AppLinks.fromAddress("https://fete.example.org/app/settings", web))
        assertTrue(AppLinks.isHome("https://fete.example.org/app/settings", web))
        // Unknown kinds and missing ids open the home.
        for (target in listOf("wallet/1", "session", "collection/Food/t1")) {
            assertNull(target, AppLinks.fromAddress("https://fete.example.org/app/$target", web))
            assertTrue(target, AppLinks.isHome("https://fete.example.org/app/$target", web))
        }
        // Percent-encoding is decoded once, in segments and in the feature; what it decodes to must
        // still be an id. A malformed escape is nothing.
        assertEquals(AppLink.To(Destination.Place("a_b")), AppLinks.fromAddress("https://fete.example.org/app/place/a%5Fb", web))
        assertEquals(AppLink.To(Destination.EventMap("m1", "place:p1")), AppLinks.fromAddress("https://fete.example.org/app/map/m1?feature=place%3Ap1", web))
        assertNull(AppLinks.fromAddress("https://fete.example.org/app/place/a%20b", web))
        assertNull(AppLinks.fromAddress("https://fete.example.org/app/session/%C3%A9", web))
        assertNull(AppLinks.fromAddress("https://fete.example.org/app/session/%ZZ", web))
        assertNull(AppLinks.fromAddress("https://fete.example.org/app/session/%C3", web))
        assertNull(AppLinks.fromAddress("https://fete.example.org/app/session/%2", web))
        // A fragment and other query pairs are ignored.
        assertEquals(AppLink.To(Destination.Session("s1")), AppLinks.fromAddress("https://fete.example.org/app/session/s1?utm_source=mail#top", web))
    }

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
    fun aTargetOfANewerReleaseOpensTheClosestParentOrTheHome() {
        for (target in listOf("lineup", "wallet/t1?utm_source=mail", "lineup/2027#top")) {
            assertNull(target, AppLinks.fromAddress("https://fete.example.org/app/$target", web))
            assertTrue(target, AppLinks.isHome("https://fete.example.org/app/$target", web))
            assertNull(target, AppLinks.fromReferrer("odeon_link=" + java.net.URLEncoder.encode(target, "UTF-8")))
        }
        assertEquals(AppLink.To(Destination.Session("s1")), AppLinks.fromAddress("https://fete.example.org/app/session/s1/reviews", web))
        assertEquals(AppLink.To(Destination.CollectionItem("trucks", "t1")), AppLinks.fromAddress("https://fete.example.org/app/collection/trucks/t1/menu", web))
        assertEquals(AppLink.To(Destination.EventMap("m1", "f1")), AppLinks.fromAddress("https://fete.example.org/app/map/m1/layers?feature=f1", web))
        assertEquals(AppLink.To(Destination.Place("p1")), AppLinks.fromReferrer("odeon_link=place%2Fp1%2Fphotos"))
        assertFalse(AppLinks.isHome("https://fete.example.org/app/session/s1/reviews", web))
        // The scheme keeps refusing, and other hosts are not the app's.
        assertNull(AppLinks.fromAddress("fete://lineup", web))
        assertFalse(AppLinks.isHome("fete://lineup", web))
        assertFalse(AppLinks.isHome("https://other.example.org/app/lineup", web))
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

    @Test
    fun anItemIsSharedOnTheAddressADraftGivesWhenTheBuildHasNoLinkHosts() {
        val go = LinkConfig().sharing("https://fete.example.org/app")
        assertEquals("https://fete.example.org/app/session/s1", AppLinks.webUri(go, Destination.Session("s1")))
        assertEquals("https://fete.example.org/app/map/m1?feature=place%3Ap1", AppLinks.mapUri(go, "m1", "place:p1"))
        val api = LinkConfig().sharing("http://192.168.1.20:3000/app/e1")
        assertEquals("http://192.168.1.20:3000/app/e1/activity/a1", AppLinks.webUri(api, Destination.Activity("a1")))
        // Nothing is read against it: such a link opens the event's app.
        assertNull(AppLinks.fromAddress("https://fete.example.org/app/session/s1", go))
        // A build with link hosts shares on its own.
        assertEquals(web, web.sharing("https://other.example/app"))
        for (bad in listOf(null, "", "/app", "fete://app", "https://fete.example.org", "https://fete.example.org/app/",
            "https://u@fete.example.org/app", "https://fete.example.org/app?x=1", "https://fete.example.org/app#x", "https://[")) {
            assertEquals(bad, LinkConfig(), LinkConfig().sharing(bad))
        }
    }

    @Test
    fun anItemIsSharedWithItsAppLinkWhenTheBuildHasLinkHosts() {
        assertEquals("https://fete.example.org/app/session/s1", AppLinks.webUri(web, Destination.Session("s1")))
        assertEquals("https://fete.example.org/app/participant/p1", AppLinks.webUri(web, Destination.Participant("p1")))
        assertEquals("https://fete.example.org/app/place/x_1", AppLinks.webUri(web, Destination.Place("x_1")))
        assertEquals("https://fete.example.org/app/collection/food-trucks/t1", AppLinks.webUri(web, Destination.CollectionItem("food-trucks", "t1")))
        assertNull(AppLinks.webUri(web, Destination.Web("https://example.org")))
        assertNull(AppLinks.webUri(LinkConfig(scheme = "fete"), Destination.Session("s1")))
        for (d in listOf(Destination.Session("s1"), Destination.Place("x_1"), Destination.CollectionItem("food-trucks", "t1"))) {
            assertEquals(AppLink.To(d), AppLinks.fromAddress(AppLinks.webUri(web, d), web))
        }
    }

    @Test
    fun thePlayInstallReferrerCarriesATarget() {
        assertEquals(AppLink.To(Destination.Session("s1")), AppLinks.fromReferrer("odeon_link=session%2Fs1"))
        assertEquals(AppLink.To(Destination.Session("s1")), AppLinks.fromReferrer("odeon_link=session/s1"))
        // Among the pairs Google adds, in any order.
        assertEquals(AppLink.To(Destination.Place("x")), AppLinks.fromReferrer("utm_source=google-play&utm_medium=organic&odeon_link=place%2Fx"))
        assertEquals(AppLink.To(Destination.Place("x")), AppLinks.fromReferrer("odeon_link=place%2Fx&utm_source=google-play"))
        assertEquals(AppLink.To(Destination.CollectionItem("food-trucks", "t1")), AppLinks.fromReferrer("odeon_link=collection%2Ffood-trucks%2Ft1"))
        // The map's feature, its own escapes encoded once more or not.
        assertEquals(AppLink.To(Destination.EventMap("m1", "place:p1")), AppLinks.fromReferrer("odeon_link=map%2Fm1%3Ffeature%3Dplace%253Ap1"))
        assertEquals(AppLink.To(Destination.EventMap("m1", "place:p1")), AppLinks.fromReferrer("odeon_link=map%2Fm1%3Ffeature%3Dplace%3Ap1"))
        // Absent, empty or malformed: no link.
        for (r in listOf(null, "", "utm_source=google-play&utm_medium=organic", "odeon_link=", "odeon_link", "odeon_linked=session%2Fs1", "odeon_link=%ZZ", "odeon_link=session%2", "odeon_link=ticket%2F1", "odeon_link=settings", "odeon_link=session")) {
            assertNull(r, AppLinks.fromReferrer(r))
        }
    }

    private class FakeReferrer(val answer: suspend () -> String?) : InstallReferrerSource {
        var reads = 0
        override suspend fun read(): String? {
            reads++
            return answer()
        }
    }

    private class Mark {
        var done = false
        fun take(): Boolean = (!done).also { done = true }
    }

    @Test
    fun theInstallReferrerIsReadOnTheFirstLaunchOnly() = runBlocking {
        val mark = Mark()
        val source = FakeReferrer { "utm_source=google-play&odeon_link=session%2Fs1" }
        val reader = InstallLink(source, mark::take)
        val links = PendingLinks()
        reader.run(links::offer)
        assertEquals(AppLink.To(Destination.Session("s1")), links.link.value)
        links.consume(links.link.value!!)
        // The next launch reads nothing.
        reader.run(links::offer)
        assertEquals(1, source.reads)
        assertNull(links.link.value)
    }

    @Test
    fun aTappedLinkWinsOverTheReferrerWheneverItArrives() {
        // Before the referrer answers: the referrer's link is dropped.
        val before = PendingLinks()
        before.offer(AppLink.To(Destination.Session("tapped")))
        assertFalse(before.offerFromInstall(AppLink.To(Destination.Place("referred"))))
        assertEquals(AppLink.To(Destination.Session("tapped")), before.link.value)
        // Even once the tapped link was opened (consumed), nothing is pushed over it.
        before.consume(before.link.value!!)
        assertFalse(before.offerFromInstall(AppLink.To(Destination.Place("referred"))))
        assertNull(before.link.value)
        // The app link to the home counts as a tapped link.
        val home = PendingLinks()
        home.received()
        assertFalse(home.offerFromInstall(AppLink.To(Destination.Place("referred"))))
        assertNull(home.link.value)
        // After the referrer answered: the tapped link replaces it.
        val after = PendingLinks()
        assertTrue(after.offerFromInstall(AppLink.To(Destination.Place("referred"))))
        after.offer(AppLink.To(Destination.Session("tapped")))
        assertEquals(AppLink.To(Destination.Session("tapped")), after.link.value)
    }

    @Test
    fun aReferrerThatAnswersLateIsDropped() = runBlocking {
        var now = 1_000L
        val offered = mutableListOf<AppLink>()
        val mark = Mark()
        val slow = FakeReferrer { now += 5_001; "odeon_link=session%2Fs1" }
        InstallLink(slow, mark::take, clock = { now }).run { offered.add(it) }
        assertTrue(offered.isEmpty())
        assertTrue(mark.done)
        // Within the five seconds it is opened.
        val inTime = FakeReferrer { now += 5_000; "odeon_link=session%2Fs1" }
        InstallLink(inTime, Mark()::take, clock = { now }).run { offered.add(it) }
        assertEquals(listOf<AppLink>(AppLink.To(Destination.Session("s1"))), offered)
    }

    @Test
    fun aReferrerWithoutALinkOrAFailedReadOpensNothingAndIsNotTriedAgain() = runBlocking {
        val offered = mutableListOf<AppLink>()
        // No odeon_link pair.
        val none = Mark()
        val plain = FakeReferrer { "utm_source=google-play&utm_medium=organic" }
        InstallLink(plain, none::take).run { offered.add(it) }
        InstallLink(plain, none::take).run { offered.add(it) }
        assertEquals(1, plain.reads)
        // No referrer at all (no Play Store app).
        val nothing = Mark()
        InstallLink(FakeReferrer { null }, nothing::take).run { offered.add(it) }
        assertTrue(nothing.done)
        // The read throws (service unavailable, disconnected): marked done before it ran.
        val failed = Mark()
        val failing = FakeReferrer { throw java.io.IOException("disconnected") }
        InstallLink(failing, failed::take).run { offered.add(it) }
        InstallLink(failing, failed::take).run { offered.add(it) }
        assertEquals(1, failing.reads)
        // The read hangs: given up after the timeout, never retried.
        val hung = Mark()
        val hanging = FakeReferrer { kotlinx.coroutines.awaitCancellation() }
        InstallLink(hanging, hung::take, timeoutMs = 50).run { offered.add(it) }
        InstallLink(hanging, hung::take, timeoutMs = 50).run { offered.add(it) }
        assertEquals(1, hanging.reads)
        assertTrue(offered.isEmpty())
        // A build without the source neither reads nor marks.
        val untouched = Mark()
        InstallLink(null, untouched::take).run { offered.add(it) }
        assertFalse(untouched.done)
    }

    @Test
    fun aPendingLinkIsTakenOnce() {
        val links = PendingLinks()
        links.offer(null)
        assertNull(links.link.value)
        links.offer(AppLink.Settings)
        val newer = AppLink.Screen("info")
        links.offer(newer)
        links.consume(AppLink.Settings)
        assertEquals(newer, links.link.value)
        links.consume(newer)
        assertNull(links.link.value)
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
    fun aPostponedSessionGetsNoReminder() {
        val sessions = sessionsFixture()
        val timed = sessions.filter { it.startsAt != null }.sortedBy { it.startsAt }
        val a = timed[0]
        val b = timed[5]
        val now = Instant.parse(a.startsAt).minusSeconds(3600)
        val postponed = sessions.map { if (it.id == a.id) it.copy(postponedAt = "2026-01-01T00:00:00Z") else it }
        assertEquals(listOf(b.id), ReminderPlan.plan(postponed, setOf(a.id, b.id), now, 15).map { it.sessionId })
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

    @Test
    fun theLeadTimeSettingReadsBack() {
        assertEquals(ReminderPlan.DEFAULT_LEAD, DeviceServices.leadOf(null))
        assertNull(DeviceServices.leadOf("off"))
        assertEquals(30, DeviceServices.leadOf("30"))
        assertEquals(ReminderPlan.DEFAULT_LEAD, DeviceServices.leadOf("-4"))
    }
}
