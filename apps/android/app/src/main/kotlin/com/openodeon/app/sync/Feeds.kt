package com.openodeon.app.sync

import com.openodeon.generated.Block
import com.openodeon.generated.CollectionBlock
import com.openodeon.generated.DataQuery
import com.openodeon.generated.FaqBlock
import com.openodeon.generated.LayoutSnapshot
import com.openodeon.generated.LineupBlock
import com.openodeon.generated.MapBlock
import com.openodeon.generated.NewsBlock
import com.openodeon.generated.OpenodeonJson
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import com.openodeon.generated.PlacesBlock
import com.openodeon.generated.QuerySource
import com.openodeon.generated.ScheduleBlock
import com.openodeon.generated.SponsorsBlock

/**
 * The feeds' names and where each is found. Which feeds a snapshot needs, and in what order a
 * round reads them, is the core's `neededFeeds`.
 */
object Feeds {
    const val SESSIONS = "sessions"
    const val ACTIVITIES = "activities"
    const val ACTIVITY_TYPES = "activity-types"
    const val PARTICIPANTS = "participants"
    const val PLACES = "places"
    const val MAP_FEATURES = "map-features"
    const val FORMS = "forms"
    const val PROMOS = "promos"

    /** The edition's public ticket types: what `tickets@1`'s `sale` style lists. */
    const val TICKET_TYPES = "ticket-types"

    /** The event's custom collections: each one's `key`, `name` and `jsonSchema`. */
    const val COLLECTIONS = "collections"

    /** The prefix of a custom collection's feed, `collection:<key>`. */
    const val CUSTOM_PREFIX = "collection:"

    /** True when a screen of the snapshot draws a map: a `map@1` block or a places map. */
    fun drawsMaps(snapshot: LayoutSnapshot?): Boolean {
        fun draws(block: Block): Boolean = block is MapBlock || (block is PlacesBlock && block.variant == "map")
        return snapshot?.screens.orEmpty().any { s -> s.blocks.any(::draws) }
    }

    /** The custom collections the features of a `map-features` page stand for (`target.entity`). */
    fun mapTargets(page: ByteArray): Set<String> = runCatching {
        val root = OpenodeonJson.parseToJsonElement(page.decodeToString()).jsonObject
        root["upserts"]?.jsonArray.orEmpty().mapNotNull { u ->
            val entity = (u.jsonObject["target"] as? JsonObject)?.get("entity")?.jsonPrimitive?.contentOrNull
            entity?.takeIf { it.startsWith(CUSTOM_PREFIX) && it.length > CUSTOM_PREFIX.length }
        }.toSet()
    }.getOrDefault(emptySet())

    /** The feed a query reads: `collection:<key>` for a custom collection, null for one apps do not sync. */
    fun feedOf(query: DataQuery): String? = when (query.source) {
        QuerySource.Custom -> query.collection?.takeIf { it.isNotBlank() }?.let { CUSTOM_PREFIX + it }
        QuerySource.Pages, is QuerySource.Unknown -> null
        else -> query.source.wire
    }

    fun queryOf(block: Block): DataQuery? = when (block) {
        is ScheduleBlock -> block.props.query
        is LineupBlock -> block.props.query
        is PlacesBlock -> block.props.query
        is NewsBlock -> block.props.query
        is FaqBlock -> block.props.query
        is SponsorsBlock -> block.props.query
        is CollectionBlock -> block.props.query
        else -> null
    }

    /** The URL path of a feed below `/v1/`: a custom collection's lives under `feeds/collections/`. */
    fun path(feed: String): String =
        if (feed.startsWith("collection:")) "feeds/collections/${feed.removePrefix("collection:")}" else "feeds/$feed"

    /** A feed's file in the bundle; a colon is no character for an asset name. */
    fun fileName(feed: String): String = feed.replace(':', '-') + ".json"
}
