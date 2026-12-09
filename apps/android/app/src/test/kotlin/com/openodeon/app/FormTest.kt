package com.openodeon.app

import android.app.Application
import android.webkit.WebView
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.JsonArray
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.forms.FormNavigation
import com.openodeon.app.forms.FormPages
import com.openodeon.app.forms.FormAddress
import com.openodeon.app.forms.FormLoad
import com.openodeon.app.forms.FormPhase
import com.openodeon.app.forms.FormRequest
import com.openodeon.app.ui.FormWeb
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Links
import com.openodeon.app.navigation.ResolvedLink
import com.openodeon.app.navigation.Route
import com.openodeon.app.sync.Feeds
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.update.KillSwitches
import com.openodeon.generated.ButtonBlock
import com.openodeon.generated.ButtonProps
import com.openodeon.generated.FormBlock
import com.openodeon.generated.FormProps
import com.openodeon.generated.FormUpsert
import com.openodeon.generated.LinkTarget
import com.openodeon.generated.LinkTargetKind
import com.openodeon.generated.OpenodeonJson
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * `form@1`, the `form` link and the form's page in its sheet: the page's address from the
 * snapshot's, where its web view may go, what it follows and where a link out of it leads, the
 * link resolving and not, the feeds, the kill switch, the card drawn, and the sheet opened over a
 * screen and closed.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class, qualifiers = "en-w411dp-h3000dp")
class FormTest {
    @get:Rule val compose = createComposeRule()

    /** The schema's fixture form (`fixtureForm`), key `contact`, its button titled "Send". */
    private val form: FormUpsert = SchemaFixtures.feeds.getValue("forms").first().let { OpenodeonJson.decodeFromJsonElement(ItemTypes.forms, it) }

    private val event = SchemaFixtures.event

    // ------------------------------------------------------------------ addresses

    @Test
    fun theFormsPageIsTheSnapshotsAddressTheKeyAndTheTwoParameters() {
        val id = event.id
        // The four shapes a snapshot's `formsUrl` has: a host of the event or the install's site, the default locale or another.
        assertEquals("https://festival.example/form/contact?source=app&theme=light", FormAddress.page("https://festival.example/form", "contact", dark = false))
        assertEquals("https://festival.example/fr/form/contact?source=app&theme=dark", FormAddress.page("https://festival.example/fr/form", "contact", dark = true))
        assertEquals("https://sites.example/form/$id/contact?source=app&theme=light", FormAddress.page("https://sites.example/form/$id", "contact", dark = false))
        assertEquals("https://sites.example/form/$id/fr/contact?source=app&theme=dark", FormAddress.page("https://sites.example/form/$id/fr", "contact", dark = true))
        // The address is not read: what the server says is what is asked for.
        assertEquals("http://localhost:3301/x/form/volunteers?source=app&theme=light", FormAddress.page("http://localhost:3301/x/form", "volunteers", dark = false))
    }

    @Test
    fun aDebugBuildReachesADevelopmentServersLocalhostWhereItReachesTheApi() {
        fun at(formsUrl: String, api: String?) = FormAddress.onDevelopmentHost(formsUrl, api?.toHttpUrl())
        // From an emulator the server is 10.0.2.2: the website is there too, on its own port.
        assertEquals("http://10.0.2.2:3301/form/${event.id}/fr", at("http://localhost:3301/form/${event.id}/fr", "http://10.0.2.2:3300"))
        assertEquals("http://10.0.2.2:3301/en/form", at("http://127.0.0.1:3301/en/form", "http://10.0.2.2:3300/"))
        // Any other address is left as the server wrote it.
        assertEquals("http://localhost:3301/en/form", at("http://localhost:3301/en/form", "http://localhost:3300"))
        assertEquals("http://localhost:3301/en/form", at("http://localhost:3301/en/form", null))
        assertEquals("https://festival.example/form", at("https://festival.example/form", "http://10.0.2.2:3300"))
        assertEquals("not an address", at("not an address", "http://10.0.2.2:3300"))
    }

    @Test
    fun aSnapshotThatNamesNoAddressHasNoForm() {
        // The bundled snapshot, without the address of the forms' pages.
        val event = com.openodeon.app.sync.decodeSnapshot(Fixtures.data("en", "snapshot.json")).event.copy(formsUrl = null)
        assertNull(Links.resolve(LinkTarget(kind = LinkTargetKind.Form, formId = form.id), BlockEnv(event = event, formsUrl = event.formsUrl)) { "x" })
    }

    // ------------------------------------------------------------------ the web view's rules

    private val post = "f0a00000-0000-4000-8000-000000000001"
    private val page = "https://festival.example/fr/form/contact?source=app&theme=dark"
    private val rules = FormPages.of(page)!!
    private val byEvent = FormPages.of("https://sites.example/form/${event.id}/fr/contact?source=app&theme=dark")!!

