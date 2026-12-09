package com.openodeon.app.forms

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import com.openodeon.app.navigation.Destination

/**
 * Where a form's page is (CONTRACT.md, Forms). The website draws every form; the app opens the
 * form's page in a web view ([com.openodeon.app.ui.FormSheet]). The server says where the pages
 * are: the snapshot's `event.formsUrl`, already in the snapshot's language. Without it there is
 * no page: `form@1` draws nothing and a `form` link does not resolve.
 */
object FormAddress {
    /**
     * The page of the form [key]: `{formsUrl}/{key}?source=app&theme=light|dark`. `source=app`
     * leaves the page's own title and frame out and makes the post declare the app; `theme`
     * draws the page on a light or a dark ground, as the app is.
     */
    fun page(formsUrl: String, key: String, dark: Boolean): String =
        "$formsUrl/$key?source=app&theme=${if (dark) "dark" else "light"}"

    private val LOOPBACK = setOf("localhost", "127.0.0.1", "::1")

    /**
     * For debug builds only (the caller asks `BuildConfig.DEBUG`): a development server names its
     * website on `localhost`, which on an emulator is the emulator. The pages are then on the
     * host the app reaches the API at ([api]), on the website's own port.
     */
    fun onDevelopmentHost(formsUrl: String, api: HttpUrl?): String {
        val url = formsUrl.toHttpUrlOrNull() ?: return formsUrl
        if (api == null || url.host !in LOOPBACK || api.host in LOOPBACK) return formsUrl
        return url.newBuilder().host(api.host).build().toString()
    }
}

/** A request the web view of a form's page asks about, as `WebResourceRequest` says it. */
data class FormRequest(
    val url: String,
    val mainFrame: Boolean = true,
    /** The server sent the web view here from another address. */
    val redirect: Boolean = false,
    /** The person tapped for it. */
    val gesture: Boolean = false,
    /** The request's `Accept` header, which starts with `text/html` when a frame asks for its document. */
    val accept: String? = null,
)

/** What the web view of a form's page does with a navigation. */
sealed interface FormNavigation {
    /** The form's own page or its post: the web view goes there. */
    data object Stay : FormNavigation

    /** A link out of the form: opened as the app opens that kind of link, the web view stays. */
    data class Leave(val destination: Destination) : FormNavigation

    /** Not loaded and not opened: the web view stays on what it shows. */
    data object Drop : FormNavigation
}

/**
 * The rules of the web view that shows the form's page at [page], an address built by
 * [FormAddress.page]. They compare origins (scheme, host, and the port or the scheme's own) and
 * the path as it is written, percent-encoding and case included. An address with a user or a
 * password, or with a backslash before its query, is never any of these and is not opened
 * outside either.
 */
class FormPages private constructor(val page: String, private val at: Address) {
    /** The form's page: its origin and its path exactly, with any query and fragment (`sent=`, `error=` come back there). */
    fun isPage(url: String): Boolean = Address.of(url)?.let { it.sameOrigin(at) && it.path == at.path } == true

    /**
     * The address the page's form posts to: `{base}/_/forms/{id}` on the page's origin, nothing
     * after it, [id] a lowercase UUID. `base` is `/form/{eventId}` when the page is under an
     * event's id (a host that names no event), else empty; only the page's own shape is taken.
     */
    fun isPost(url: String): Boolean {
        val to = Address.of(url) ?: return false
        if (!to.sameOrigin(at) || !to.path.startsWith(at.postBase)) return false
        return UUID.matches(to.path.substring(at.postBase.length))
    }

    /**
     * The rules of the page once the site moved it to [url], the page on another host of the
     * event (where the site sends a host that is not the canonical one): `https`, and the page's
     * own path and query exactly. That origin is the page's from then on. Null when [url] is not
     * that.
     */
    fun movedTo(url: String): FormPages? =
        Address.of(url)?.takeIf { it.scheme == "https" && it.path == at.path && it.query == at.query }?.let { FormPages(page, it) }

    /** Whether [url] is on the page's origin. */
    fun isSameOrigin(url: String): Boolean = Address.of(url)?.sameOrigin(at) == true

    /**
     * Where a link out of the form leads: a web address in the app's browser, an email address
     * and a phone number in the person's apps. Null for anything else (`javascript:`, `intent:`,
     * `file:`…), which the app opens nothing for.
     */
    fun outside(url: String): Destination? {
        val scheme = url.substringBefore(':', "").lowercase()
        val rest = url.substringAfter(':', "").substringBefore('?')
        return when (scheme) {
            "http", "https" -> Destination.Web(url).takeIf { Address.of(url) != null }
            "mailto" -> Destination.Email(rest).takeIf { rest.isNotBlank() }
            "tel" -> Destination.Phone(rest).takeIf { rest.isNotBlank() }
            else -> null
        }
    }

    /** An http(s) address taken apart: the origin as the network sees it, the path and the query as written. */
    private class Address(val scheme: String, val host: String, val port: Int, val path: String, val query: String?) {
        fun sameOrigin(other: Address) = scheme == other.scheme && host == other.host && port == other.port

        /** `/form/{eventId}/_/forms/` for a page under an event's id, else `/_/forms/`. */
        val postBase: String
            get() = (BY_EVENT.find(path)?.groupValues?.get(1) ?: "") + "/_/forms/"

