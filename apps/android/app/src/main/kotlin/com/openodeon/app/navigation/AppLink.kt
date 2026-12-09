package com.openodeon.app.navigation

import android.net.Uri
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonObject
import com.openodeon.app.BuildConfig
import com.openodeon.app.content.ContentSource
import com.openodeon.app.content.Lookups
import com.openodeon.generated.LayoutSnapshot
import com.openodeon.core.AppLinkTarget
import com.openodeon.core.LinkBuild
import com.openodeon.core.LinkClaimKind
import com.openodeon.core.PushLinkTarget
import com.openodeon.core.appLinkOfAddress
import com.openodeon.core.appLinkOfClaimedTarget
import com.openodeon.core.appLinkOfSchemeTarget
import com.openodeon.core.appLinkOfWebTarget
import com.openodeon.core.appLinkTargetText
import com.openodeon.core.isAppLinkId
import com.openodeon.core.pushLink

/**
 * Where a notification or a deep link leads. Built from a notification's `odeon.link`,
 * a `<scheme>://…` address (the tenant's URL scheme), an app link on one of the tenant's
 * link hosts or the Play install referrer, then checked against what the app holds
 * ([AppLinks.resolve]) before anything opens.
 */
sealed interface AppLink {
    /** An item, a web address, an email address or a phone number. */
    data class To(val destination: Destination) : AppLink

    /** A screen of the app document: its tab when it is one, else pushed. */
    data class Screen(val screenId: String) : AppLink

    /** A page of the event's website. */
    data class Page(val pageId: String) : AppLink

    data object Settings : AppLink

    /**
     * A buyer's link (G3): `order/<orderToken>` claims an order, `ticket/<ticketToken>` one ticket
     * ([com.openodeon.app.tickets.MyTickets.claim]). Its [token] is a secret: never logged, never
     * shown, never sent anywhere but in the claim's body ([toString] leaves it out).
     */
    class Claim(val kind: ClaimKind, val token: String) : AppLink {
        override fun equals(other: Any?) = other is Claim && other.kind == kind && other.token == token

        override fun hashCode() = kind.hashCode() * 31 + token.hashCode()

        override fun toString() = "Claim($kind)"
    }

    /** `order/…` or `ticket/…` whose token is not one: the app says the link is not valid instead of opening its home. */
    data class BadClaim(val kind: ClaimKind) : AppLink
}

enum class ClaimKind { Order, Ticket }

/**
 * The addresses this build answers (tenant.gradle): the URL [scheme], and the https [hosts] (the
 * canonical one first) with the [path] app links live under (`/app`, or `/app/<eventId>` on an
 * install without platform hostnames). Empty: none.
 *
 * [home] is the app link to the app's home that a draft gives (the snapshot's `event.appLinkUrl`):
 * openodeon Go, which claims no host, shares items on it. It opens the event's app, never Go, and
 * no address is read against it.
 */
data class LinkConfig(val scheme: String = "", val hosts: List<String> = emptyList(), val path: String = "", val home: String = "") {
    /**
     * What items are shared with: this build's hosts, else [appLinkUrl] when it is a web address
     * with a path and nothing after it (`https://fest.example/app`, `{api}/app/<eventId>`).
     */
    fun sharing(appLinkUrl: String?): LinkConfig {
        if (hosts.isNotEmpty() || appLinkUrl == null) return this
        val uri = runCatching { java.net.URI(appLinkUrl) }.getOrNull() ?: return this
        val web = uri.scheme?.lowercase() in setOf("https", "http") && !uri.host.isNullOrEmpty() && uri.rawUserInfo == null &&
            uri.rawQuery == null && uri.rawFragment == null
        val path = uri.rawPath.orEmpty()
        return if (web && path.startsWith("/") && !path.endsWith("/")) copy(home = appLinkUrl) else this
    }

    companion object {
        val build = LinkConfig(BuildConfig.URL_SCHEME, BuildConfig.LINK_HOSTS.toList(), BuildConfig.LINK_PATH)
    }
}

object AppLinks {
    /**
     * A notification's `link`: a `LinkTarget` without its label, or `{ kind: "screen", screenId }`.
     * Anything else (an unknown kind or entity, a missing id) is null: the Rust core's `pushLink`,
     * the reading iOS follows.
     */
    fun fromPush(link: JsonObject?): AppLink? = when (val target = link?.let { pushLink(it.toString()) }) {
        null -> null
        is PushLinkTarget.Entity -> entity(target.entity, target.id)
        is PushLinkTarget.Screen -> AppLink.Screen(target.id)
        is PushLinkTarget.Page -> AppLink.Page(target.id)
        is PushLinkTarget.Url -> AppLink.To(Destination.Web(target.url))
        is PushLinkTarget.Email -> AppLink.To(Destination.Email(target.email))
        is PushLinkTarget.Phone -> AppLink.To(Destination.Phone(target.phone))
    }

    /** An intent's address in either form, [fromAddress]. */
    fun fromUri(uri: Uri?, config: LinkConfig): AppLink? = fromAddress(uri?.toString(), config)