    @Test
    fun thePageIsItsOriginAndItsPathExactly() {
        for (url in listOf(
            page,
            "https://festival.example/fr/form/contact?source=app&theme=dark&sent=contact#form-contact",
            "https://festival.example/fr/form/contact?source=app&theme=dark&error=contact&reason=verify#form-contact-error",
            "https://festival.example/fr/form/contact",
            // The same origin written another way: the host's case, the scheme's own port.
            "https://FESTIVAL.example:443/fr/form/contact",
            "HTTPS://festival.example/fr/form/contact#x",
        )) assertTrue(url, rules.isPage(url))
        for (url in listOf(
            // Another host, scheme or port, however alike.
            "https://festival.example.evil.test/fr/form/contact",
            "https://evil.test/fr/form/contact?next=https://festival.example/fr/form/contact",
            "http://festival.example/fr/form/contact",
            "https://festival.example:8443/fr/form/contact",
            "https://sub.festival.example/fr/form/contact",
            // A trailing dot is another name.
            "https://festival.example./fr/form/contact",
            // A user or a password, even an empty one, and the host that hides behind one.
            "https://festival.example@evil.test/fr/form/contact",
            "https://user:secret@festival.example/fr/form/contact",
            "https://@festival.example/fr/form/contact",
            // A backslash, which a browser reads as a slash.
            "https://festival.example\\@evil.test/fr/form/contact",
            "https://evil.test\\@festival.example/fr/form/contact",
            "https://festival.example/fr\\form/contact",
            // The path as written: another case, another locale or none, dots, an encoded letter, more or fewer segments.
            "https://festival.example/fr/form/Contact",
            "https://festival.example/FR/form/contact",
            "https://festival.example/form/contact",
            "https://festival.example/de/form/contact",
            "https://festival.example/a/fr/form/contact",
            "https://festival.example/fr/x/../form/contact",
            "https://festival.example/fr/x/%2e%2e/form/contact",
            "https://festival.example/fr/%2e/form/contact",
            "https://festival.example/fr/form/%63ontact",
            "https://festival.example/fr/form/contact/",
            "https://festival.example/fr/form/contact/more",
            "https://festival.example//fr/form/contact",
            "https://festival.example/fr/form/other",
            "https://festival.example/fr/form/",
            "https://festival.example/",
            "https://festival.example",
            // No address of the web.
            "https:/festival.example/fr/form/contact",
            "javascript:alert(1)",
            "file:///data/data/com.openodeon.app/files/store.sqlite",
            "content://com.openodeon.app/x",
            "data:text/html,<p>x</p>",
            "intent://festival.example/fr/form/contact#Intent;scheme=https;end",
            "about:blank",
            "",
            "not an address",
        )) {
            assertFalse(url, rules.isPage(url))
            assertFalse(url, rules.isPost(url))
        }
        // The port is part of the origin: a development server's API beside its site is not the form.
        val local = FormPages.of("http://10.0.2.2:3301/en/form/volunteers?source=app&theme=light")!!
        assertTrue(local.isPage("http://10.0.2.2:3301/en/form/volunteers?source=app&theme=light&sent=volunteers"))
        assertFalse(local.isPage("http://10.0.2.2:3300/en/form/volunteers"))
        // An international name is its network form.
        assertTrue(FormPages.of("https://fête.example/form/contact")!!.isPage("https://xn--fte-fma.example/form/contact?sent=contact"))
        // No rules, so no page, for an address a web view is not sent to.
        for (bad in listOf("", "festival.example/form/contact", "ftp://festival.example/form/contact", "https://user@festival.example/form/contact", "file:///form/contact")) {
            assertNull(bad, FormPages.of(bad))
        }
    }

    @Test
    fun thePostIsTheOneAddressOfThePagesOwnShape() {
        val id = event.id
        // On a host of the event the posts are at its root; under an event's id, under that id.
        assertTrue(rules.isPost("https://festival.example/_/forms/$post"))
        assertTrue(byEvent.isPost("https://sites.example/form/$id/_/forms/$post"))
        assertTrue(FormPages.of("https://sites.example/form/$id/contact")!!.isPost("https://sites.example/form/$id/_/forms/$post"))
        for (url in listOf(
            // The other shape, another event's id.
            "https://festival.example/form/$id/_/forms/$post",
            "https://festival.example/fr/_/forms/$post",
            "https://festival.example/form/e7e00000-0000-4000-8000-000000000002/_/forms/$post",
            // The challenge is fetched by the page, never gone to.
            "https://festival.example/_/forms/$post/challenge",
            // Not an id.
            "https://festival.example/_/forms/",
            "https://festival.example/_/forms",
            "https://festival.example/_/forms/..",
            "https://festival.example/_/forms/x",
            "https://festival.example/_/forms/a%2Fb",
            "https://festival.example/_/forms/${post.uppercase()}",
            "https://festival.example/_/forms/$post/",
            "https://festival.example/_/forms/$post/other",
            // Other paths under `/_/`, a preview's and the API's included.
            "https://festival.example/_/preview/token/_/forms/$post",
            "https://festival.example/_/api/v1/forms/$post",
            // Another origin.
            "https://evil.test/_/forms/$post",
            "http://festival.example/_/forms/$post",
            "https://user@festival.example/_/forms/$post",
        )) assertFalse(url, rules.isPost(url))
        for (url in listOf(
            "https://sites.example/_/forms/$post",
            "https://sites.example/form/e7e00000-0000-4000-8000-000000000002/_/forms/$post",
            "https://sites.example/form/$id/_/forms/$post/challenge",
            "https://sites.example/form/$id/fr/_/forms/$post",
        )) assertFalse(url, byEvent.isPost(url))
        // A key that looks like nothing but a key is no event's id.
        assertFalse(FormPages.of("https://festival.example/form/contact")!!.isPost("https://festival.example/form/contact/_/forms/$post"))
    }

    /** A load whose page has drawn, and the phases it went through. */
    private fun loaded(rules: FormPages = this.rules, phases: MutableList<FormPhase> = mutableListOf()) = FormLoad(rules) { phases += it }.apply {
        begin()
        shown()
    }

    private fun asked(url: String, mainFrame: Boolean = true, redirect: Boolean = false, gesture: Boolean = false, accept: String? = null) =
        FormRequest(url, mainFrame, redirect, gesture, accept)

