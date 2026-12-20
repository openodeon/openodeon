package com.openodeon.app

import android.app.Application
import android.webkit.WebView
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.JsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.forms.FormNavigation
import com.openodeon.app.forms.FormPages
import com.openodeon.app.forms.FormLoad
import com.openodeon.app.forms.FormPhase
import com.openodeon.app.forms.FormRequest
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Route
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.update.KillSwitches
import com.openodeon.generated.FormBlock
import com.openodeon.generated.FormProps
import com.openodeon.generated.FormUpsert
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

    // ------------------------------------------------------------------ the web view's rules

    private val post = "f0a00000-0000-4000-8000-000000000001"
    private val page = "https://festival.example/fr/form/contact?source=app&theme=dark"
    private val rules = FormPages.of(page)!!
    private val byEvent = FormPages.of("https://sites.example/form/${event.id}/fr/contact?source=app&theme=dark")!!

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
    fun theWebViewsClientNeverGoesOnPastACertificateTheSystemDoesNotTrust() {
        // Not overridden: the web view's own answer to `onReceivedSslError` is to cancel the load.
        assertTrue(com.openodeon.app.ui.FormWebClient::class.java.declaredMethods.none { it.name == "onReceivedSslError" })
    }

    // ------------------------------------------------------------------ links, feeds, routes

    // ------------------------------------------------------------------ on screen

    private val opened = mutableListOf<Destination>()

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

    private val retry get() = compose.onNode(hasTestTag("form.retry") and hasAnyAncestor(isDialog()))

    private fun answer(status: Int) = android.webkit.WebResourceResponse("text/plain", "utf-8", status, "Status", emptyMap(), null)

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
}