        companion object {
            private val BY_EVENT = Regex("^(/form/$UUID_PATTERN)/")

            fun of(url: String): Address? {
                // The host in its network form (lowercase, punycode) and the port with the scheme's default.
                val parsed = url.toHttpUrlOrNull() ?: return null
                val rest = url.substringAfter("://", "")
                val authority = rest.takeWhile { it !in "/?#\\" }
                if (authority.isEmpty() || '@' in authority) return null
                val after = rest.drop(authority.length).substringBefore('#')
                val path = after.substringBefore('?')
                if ('\\' in path) return null
                return Address(parsed.scheme, parsed.host, parsed.port, path.ifEmpty { "/" }, if ('?' in after) after.substringAfter('?') else null)
            }
        }
    }

    companion object {
        private const val UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
        private val UUID = Regex(UUID_PATTERN)

        /** The rules for [page], or null when it is no http(s) address a web view may be sent to. */
        fun of(page: String): FormPages? = Address.of(page)?.let { FormPages(page, it) }
    }
}

/** Where the page of a form's web view stands. */
sealed interface FormPhase {
    /** The page is on its way: the web view has nothing to show yet. */
    data object Loading : FormPhase

    data object Shown : FormPhase

    /** The page, or a post, did not load. [missing]: the site knows no such form (`404`, `410`). */
    data class Failed(val missing: Boolean) : FormPhase
}

/**
 * One form's page in its web view: what the web view may load, where a navigation goes and
 * where the page stands, from what the web view reports. [onPhase] is told each change of
 * [phase], on the thread that brought it (the web view asks [loads] off the main thread).
 *
 * In a main frame, in this order:
 *
 * 1. the form's page ([FormPages.isPage]) and its post ([FormPages.isPost]) load;
 * 2. until the page has drawn after [begin]: a redirect of the server to the same page on
 *    another host ([FormPages.movedTo]) is followed, and that host is the page's from then on;
 *    any other navigation is refused and the page has failed (never a ring that turns for ever);
 * 3. once the page has drawn: a link the person tapped, that no server redirected, is opened
 *    outside ([FormPages.outside]); anything else is dropped (a script or a redirect opens
 *    nothing in the app).
 *
 * A frame inside the page loads its own origin only, and never opens anything in the app.
 *
 * `shouldOverrideUrlLoading` ([navigation]) is not asked about a form's POST. What keeps a post on
 * the page's origin is the site's policy (`form-action 'self'`), and [loads], which the web view
 * asks for every request, posts and each step of a redirect included, refuses a main frame any
 * address that is not 1 or 2.
 */
class FormLoad(private val first: FormPages, private val onPhase: (FormPhase) -> Unit = {}) {
    private var rules = first

    /** The page has drawn since [begin]. */
    private var drawn = false

    var phase: FormPhase = FormPhase.Loading
        private set

    /** The address [begin] loads. */
    val page: String get() = first.page

    /** The web view is about to load [page]: when the sheet opens, and from "Try again". */
    @Synchronized
    fun begin() {
        rules = first
        drawn = false
        set(FormPhase.Loading)
    }

    /** What `shouldOverrideUrlLoading` does with [request]. */
    @Synchronized
    fun navigation(request: FormRequest): FormNavigation {
        val url = request.url
        if (!request.mainFrame) return if (rules.isSameOrigin(url)) FormNavigation.Stay else FormNavigation.Drop
        if (rules.isPage(url) || rules.isPost(url)) return FormNavigation.Stay
        if (!drawn) {
            val moved = if (request.redirect) rules.movedTo(url) else null
            if (moved != null) {
                rules = moved
                return FormNavigation.Stay
            }
            fail(missing = false)
            return FormNavigation.Drop
        }
        if (!request.gesture || request.redirect) return FormNavigation.Drop
        return rules.outside(url)?.let { FormNavigation.Leave(it) } ?: FormNavigation.Drop
    }

    /**
     * Whether the web view loads [request] (`shouldInterceptRequest`). Only http(s) is asked
     * about: the web view's settings close `file:` and `content:`.
     */
    @Synchronized
    fun loads(request: FormRequest): Boolean {
        val url = request.url
        val scheme = url.substringBefore(':', "").lowercase()
        if (scheme != "http" && scheme != "https") return true
        if (request.mainFrame) {
            if (rules.isPage(url) || rules.isPost(url)) return true
            val moved = if (!drawn) rules.movedTo(url) else null
            if (moved != null) {
                rules = moved
                return true
            }
            fail(missing = false)
            return false
        }
        // A frame's document on another origin. A picture, a font or a script of the page is not one.
        return rules.isSameOrigin(url) || request.accept?.trimStart()?.startsWith("text/html", ignoreCase = true) != true
    }

    /**
     * The main page has drawn, or ended. After a failure it is the end of what failed (the web
     * view ends an error's page as any page): the failure stays until [begin].
     */
    @Synchronized
    fun shown() {
        if (phase is FormPhase.Failed) return
        drawn = true
        set(FormPhase.Shown)
    }

    /** A request failed: no network, or the server's [status]. Only the main page's failing is the page failing. */
    @Synchronized
    fun error(mainFrame: Boolean, status: Int? = null) {
        if (mainFrame) fail(missing = status == 404 || status == 410)
    }

    /** The web view's renderer died. */
    @Synchronized
    fun gone() = fail(missing = false)

    /** The first failure is the one shown. */
    private fun fail(missing: Boolean) {
        if (phase !is FormPhase.Failed) set(FormPhase.Failed(missing))
    }

    private fun set(to: FormPhase) {
        if (phase == to) return
        phase = to
        onPhase(to)
    }
}
