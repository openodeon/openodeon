package com.openodeon.app.navigation

import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.sync.Feeds
import com.openodeon.generated.FormBlock
import com.openodeon.generated.LinkTarget
import com.openodeon.generated.LinkTargetEntity
import com.openodeon.generated.LinkTargetKind
import com.openodeon.generated.SessionUpsert
import java.net.URI

/** Where a tap leads: a screen of the app, or something outside it. */
sealed interface Destination {
    data class Session(val id: String) : Destination

    data class Activity(val id: String) : Destination

    data class Participant(val id: String) : Destination

    data class Place(val id: String) : Destination

    data class Article(val id: String) : Destination

    data class Partner(val id: String) : Destination

    /** An item of the custom collection [key], in the feed `collection:<key>`. */
    data class CollectionItem(val key: String, val id: String) : Destination {
        val feed: String get() = Feeds.CUSTOM_PREFIX + key

        companion object {
            private val KEY = Regex("[a-z0-9]+(-[a-z0-9]+)*")

            /** A collection's key as the server allows it: a slug. */
            fun isKey(key: String) = KEY.matches(key)

            /** The item [id] of the feed [feed] (`collection:<key>`); null for another feed or key. */
            fun of(feed: String, id: String): CollectionItem? =
                feed.takeIf { it.startsWith(Feeds.CUSTOM_PREFIX) }?.removePrefix(Feeds.CUSTOM_PREFIX)?.takeIf { isKey(it) && id.isNotBlank() }?.let { CollectionItem(it, id) }
        }
    }

    /** A screen of the app document, by id. */
    data class Screen(val id: String) : Destination

    /** A form of the `forms` feed: its page on the event's website, in a sheet. */
    data class Form(val id: String) : Destination

    /** A web address, opened in a Custom Tab. */
    data class Web(val url: String) : Destination

    data class Email(val address: String) : Destination

    data class Phone(val number: String) : Destination

    /** A place on a map app (`geo:`), from coordinates. */
    data class Map(val latitude: Double, val longitude: Double, val label: String) : Destination

    /**
     * The event's map screen: the map [mapId] (null: the edition's map), on the feature
     * [featureId] (a map feature's id, or `place:<placeId>`) when given.
     */
    data class EventMap(val mapId: String? = null, val featureId: String? = null) : Destination

    companion object {
        /**
         * The screen a session's row opens: its participant's when theirs stands for it
         * ([standIn]), else its own; none for a session that names nothing but its label.
         */
        fun opening(session: SessionUpsert): Destination? = when {
            session.activityIds.isNullOrEmpty() && session.participants.isNullOrEmpty() -> null
            else -> standIn(session)?.let(::Participant) ?: Session(session.id)
        }

        /**
         * The participant whose screen stands for [session]'s: its one headliner, when the session
         * names nothing else (no activity, no other participant, no label) and has no link of its
         * own. Their screen lists the session with its time, its place and its favorite button.
         */
        fun standIn(session: SessionUpsert): String? =
            session.participants?.singleOrNull()?.participantId
                ?.takeIf { session.activityIds.isNullOrEmpty() && session.label.isNullOrBlank() && session.links.isNullOrEmpty() }
    }
}

/** A link that resolves: what it shows and where it leads. */
data class ResolvedLink(val label: String, val destination: Destination)

/**
 * `LinkTarget` in the app. A link resolves when it is rendered; one that does not renders
 * nothing (CONTRACT.md, Blocks):
 *
 * - `screen`: the screen is in the app ([BlockEnv.screens]). Without a label the link shows the
 *   screen's title.
 * - `entity`: the item is in its feed. Without a label the link shows the item's name. Sessions and
 *   articles are looked up by [titleOf], the other kinds in the lookups.
 * - `url`, `email`, `phone`: always, when the address is there.
 * - `page`: never. A block of the app does not lead to a page of the website.
 * - `form`: the form is in the `forms` feed, the snapshot says where the forms' pages are
 *   ([BlockEnv.formsUrl]) and `block:form@1` is not switched off. Without a label the link shows
 *   what [formTitle] answers: the form's title, else the event's name.
 */