    // Where an address leads is the Rust core's reading (`appLinkOfAddress` and its kin;
    // CONTRACT.md, "App links"), the one iOS follows. A target is `session/<id>`, `activity/<id>`,
    // `participant/<id>`, `place/<id>`, `article/<id>`, `screen/<id>`, `collection/<key>/<id>`,
    // `map[/<mapId>][?feature=<id>]`, a buyer's `order/<token>` and `ticket/<token>`
    // ([AppLink.Claim], or [AppLink.BadClaim] for a token that is not one) and, in the scheme
    // only, `settings`.

    private fun build(config: LinkConfig) = LinkBuild(config.scheme.takeIf { it.isNotBlank() }, config.hosts, config.path)

    /** The app's link for what the core read; null for the app's home, which opens nothing. */
    private fun of(target: AppLinkTarget): AppLink? = when (target) {
        AppLinkTarget.Home -> null
        AppLinkTarget.Settings -> AppLink.Settings
        is AppLinkTarget.Entity -> entity(target.entity, target.id)
        is AppLinkTarget.Screen -> AppLink.Screen(target.id)
        is AppLinkTarget.Collection -> AppLink.To(Destination.CollectionItem(target.key, target.id))
        is AppLinkTarget.Map -> AppLink.To(Destination.EventMap(target.mapId, target.feature))
        is AppLinkTarget.Claim -> AppLink.Claim(claimKind(target.kind), target.token)
        is AppLinkTarget.BadClaim -> AppLink.BadClaim(claimKind(target.kind))
    }

    private fun claimKind(kind: LinkClaimKind) = when (kind) {
        LinkClaimKind.ORDER -> ClaimKind.Order
        LinkClaimKind.TICKET -> ClaimKind.Ticket
    }

    /**
     * A deep link in the tenant's URL scheme, `<scheme>://<target>`, which refuses what the
     * grammar does not allow, or an app link, `https://<link host><linkPath>/<target>`, which
     * opens the closest parent it reads. An app link that opens the home ([isHome]), another
     * scheme, host or path is null.
     */
    fun fromAddress(address: String?, config: LinkConfig): AppLink? =
        address?.let { appLinkOfAddress(it, build(config)) }?.let(::of)

    /**
     * Whether [address] is an app link that opens the app's home: `https://<link host><linkPath>`,
     * or a target under it this build reads nothing of.
     */
    fun isHome(address: String?, config: LinkConfig): Boolean =
        address != null && appLinkOfAddress(address, build(config)) == AppLinkTarget.Home

    /**
     * An app link's target, what follows its path: the target, else its closest parent the
     * grammar allows (`session/<id>/<more>` is the session), else null, the home.
     */
    fun fromWebTarget(target: String): AppLink? = of(appLinkOfWebTarget(target))

    /** A target as the scheme reads it, what follows `<scheme>://`; null for what the grammar refuses. */
    fun fromTarget(target: String): AppLink? = appLinkOfSchemeTarget(target)?.let(::of)

    /**
     * The link an install from Google Play carries: the install referrer's `odeon_link`
     * pair, its value a percent-encoded target, among any pairs Google adds. Read as an app link's
     * target; none, a malformed one or a buyer's link, which the server never puts there
     * (CONTRACT.md, App links), is null.
     */
    fun fromReferrer(referrer: String?): AppLink? {
        referrer ?: return null
        val value = referrer.split('&').firstOrNull { it.substringBefore('=') == "odeon_link" }
            ?.substringAfter('=', "")?.takeIf { it.isNotEmpty() } ?: return null
        return decode(value)?.let(::appLinkOfClaimedTarget)?.let(::of)
    }

    /**
     * The address [fromAddress] reads back as the map [mapId] on [featureId]: the app link on the
     * first link host or the draft's address, else the scheme's; null with none.
     */
    fun mapUri(config: LinkConfig, mapId: String?, featureId: String?): String? {
        val target = appLinkTargetText(AppLinkTarget.Map(mapId, featureId)) ?: return null
        return webUri(config, target) ?: config.scheme.takeIf { it.isNotBlank() }?.let { "$it://$target" }
    }

    /**
     * The app link to [destination] for a share, on the first link host, else on the draft's
     * address ([LinkConfig.home]); null without either or for another kind.
     */
    fun webUri(config: LinkConfig, destination: Destination): String? {
        val target = when (destination) {
            is Destination.Session -> AppLinkTarget.Entity("session", destination.id)
            is Destination.Activity -> AppLinkTarget.Entity("activity", destination.id)
            is Destination.Participant -> AppLinkTarget.Entity("participant", destination.id)
            is Destination.Place -> AppLinkTarget.Entity("place", destination.id)
            is Destination.Article -> AppLinkTarget.Entity("article", destination.id)
            is Destination.CollectionItem -> AppLinkTarget.Collection(destination.key, destination.id)
            else -> return null
        }
        return appLinkTargetText(target)?.let { webUri(config, it) }
    }