    @Test
    fun aTappedLinkOpensAsTheAppOpensItsKindAndNothingElseOpensAnything() {
        val load = loaded()
        fun tapped(url: String) = load.navigation(asked(url, gesture = true))
        // The page a post comes back to and the post itself: the web view goes there, tapped or not.
        assertEquals(FormNavigation.Stay, load.navigation(asked("$page&sent=contact#form-contact", redirect = true)))
        assertEquals(FormNavigation.Stay, tapped("https://festival.example/_/forms/$post"))
        // A web address, the site's own pages included: in the app's browser.
        for (url in listOf("https://festival.example/privacy", "https://festival.example/fr/form/other", "https://tickets.example/buy?x=1#top", "http://festival.example/fr/form/contact")) {
            assertEquals(url, FormNavigation.Leave(Destination.Web(url)), tapped(url))
        }
        // An email address and a phone number: the person's apps.
        assertEquals(FormNavigation.Leave(Destination.Email("press@festival.example")), tapped("mailto:press@festival.example"))
        assertEquals(FormNavigation.Leave(Destination.Email("press@festival.example")), tapped("MAILTO:press@festival.example?subject=Hello"))
        assertEquals(FormNavigation.Leave(Destination.Phone("+33123456789")), tapped("tel:+33123456789"))
        // Nothing the app opens, a user in the address and a backslash included: dropped.
        for (url in listOf(
            "javascript:alert(1)", "file:///etc/hosts", "content://x/y", "data:text/html,x", "intent://x#Intent;end", "market://details?id=x", "about:blank",
            "mailto:", "tel:", "https://", "", "x", "https://festival.example@evil.test/", "https://festival.example\\@evil.test/",
        )) assertEquals(url, FormNavigation.Drop, tapped(url))
        // Without a tap (a script, a timer), after a redirect, or in a frame: nothing opens, whatever the address.
        for (url in listOf("https://tickets.example/buy", "mailto:press@festival.example", "tel:+33123456789", "https://festival.example/privacy")) {
            assertEquals(url, FormNavigation.Drop, load.navigation(asked(url)))
            assertEquals(url, FormNavigation.Drop, load.navigation(asked(url, gesture = true, redirect = true)))
        }
        for (url in listOf("https://tickets.example/buy", "mailto:press@festival.example", "tel:+33123456789")) {
            assertEquals(url, FormNavigation.Drop, load.navigation(asked(url, mainFrame = false, gesture = true)))
        }
        // None of it is the page failing: it stays shown.
        assertEquals(FormPhase.Shown, load.phase)
    }

    @Test
    fun aRedirectToTheSamePageOnAnotherHostIsFollowedAndThatHostIsThePages() {
        val phases = mutableListOf<FormPhase>()
        val load = FormLoad(rules) { phases += it }
        load.begin()
        val moved = "https://www.festival.example/fr/form/contact?source=app&theme=dark"
        // The site's redirect from a host that is not the canonical one: the web view asks about the navigation, then about the request.
        assertEquals(FormNavigation.Stay, load.navigation(asked(moved, redirect = true)))
        assertTrue(load.loads(asked(moved, redirect = true)))
        load.shown()
        assertEquals(FormPhase.Shown, load.phase)
        // The new host is the page's: its post and the page it comes back to load, the first host's do not.
        assertTrue(load.loads(asked("https://www.festival.example/_/forms/$post")))
        assertEquals(FormNavigation.Stay, load.navigation(asked("$moved&sent=contact", redirect = true)))
        assertEquals(FormNavigation.Drop, load.navigation(asked("https://festival.example/_/forms/$post", redirect = true)))
        assertTrue(load.loads(asked("https://www.festival.example/x.js", mainFrame = false)))
        assertFalse(load.loads(asked("https://festival.example/frame", mainFrame = false, accept = "text/html,application/xhtml+xml")))
        // Once the page has drawn no other host takes its place.
        assertEquals(FormNavigation.Drop, load.navigation(asked("https://evil.test/fr/form/contact?source=app&theme=dark", redirect = true)))
        // "Try again" starts from the first address.
        load.begin()
        assertEquals(page, load.page)
        assertTrue(load.loads(asked(page)))
        assertEquals(listOf(FormPhase.Shown, FormPhase.Loading), phases)
    }

    @Test
    fun anyOtherNavigationBeforeThePageHasDrawnIsTheFailureNeverARingForEver() {
        for (request in listOf(
            // A redirect to another page, to another query, over http, with a user; and a move that no server asked for.
            asked("https://www.festival.example/fr/", redirect = true),
            asked("https://www.festival.example/fr/form/contact", redirect = true),
            asked("https://www.festival.example/fr/form/contact?source=app&theme=dark&x=1", redirect = true),
            asked("https://www.festival.example/fr/form/Contact?source=app&theme=dark", redirect = true),
            asked("http://www.festival.example/fr/form/contact?source=app&theme=dark", redirect = true),
            asked("https://user@www.festival.example/fr/form/contact?source=app&theme=dark", redirect = true),
            asked("https://login.example/sso?next=x", redirect = true),
            asked("https://www.festival.example/fr/form/contact?source=app&theme=dark"),
            asked("mailto:press@festival.example", redirect = true),
            asked("intent://x#Intent;end"),
        )) {
            val load = FormLoad(rules).apply { begin() }
            assertEquals(request.url, FormNavigation.Drop, load.navigation(request))
            assertEquals(request.url, FormPhase.Failed(missing = false), load.phase)
            // The web view ends the load it was refused as any page: still the failure.
            load.shown()
            assertEquals(request.url, FormPhase.Failed(missing = false), load.phase)
            // And "Try again" asks for the page again, which may then draw.
            load.begin()
            assertEquals(FormPhase.Loading, load.phase)
            load.shown()
            assertEquals(FormPhase.Shown, load.phase)
        }
        // A page that only ever redirects to itself is followed by the web view, which ends the loop with its own error.
        val loop = FormLoad(rules).apply { begin() }
        repeat(25) { assertEquals(FormNavigation.Stay, loop.navigation(asked(page, redirect = true))) }
        loop.error(mainFrame = true)
        assertEquals(FormPhase.Failed(missing = false), loop.phase)
    }