object Links {
    fun resolve(
        link: LinkTarget?,
        env: BlockEnv,
        titleOf: (LinkTargetEntity, String) -> String? = { _, _ -> null },
        formTitle: (String) -> String? = { null },
    ): ResolvedLink? {
        link ?: return null
        val label = link.label?.takeIf { it.isNotBlank() }
        return when (link.kind) {
            LinkTargetKind.Url -> link.url?.takeIf { isWeb(it) }?.let { ResolvedLink(label ?: host(it), Destination.Web(it)) }
            LinkTargetKind.Email -> link.email?.takeIf { it.isNotBlank() }?.let { ResolvedLink(label ?: it, Destination.Email(it)) }
            LinkTargetKind.Phone -> link.phone?.takeIf { it.isNotBlank() }?.let { ResolvedLink(label ?: it, Destination.Phone(it)) }
            LinkTargetKind.Screen -> link.screenId?.let { id -> env.screens[id]?.let { ResolvedLink(label ?: it, Destination.Screen(id)) } }
            LinkTargetKind.Form -> link.formId?.takeUnless { env.formsUrl == null || env.killSwitches.isBlockOff(FormBlock.TYPE) }
                ?.let { id -> formTitle(id)?.let { ResolvedLink(label ?: it, Destination.Form(id)) } }
            LinkTargetKind.Entity -> {
                val id = link.id ?: return null
                val entity = link.entity ?: return null
                // In the edition being rendered, else in the others the app holds.
                val title: String? = when (entity) {
                    LinkTargetEntity.Participant -> env.everywhere { it.lookups.participants[id] }?.name
                    LinkTargetEntity.Place -> env.everywhere { it.lookups.places[id] }?.name
                    LinkTargetEntity.Activity -> env.everywhere { it.lookups.activities[id] }?.title
                    else -> titleOf(entity, id)
                }
                val destination = when (entity) {
                    LinkTargetEntity.Participant -> Destination.Participant(id)
                    LinkTargetEntity.Place -> Destination.Place(id)
                    LinkTargetEntity.Session -> Destination.Session(id)
                    LinkTargetEntity.Activity -> Destination.Activity(id)
                    LinkTargetEntity.Article -> Destination.Article(id)
                    is LinkTargetEntity.Unknown -> return null
                }
                title?.let { ResolvedLink(label ?: it, destination) }
            }
            else -> null
        }
    }

    /**
     * A markdown link destination: `participant:<id>`, `place:<id>`, `article:<id>`,
     * `session:<id>`, `activity:<id>`, `page:<id>` (its address in [pageUrls], the snapshot's `event.pageUrls`),
     * `https:`, `mailto:`, `tel:`. Anything else (a site path, a page without an address) leads
     * nowhere in the app.
     */
    fun markdown(destination: String, pageUrls: Map<String, String>? = null): Destination? {
        val d = destination.trim()
        val scheme = d.substringBefore(':', "").lowercase()
        val rest = d.substringAfter(':', "")
        return when (scheme) {
            "participant" -> Destination.Participant(rest)
            "place" -> Destination.Place(rest)
            "article" -> Destination.Article(rest)
            "session" -> Destination.Session(rest)
            "activity" -> Destination.Activity(rest)
            "page" -> pageUrls?.get(rest)?.takeIf { isWeb(it) }?.let(Destination::Web)
            "http", "https" -> Destination.Web(d)
            "mailto" -> Destination.Email(rest)
            "tel" -> Destination.Phone(rest)
            else -> null
        }
    }

    fun isWeb(url: String) = url.startsWith("https://", ignoreCase = true) || url.startsWith("http://", ignoreCase = true)

    fun host(url: String): String = runCatching { URI(url).host }.getOrNull()?.removePrefix("www.") ?: url
}