    /** [target], written as the Rust core writes it (`appLinkTargetText`, the server's form too), under the build's link host or the draft's address. */
    private fun webUri(config: LinkConfig, target: String): String? {
        val host = config.hosts.firstOrNull()?.takeIf { config.path.isNotEmpty() }
            ?: return config.home.takeIf { it.isNotEmpty() }?.let { "$it/$target" }
        return "https://$host${config.path}/$target"
    }

    /** Percent-decoding as UTF-8 (`+` stays `+`); null for a malformed escape or invalid UTF-8. */
    private fun decode(s: String): String? {
        if ('%' !in s) return s
        val out = java.io.ByteArrayOutputStream()
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '%') {
                if (i + 3 > s.length) return null
                val hex = s.substring(i + 1, i + 3).takeIf { h -> h.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' } }?.toInt(16) ?: return null
                out.write(hex)
                i += 3
            } else {
                out.write(c.toString().encodeToByteArray())
                i++
            }
        }
        val bytes = out.toByteArray()
        return runCatching {
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
                .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
                .decode(java.nio.ByteBuffer.wrap(bytes)).toString()
        }.getOrNull()
    }

    private fun entity(kind: String?, id: String?): AppLink? {
        if (id == null || !isAppLinkId(id)) return null
        val d = when (kind) {
            "session" -> Destination.Session(id)
            "activity" -> Destination.Activity(id)
            "participant" -> Destination.Participant(id)
            "place" -> Destination.Place(id)
            "article" -> Destination.Article(id)
            else -> return null
        }
        return AppLink.To(d)
    }

    /**
     * [link] if what it names is there: an item in its feed, a screen in the snapshot, a website
     * page with an address. Else null: a link whose target was removed opens nothing. Reads the
     * store; call it off the main thread.
     */
    fun resolve(link: AppLink, snapshot: LayoutSnapshot?, content: ContentSource, lookups: Lookups, pageUrl: (String) -> String? = { snapshot?.event?.pageUrls?.get(it) }): AppLink? =
        when (link) {
            AppLink.Settings, is AppLink.Claim, is AppLink.BadClaim -> link
            is AppLink.Screen -> link.takeIf { snapshot?.screens.orEmpty().any { it.id == link.screenId } }
            is AppLink.Page -> pageUrl(link.pageId)?.takeIf(Links::isWeb)?.let { AppLink.To(Destination.Web(it)) }
            is AppLink.To -> when (val d = link.destination) {
                // In the snapshot's edition, or in another one it lists.
                is Destination.Session -> link.takeIf { content.locate("sessions", d.id) != null }
                is Destination.Activity -> link.takeIf { lookups.activities.containsKey(d.id) || content.locate("activities", d.id) != null }
                is Destination.Article -> link.takeIf { content.locate("articles", d.id) != null }
                is Destination.Participant -> link.takeIf { lookups.participants.containsKey(d.id) || content.locate("participants", d.id) != null }
                is Destination.Place -> link.takeIf { lookups.places.containsKey(d.id) || content.locate("places", d.id) != null }
                is Destination.Partner -> link.takeIf { content.locate("partners", d.id) != null }
                is Destination.CollectionItem -> link.takeIf { content.items(d.feed, listOf(d.id)).isNotEmpty() }
                is Destination.Web -> link.takeIf { Links.isWeb(d.url) }
                else -> link
            }
        }

    /**
     * Opens a resolved link: items and settings in the current tab, screens by [Navigator.openScreen], the rest outside.
     * A buyer's link opens My tickets; the claim itself is [com.openodeon.app.tickets.MyTickets]'.
     */
    fun open(link: AppLink, navigator: Navigator, outside: (Destination) -> Unit) {
        when (link) {
            AppLink.Settings -> navigator.push(Route.Settings)
            is AppLink.Claim, is AppLink.BadClaim -> navigator.showMyTickets()
            is AppLink.Screen -> navigator.openScreen(link.screenId)
            is AppLink.Page -> Unit
            is AppLink.To -> Route.of(link.destination)?.let(navigator::push) ?: outside(link.destination)
        }
    }
}

/**
 * The link of the notification tap or deep link that started or resumed the Activity, held until
 * the shell can open it (content loaded, navigator built). Once the person has tapped a link (an
 * app link to the home included, [received]), the install referrer's link is never offered.
 */
class PendingLinks {
    private val _link = MutableStateFlow<AppLink?>(null)
    val link: StateFlow<AppLink?> = _link.asStateFlow()
    private var tapped = false

    /** A link the person tapped; null offers nothing. */
    @Synchronized
    fun offer(link: AppLink?) {
        if (link == null) return
        tapped = true
        _link.value = link
    }

    /** The person tapped a link that leads nowhere in the app: the app link to its home. */
    @Synchronized
    fun received() {
        tapped = true
    }

    /** The install referrer's link, unless the person tapped one in this process. */
    @Synchronized
    fun offerFromInstall(link: AppLink): Boolean {
        if (tapped) return false
        _link.value = link
        return true
    }

    /** Takes [link] if it is still the pending one. */
    fun consume(link: AppLink) {
        _link.compareAndSet(link, null)
    }
}