    @Test
    fun theWebViewLoadsNoMainPageButTheFormsWhateverAsksForIt() {
        val load = loaded()
        // The page, its post (a POST is asked about here only), and what the page is made of.
        assertTrue(load.loads(asked(page)))
        assertTrue(load.loads(asked("https://festival.example/_/forms/$post")))
        assertTrue(load.loads(asked("https://festival.example/_/forms/$post/challenge", mainFrame = false)))
        assertTrue(load.loads(asked("https://festival.example/assets/form.js", mainFrame = false)))
        assertTrue(load.loads(asked("https://media.example/picture.webp", mainFrame = false, accept = "image/avif,image/webp,*/*;q=0.8")))
        assertTrue(load.loads(asked("https://stats.example/s.js", mainFrame = false, accept = "*/*")))
        assertTrue(load.loads(asked("data:image/png;base64,AAAA", mainFrame = false)))
        assertTrue(load.loads(asked("blob:https://festival.example/1", mainFrame = false)))
        // A frame: its document from the page's origin only.
        assertTrue(load.loads(asked("https://festival.example/fr/embed", mainFrame = false, accept = "text/html,application/xhtml+xml")))
        assertFalse(load.loads(asked("https://ads.example/frame", mainFrame = false, accept = "text/html,application/xhtml+xml,application/xml;q=0.9")))
        assertFalse(load.loads(asked("http://festival.example/fr/embed", mainFrame = false, accept = " Text/HTML")))
        assertEquals(FormPhase.Shown, load.phase)
        assertEquals(FormNavigation.Stay, load.navigation(asked("https://festival.example/fr/embed", mainFrame = false)))
        assertEquals(FormNavigation.Drop, load.navigation(asked("https://ads.example/frame", mainFrame = false)))
        // A main page anywhere else, a post to another host or the same page moved once it has drawn: refused, and the page has failed.
        for (url in listOf("https://evil.test/collect", "https://festival.example/fr/", "https://www.festival.example/fr/form/contact?source=app&theme=dark", "https://festival.example/_/forms/$post/challenge")) {
            val fresh = loaded()
            assertFalse(url, fresh.loads(asked(url)))
            assertEquals(url, FormPhase.Failed(missing = false), fresh.phase)
        }
    }

    @Test
    fun aPageThatDoesNotLoadHasFailedAndAFormTheSiteDoesNotKnowIsMissing() {
        fun after(act: FormLoad.() -> Unit) = FormLoad(rules).apply { begin() }.apply(act).phase
        assertEquals(FormPhase.Failed(missing = false), after { error(mainFrame = true) })
        assertEquals(FormPhase.Failed(missing = false), after { error(mainFrame = true, status = 503) })
        assertEquals(FormPhase.Failed(missing = true), after { error(mainFrame = true, status = 404) })
        assertEquals(FormPhase.Failed(missing = true), after { error(mainFrame = true, status = 410) })
        assertEquals(FormPhase.Failed(missing = false), after { gone() })
        // The web view ends an error's page as any page.
        assertEquals(FormPhase.Failed(missing = true), after { error(mainFrame = true, status = 404); shown() })
        // A picture of the page that fails is not the page failing.
        assertEquals(FormPhase.Loading, after { error(mainFrame = false, status = 404) })
        assertEquals(FormPhase.Shown, after { shown(); error(mainFrame = false) })
        // A post that fails once the page was shown is a failure too.
        assertEquals(FormPhase.Failed(missing = false), after { shown(); error(mainFrame = true) })
    }

    @Test
    fun thePagesTextFollowsTheDevicesFontSizeWithinBounds() {
        assertEquals(100, FormWeb.textZoom(1f))
        assertEquals(130, FormWeb.textZoom(1.3f))
        assertEquals(85, FormWeb.textZoom(0.5f))
        assertEquals(200, FormWeb.textZoom(3f))
    }

    @Test
    fun theWebViewsClientNeverGoesOnPastACertificateTheSystemDoesNotTrust() {
        // Not overridden: the web view's own answer to `onReceivedSslError` is to cancel the load.
        assertTrue(com.openodeon.app.ui.FormWebClient::class.java.declaredMethods.none { it.name == "onReceivedSslError" })
    }

    // ------------------------------------------------------------------ links, feeds, routes

    @Test
    fun aFormLinkResolvesWhileTheFormIsInTheFeedAndTheWebsiteIsKnown() {
        val env = BlockEnv(event = event, formsUrl = SchemaFixtures.FORMS_URL)
        val link = LinkTarget(kind = LinkTargetKind.Form, formId = form.id)
        assertEquals(ResolvedLink("Contact us", Destination.Form(form.id)), Links.resolve(link, env) { "Contact us" })
        assertEquals("Write", Links.resolve(link.copy(label = "Write"), env) { "Contact us" }!!.label)
        // Not in the feed, no id, the block switched off, or no website to show it from: nothing.
        assertNull(Links.resolve(link, env) { null })
        assertNull(Links.resolve(link.copy(formId = null), env) { "x" })
        assertNull(Links.resolve(link, env.copy(killSwitches = KillSwitches(setOf("block:form@1")))) { "x" })
        assertNull(Links.resolve(link, env.copy(formsUrl = null)) { "x" })
        // An unlabelled link: the form's title, else the event's name.
        assertEquals("Demo Festival 2027", com.openodeon.app.blocks.formTitleOf(form.copy(title = null), env))
        assertEquals("Write to us", com.openodeon.app.blocks.formTitleOf(form.copy(title = "Write to us"), env))
        // The route a form opens and its saved key.
        assertEquals(Route.Form(form.id), Route.of(Destination.Form(form.id)))
        assertEquals(Route.Form(form.id), Route.of(Route.Form(form.id).key))
        assertTrue(Route.Form(form.id).isSheet)
        assertNull(Route.of("form:"))
    }

    @Test
    fun theBundledFormsFeedReadsWithThisBuildsTypes() {
        for (locale in Fixtures.manifest().locales) {
            val feed = OpenodeonJson.parseToJsonElement(Fixtures.data(locale, Feeds.fileName(Feeds.FORMS)).decodeToString())
            (feed as kotlinx.serialization.json.JsonObject)["upserts"]!!.let { it as JsonArray }.forEach { OpenodeonJson.decodeFromJsonElement(ItemTypes.forms, it) }
        }
    }

    // ------------------------------------------------------------------ on screen

    private val opened = mutableListOf<Destination>()

    private fun show(env: BlockEnv, vararg blocks: com.openodeon.generated.Block) {
        compose.setContent {
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    Column { blocks.forEach { BlockRegistry.Render(it) } }
                }
            }
        }
    }

    private fun env(site: String? = SchemaFixtures.FORMS_URL, kill: Set<String> = emptySet(), feeds: Set<String> = emptySet(), extra: Map<String, JsonArray> = emptyMap()) = BlockEnv(
        content = SchemaFixtures.content(extra).let { base ->
            if (feeds.isEmpty()) base else object : com.openodeon.app.content.ContentSource by base {
                override fun items(feed: String, ids: List<String>) = if (feed in feeds) emptyList() else base.items(feed, ids)
            }
        },
        lookups = SchemaFixtures.lookups(),
        event = event,
        live = false,
        loadImages = false,
        drawMaps = false,
        killSwitches = KillSwitches(kill),
        onOpen = { opened += it },
        formsUrl = site,
    )

    private val block = FormBlock("fx", props = FormProps(heading = "Contact us", intro = "We answer within two days.", formId = form.id))
    private val linkBlock = ButtonBlock("l", props = ButtonProps(LinkTarget(kind = LinkTargetKind.Form, formId = form.id, label = "Write to us")))

    @Test
    fun theBlockIsACardWhoseButtonOpensTheForm() {
        show(env(), block, block.copy(id = "fy", variant = "inline", props = FormProps(formId = form.id)))
        compose.onNodeWithText("Contact us").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading))
        compose.onNodeWithText("We answer within two days.").assertExists()
        // The button is titled by the form's own label, once per block.
        val buttons = compose.onAllNodes(hasTestTag("form.open.contact"))
        buttons.assertCountEquals(2)
        buttons[0].assert(hasText("Send")).assert(hasClickAction()).assertHeightIsAtLeast(48.dp)
        buttons[0].performClick()
        assertEquals(listOf<Destination>(Destination.Form(form.id)), opened)
    }

    @Test
    fun aFormWithoutALabelOfItsOwnHasTheAppsOnItsButton() {
        val unlabelled = JsonArray(SchemaFixtures.feeds.getValue("forms").map { kotlinx.serialization.json.JsonObject((it as kotlinx.serialization.json.JsonObject) - "submitLabel") })
        val content = SchemaFixtures.content().let { base ->
            object : com.openodeon.app.content.ContentSource by base {
                override fun items(feed: String, ids: List<String>) = if (feed == "forms") unlabelled.toList() else base.items(feed, ids)
            }
        }
        show(env().copy(content = content), block)
        compose.onNodeWithTag("form.open.contact").assert(hasText("Open the form"))
    }

    @Test
    fun aSwitchedOffOrMissingFormDrawsNothingAndItsLinkNeither() {
        show(env(kill = setOf("block:form@1")), block, linkBlock)
        compose.onNodeWithText("Contact us").assertDoesNotExist()
        compose.onNodeWithTag("form.open.contact").assertDoesNotExist()
        compose.onNodeWithText("Write to us").assertDoesNotExist()
    }

    @Test
    fun aFormNotInTheFeedDrawsNothingAndItsLinkNeither() {
        show(env(feeds = setOf("forms")), block, linkBlock)
        compose.onNodeWithText("Contact us").assertDoesNotExist()
        compose.onNodeWithTag("form.open.contact").assertDoesNotExist()
        compose.onNodeWithText("Write to us").assertDoesNotExist()
    }

    @Test
    fun withoutAWebsiteToOpenNeitherTheBlockNorTheLinkIsDrawn() {
        show(env(site = null), block, linkBlock)
        compose.onNodeWithText("Contact us").assertDoesNotExist()
        compose.onNodeWithTag("form.open.contact").assertDoesNotExist()
        compose.onNodeWithText("Write to us").assertDoesNotExist()
    }

    @Test
    fun aFormLinkIsDrawnAndOpensTheForm() {
        show(env(), linkBlock)
        compose.onNodeWithText("Write to us").performClick()
        assertEquals(listOf<Destination>(Destination.Form(form.id)), opened)
    }

    // ------------------------------------------------------------------ the sheet

    private val snapshot by lazy {
        val bundled = com.openodeon.app.sync.decodeSnapshot(Fixtures.data("en", "snapshot.json"))
        bundled.copy(screens = bundled.screens.map { if (it.id == "home" || it.id == "info") it.copy(blocks = listOf(block)) else it })
    }

    /** The app's shell over [snapshot], driven by the returned navigator. */
    private fun shell(env: BlockEnv = env()): com.openodeon.app.navigation.Navigator {
        val tabs = com.openodeon.app.navigation.Tabs.of(snapshot)
        val nav = com.openodeon.app.navigation.Navigator(tabs, com.openodeon.app.navigation.Tabs.homeIndex(snapshot, tabs))
        val settings = com.openodeon.app.ui.SettingsModel(
            enabledLocales = listOf("en"),
            localeOverride = null,
            use24h = null,
            about = emptyList(),
            actions = com.openodeon.app.ui.SettingsActions({}, {}, {}),
            version = "test",
        )
        compose.setContent {
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    com.openodeon.app.ui.Shell(snapshot, nav, com.openodeon.app.navigation.Tabs.moreOf(snapshot), settings)
                }
            }
        }
        compose.waitForIdle()
        return nav
    }

    private fun move(step: () -> Unit) {
        compose.runOnIdle(step)
        compose.waitForIdle()
    }

    private val sheet get() = compose.onNode(hasTestTag("form.sheet") and hasAnyAncestor(isDialog()))
    private val closeButton get() = compose.onNode(hasTestTag("form.close") and hasAnyAncestor(isDialog()))

    /** The sheet's dialog. */
    private fun dialog() = org.robolectric.shadows.ShadowDialog.getShownDialogs().last { it.isShowing } as androidx.activity.ComponentDialog

    /** The web view of the sheet in front. */
    private fun lastWebView(): WebView {
        fun find(view: android.view.View): WebView? = when (view) {
            is WebView -> view
            is android.view.ViewGroup -> (0 until view.childCount).firstNotNullOfOrNull { find(view.getChildAt(it)) }
            else -> null
        }
        return compose.runOnIdle { find(dialog().window!!.decorView)!! }
    }

    @Test
    fun aStackEntryStaysWhileItsRouteIsInTheStackAndThroughARotation() {
        val tabs = com.openodeon.app.navigation.Tabs.of(snapshot)
        val nav = com.openodeon.app.navigation.Navigator(tabs, 0)
        val home = nav.entry
        nav.push(Route.Form(form.id))
        val sheetEntry = nav.entry
        nav.push(Route.Settings)
        nav.pop()
        assertEquals(sheetEntry, nav.entry)
        nav.selectTab(1)
        nav.selectTab(0)
        assertEquals(sheetEntry, nav.entry)
        assertEquals(sheetEntry, com.openodeon.app.navigation.Navigator.restore(tabs, 0, nav.save()).entry)
        nav.pop()
        assertEquals(home, nav.entry)
        // Opened again after it left the stack: another entry, also after a rotation.
        nav.push(Route.Form(form.id))
        assertTrue(nav.entry != sheetEntry && nav.entry != home)
        val restored = com.openodeon.app.navigation.Navigator.restore(tabs, 0, nav.save())
        restored.pop()
        restored.push(Route.Form(form.id))
        assertTrue(restored.entry !in setOf(sheetEntry, home, nav.entry))
        assertEquals(nav.entries.size, nav.entries.toSet().size)
    }

    @Test
    fun theFormOpensInASheetOverTheScreenWhichIsNotShownAgain() {
        val nav = shell()
        val showing = nav.showing
        val under = nav.entry
        move { nav.push(Route.Form(form.id)) }
        sheet.assertExists()
        // The bar: Close, a button, and no title.
        closeButton.assert(hasText("Close")).assert(hasClickAction()).assertHeightIsAtLeast(48.dp)
        compose.onNode(hasText("Demo Festival 2027") and hasAnyAncestor(isDialog())).assertDoesNotExist()
        // The screen under it is drawn as it was, the same showing: its promos and counters stay.
        assertEquals(showing, nav.showing)
        assertEquals(under, nav.baseEntry)
        closeButton.performClick()
        compose.waitForIdle()
        sheet.assertDoesNotExist()
        assertEquals(under, nav.entry)
        assertEquals(showing, nav.showing)
    }

    @Test
    fun theSheetsWebViewLoadsTheFormsPageLockedDown() {
        val nav = shell()
        move { nav.push(Route.Form(form.id)) }
        val web = lastWebView()
        // The app's own colours are light without a theme: the page is asked for on a light ground.
        assertEquals("https://festival.example/form/contact?source=app&theme=light", shadowOf(web).lastLoadedUrl)
        val settings = web.settings
        assertTrue(settings.javaScriptEnabled)
        assertTrue(settings.domStorageEnabled)
        assertFalse(settings.allowFileAccess)
        assertFalse(settings.allowContentAccess)
        assertFalse(settings.supportMultipleWindows())
        assertFalse(settings.javaScriptCanOpenWindowsAutomatically)
        assertEquals(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW, settings.mixedContentMode)
        // Nothing kept: the cache is not read and no cookie is taken.
        assertEquals(android.webkit.WebSettings.LOAD_NO_CACHE, settings.cacheMode)
        assertFalse(android.webkit.CookieManager.getInstance().acceptCookie())
        assertEquals(100, settings.textZoom)
        // No bridge to the app.
        assertNull(shadowOf(web).getJavascriptInterface("android"))
    }

    private fun request(url: String, mainFrame: Boolean = true, gesture: Boolean = true, redirect: Boolean = false, accept: String? = null) = object : android.webkit.WebResourceRequest {
        override fun getUrl() = android.net.Uri.parse(url)
        override fun isForMainFrame() = mainFrame
        override fun isRedirect() = redirect
        override fun hasGesture() = gesture
        override fun getMethod() = "GET"
        override fun getRequestHeaders() = listOfNotNull(accept?.let { "Accept" to it }).toMap()
    }

    private val address = "https://festival.example/form/contact?source=app&theme=light"

    /** The sheet open on the form, its page drawn. */
    private fun shown(): WebView {
        val nav = shell()
        move { nav.push(Route.Form(form.id)) }
        val web = lastWebView()
        compose.runOnUiThread { shadowOf(web).webViewClient.onPageFinished(web, address) }
        compose.waitForIdle()
        return web
    }

    @Test
    fun aLinkOutOfThePageOpensOutsideOnATapAndTheWebViewStays() {
        val web = shown()
        val client = shadowOf(web).webViewClient
        fun asked(url: String, mainFrame: Boolean = true, gesture: Boolean = true, redirect: Boolean = false) =
            compose.runOnUiThread { client.shouldOverrideUrlLoading(web, request(url, mainFrame, gesture, redirect)) }
        // The page a post comes back to, thanks included, loads in the sheet, which stays open.
        assertFalse(asked("https://festival.example/form/contact?source=app&theme=light&sent=contact#form-contact", gesture = false, redirect = true))
        assertFalse(asked("https://festival.example/_/forms/${form.id}"))
        assertTrue(opened.isEmpty())
        // The privacy notice, the button after sending: opened as the app opens web links.
        assertTrue(asked("https://festival.example/privacy"))
        assertTrue(asked("mailto:press@festival.example"))
        assertEquals(listOf(Destination.Web("https://festival.example/privacy"), Destination.Email("press@festival.example")), opened)
        // No tap, a redirect, a frame of the page, an address the app opens nothing for: refused, nothing opened.
        assertTrue(asked("https://tickets.example/buy", gesture = false))
        assertTrue(asked("https://tickets.example/buy", redirect = true))
        assertTrue(asked("https://ads.example/frame", mainFrame = false))
        assertTrue(asked("intent://x#Intent;end"))
        assertEquals(2, opened.size)
        // What the web view loads: a frame's document from another origin and a main page that is not the form's get nothing.
        assertNull(client.shouldInterceptRequest(web, request("https://festival.example/assets/form.js", mainFrame = false)))
        assertNull(client.shouldInterceptRequest(web, request("https://media.example/x.webp", mainFrame = false, accept = "image/webp,*/*")))
        val refused = client.shouldInterceptRequest(web, request("https://ads.example/frame", mainFrame = false, accept = "text/html,application/xhtml+xml"))!!
        assertEquals(403, refused.statusCode)
        assertEquals(0, refused.data.readBytes().size)
        compose.waitForIdle()
        sheet.assertExists()
        retry.assertDoesNotExist()
        assertEquals(403, client.shouldInterceptRequest(web, request("https://evil.test/collect"))!!.statusCode)
        compose.waitForIdle()
        retry.assertExists()
    }

    private val retry get() = compose.onNode(hasTestTag("form.retry") and hasAnyAncestor(isDialog()))

    private fun answer(status: Int) = android.webkit.WebResourceResponse("text/plain", "utf-8", status, "Status", emptyMap(), null)

    @Test
    fun aPageThatDoesNotLoadOffersToTryAgain() {
        val nav = shell()
        move { nav.push(Route.Form(form.id)) }
        val web = lastWebView()
        val client = shadowOf(web).webViewClient
        retry.assertDoesNotExist()
        // While the page is on its way the web view under the ring is not TalkBack's.
        assertEquals(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, web.importantForAccessibility)
        // A picture of the page that fails is not the page failing.
        compose.runOnUiThread { client.onReceivedHttpError(web, request("https://festival.example/logo.png", mainFrame = false), answer(503)) }
        compose.waitForIdle()
        retry.assertDoesNotExist()
        compose.runOnUiThread {
            client.onPageStarted(web, address, null)
            client.onReceivedHttpError(web, request(address), answer(503))
            // The web view ends an error's page as any page.
            client.onPageFinished(web, address)
        }
        compose.waitForIdle()
        compose.onNode(hasText("Something went wrong. Check your connection and try again.") and hasAnyAncestor(isDialog())).assertExists()
        retry.assert(hasText("Try again")).assert(hasClickAction())
        assertEquals(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, web.importantForAccessibility)
        // "Try again" loads the form's page again in the same web view.
        compose.runOnUiThread { web.loadUrl("about:blank") }
        retry.performClick()
        compose.waitForIdle()
        assertEquals(address, shadowOf(web).lastLoadedUrl)
        retry.assertDoesNotExist()
        compose.runOnUiThread {
            client.onPageStarted(web, address, null)
            client.onPageFinished(web, address)
        }
        compose.waitForIdle()
        retry.assertDoesNotExist()
        assertEquals(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, web.importantForAccessibility)
    }

    @Test
    fun aFormTheSiteDoesNotKnowReadsNotFound() {
        val nav = shell()
        move { nav.push(Route.Form(form.id)) }
        val web = lastWebView()
        val client = shadowOf(web).webViewClient
        for (status in listOf(404, 410)) {
            compose.runOnUiThread {
                client.onPageStarted(web, address, null)
                client.onReceivedHttpError(web, request(address), answer(status))
                client.onPageFinished(web, address)
            }
            compose.waitForIdle()
            compose.onNode(hasText("This page is no longer available.") and hasAnyAncestor(isDialog())).assertExists()
            compose.onNode(hasText("Something went wrong. Check your connection and try again.") and hasAnyAncestor(isDialog())).assertDoesNotExist()
            // The same address is asked for again: there is no other.
            compose.runOnUiThread { web.loadUrl("about:blank") }
            retry.performClick()
            compose.waitForIdle()
            assertEquals(address, shadowOf(web).lastLoadedUrl)
        }
    }

    @Test
    fun aRedirectElsewhereBeforeThePageHasDrawnIsAFailureAndOpensNothing() {
        val nav = shell()
        move { nav.push(Route.Form(form.id)) }
        val web = lastWebView()
        val client = shadowOf(web).webViewClient
        // The same page on another host of the event: followed.
        assertFalse(compose.runOnUiThread { client.shouldOverrideUrlLoading(web, request("https://www.festival.example/form/contact?source=app&theme=light", gesture = false, redirect = true)) })
        compose.waitForIdle()
        retry.assertDoesNotExist()
        // Anywhere else: not loaded, not opened in a browser, and the sheet says so.
        assertTrue(compose.runOnUiThread { client.shouldOverrideUrlLoading(web, request("https://login.example/sso", gesture = false, redirect = true)) })
        compose.waitForIdle()
        assertTrue(opened.isEmpty())
        retry.assertExists()
    }

    // ------------------------------------------------------------------ closing

    private val keep get() = compose.onNode(hasTestTag("form.discard.keep"))
    private val discard get() = compose.onNode(hasTestTag("form.discard.confirm"))

    /** The page's answer to the app's one question, which must be the fixed expression. */
    private fun WebView.saysDirty(dirty: Boolean) {
        val shadow = shadowOf(this)
        compose.waitForIdle()
        assertEquals("document.querySelector(\"[data-odeon-form-dirty]\") !== null", shadow.lastEvaluatedJavascript)
        compose.runOnUiThread { shadow.lastEvaluatedJavascriptCallback.onReceiveValue(dirty.toString()) }
        compose.waitForIdle()
    }

    @Test
    fun backClosesTheSheet() {
        val nav = shell()
        val under = nav.entry
        move { nav.push(Route.Form(form.id)) }
        sheet.assertExists()
        // No page shown yet: nothing to lose, nothing to ask.
        compose.runOnIdle { dialog().onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        sheet.assertDoesNotExist()
        assertEquals(under, nav.entry)
    }

    @Test
    fun anUntouchedFormClosesAtOnce() {
        val web = shown()
        closeButton.performClick()
        web.saysDirty(false)
        sheet.assertDoesNotExist()
        keep.assertDoesNotExist()
        // The web view went with the sheet.
        assertTrue(shadowOf(web).wasDestroyCalled())
    }

    @Test
    fun aFormWithAnswersAsksBeforeItClosesWhicheverWayOut() {
        val web = shown()
        val ways = listOf<() -> Unit>(
            { closeButton.performClick() },
            { compose.runOnIdle { dialog().onBackPressedDispatcher.onBackPressed() } },
            // A tap outside and a drag down ask the sheet's state whether it may hide.
            { compose.onNode(SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsActions.Dismiss) and hasAnyAncestor(isDialog())).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.Dismiss) },
        )
        for (way in ways) {
            way()
            web.saysDirty(true)
            compose.onNodeWithText("Discard your answers?").assertExists()
            compose.onNodeWithText("What you typed in this form will be lost.").assertExists()
            keep.assert(hasText("Keep editing")).performClick()
            compose.waitForIdle()
            keep.assertDoesNotExist()
            sheet.assertExists()
            assertFalse(shadowOf(web).wasDestroyCalled())
        }
        closeButton.performClick()
        web.saysDirty(true)
        discard.assert(hasText("Discard")).performClick()
        compose.waitForIdle()
        sheet.assertDoesNotExist()
        assertTrue(shadowOf(web).wasDestroyCalled())
    }

    // ------------------------------------------------------------------ the web view kept

    @Test
    fun theWebViewOutlivesTheActivityMadeAgainAndIsNotLoadedAgain() {
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        val first = android.view.ContextThemeWrapper(context, 0)
        val second = android.view.ContextThemeWrapper(context, 0)
        val webs = com.openodeon.app.ui.FormWebViews()
        val rules = FormPages.of(address)!!
        val held = webs.of(7, rules)
        val view = held.view(first)
        assertEquals(address, shadowOf(view).lastLoadedUrl)
        shadowOf(view).webViewClient.onPageFinished(view, address)
        assertEquals(FormPhase.Shown, held.phase)
        val parent = android.widget.FrameLayout(first).apply { addView(view) }
        // A new configuration: the sheet lets go of it, and the next Activity's sheet gets the same one.
        held.release(view, keep = true)
        assertNull(view.parent)
        assertEquals(0, parent.childCount)
        assertFalse(shadowOf(view).wasDestroyCalled())
        // Nothing of the Activity that ended is held on to.
        assertTrue((view.context as android.content.MutableContextWrapper).baseContext === context)
        view.loadUrl("about:blank")
        assertTrue(webs.of(7, rules) === held)
        assertTrue(held.view(second) === view)
        assertTrue((view.context as android.content.MutableContextWrapper).baseContext === second)
        // As it was: not loaded again, the page still shown.
        assertEquals("about:blank", shadowOf(view).lastLoadedUrl)
        assertEquals(FormPhase.Shown, held.phase)
        // Another sheet has its own, and a sheet whose page is another gets a new one.
        assertTrue(webs.of(8, rules) !== held)
        // Let go for good: destroyed, and a web view that was replaced is not ended by its old sheet.
        held.release(android.webkit.WebView(context), keep = false)
        assertFalse(shadowOf(view).wasDestroyCalled())
        held.release(view, keep = false)
        assertTrue(shadowOf(view).wasDestroyCalled())
        // The sheet closed.
        val other = webs.of(9, rules)
        val otherView = other.view(first)
        webs.close(9)
        assertTrue(shadowOf(otherView).wasDestroyCalled())
        assertNull(webs.peek(9))
    }

    @Test
    fun aFormGoneFromTheFeedSaysSoInItsSheet() {
        val nav = shell(env(feeds = setOf("forms")))
        move { nav.push(Route.Form(form.id)) }
        compose.onNode(hasText("This page is no longer available.") and hasAnyAncestor(isDialog())).assertExists()
        closeButton.performClick()
        compose.waitForIdle()
        sheet.assertDoesNotExist()
    }
}
