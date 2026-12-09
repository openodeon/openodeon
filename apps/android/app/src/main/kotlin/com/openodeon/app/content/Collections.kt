package com.openodeon.app.content

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import com.openodeon.app.sync.Feeds
import com.openodeon.core.CollectionField
import com.openodeon.core.CollectionFieldValue
import com.openodeon.core.CollectionItemPresentation
import com.openodeon.core.CollectionScalarValue
import com.openodeon.core.presentCollectionItem
import com.openodeon.generated.CustomCollectionUpsert
import com.openodeon.generated.DataQuery
import java.time.Instant

/**
 * A custom item as the app shows it: the core's presentation of the item under its
 * collection's schema, and the names of the items its `ref` fields point at, by [refKey], for the
 * ones the store holds.
 */
@Immutable
data class CollectionCard(
    val id: String,
    /** The item's feed, `collection:<key>`. */
    val feed: String,
    val presentation: CollectionItemPresentation,
    val names: Map<String, String> = emptyMap(),
)

/**
 * A custom item's screen: its card, and its collection's name from the `collections` feed (null
 * without a stored definition), which titles an item that has no title.
 */
@Immutable
data class CollectionItemData(val card: CollectionCard, val collectionName: String?) {
    val title: String get() = card.presentation.title.ifBlank { collectionName.orEmpty() }
}

/**
 * Custom items read for display: the items of a `custom` query or of a feed by id, each presented
 * by the core's `presentCollectionItem` with its collection's `jsonSchema` from the `collections`
 * feed (found by the item's `collectionId`). Without a stored definition an item is presented
 * under an empty schema: named by its `name`, else its `title`, with no fields. Every function
 * reads the store, so call them off the main thread.
 */
object CollectionItems {
    /** The key of a ref in [CollectionCard.names]: `<target>:<id>`. */
    fun refKey(target: String, id: String) = "$target:$id"

    /** The cards of a `collection@1` block's query (a `custom` source), in the query's order. */
    fun cards(content: ContentSource, query: DataQuery, now: Instant): List<CollectionCard> {
        val feed = Feeds.feedOf(query)?.takeIf { it.startsWith(Feeds.CUSTOM_PREFIX) } ?: return emptyList()
        return present(content, feed, content.query(query, now))
    }

    /** The cards of the items [ids] of [feed] (`collection:<key>`), in the order of [ids]; missing ones left out. */
    fun cards(content: ContentSource, feed: String, ids: List<String>): List<CollectionCard> =
        if (ids.isEmpty()) emptyList() else present(content, feed, content.items(feed, ids))

    /** The item [id] of the custom collection [key] for its screen; null when the store does not hold it. */
    fun item(content: ContentSource, key: String, id: String): CollectionItemData? {
        val feed = Feeds.CUSTOM_PREFIX + key
        val item = content.items(feed, listOf(id)).firstOrNull() ?: return null
        val card = present(content, feed, listOf(item)).firstOrNull() ?: return null
        val name = item.string("collectionId")?.let { c -> definitions(content, listOf(c))[c]?.name?.takeIf { it.isNotBlank() } }
        return CollectionItemData(card, name)
    }

    /** The cards of feed items of [feed]. */
    fun present(content: ContentSource, feed: String, items: List<JsonElement>): List<CollectionCard> {
        if (items.isEmpty()) return emptyList()
        val schemas = schemas(content, items)
        val presented = items.mapNotNull { item ->
            val id = item.string("id") ?: return@mapNotNull null
            val p = present(schemas[item.string("collectionId")], item) ?: return@mapNotNull null
            id to p
        }
        val names = names(content, presented.flatMap { (_, p) -> refs(p) }.toSet())
        return presented.map { (id, p) ->
            val own = refs(p).mapNotNull { (t, i) -> names[refKey(t, i)]?.let { refKey(t, i) to it } }.toMap()
            CollectionCard(id, feed, p, own)
        }
    }

    /**
     * The presentation of [item] (a feed item, `{ id, collectionId, data, ... }`) under [schema],
     * a collection's `jsonSchema` as JSON (null: an empty schema). Null when the core refuses it.
     */
    fun present(schema: String?, item: JsonElement): CollectionItemPresentation? =
        runCatching { presentCollectionItem(schema ?: "{}", item.toString()) }.getOrNull()

    /** The stored definitions of the collections with these ids, by id. */
    fun definitions(content: ContentSource, ids: Collection<String>): Map<String, CustomCollectionUpsert> =
        content.items(Feeds.COLLECTIONS, ids.distinct()).decodeEach(CustomCollectionUpsert.serializer()).associateBy { it.id }

    /** Each item's collection's `jsonSchema` as JSON, by collection id. */
    private fun schemas(content: ContentSource, items: List<JsonElement>): Map<String, String> {
        val ids = items.mapNotNull { it.string("collectionId") }.toSet()
        return definitions(content, ids).mapValues { (_, c) -> JsonObject(c.jsonSchema).toString() }
    }

    /** Every ref of a presentation's fields, as (target, id). */
    fun refs(p: CollectionItemPresentation): List<Pair<String, String>> = refs(p.fields)

    /** Every ref of [fields], as (target, id). */
    fun refs(fields: List<CollectionField>): List<Pair<String, String>> = fields.flatMap { f ->
        when (val v = f.value) {
            is CollectionFieldValue.Single -> listOf(v.value)
            is CollectionFieldValue.Multiple -> v.items
            is CollectionFieldValue.Credits -> emptyList()
        }
    }.filterIsInstance<CollectionScalarValue.Ref>().map { it.target to it.id }

    /**
     * The names of referenced items the store holds, by [refKey]: a participant's or a place's
     * `name`, a session's or an activity's `title`, a custom item's presented title. A media item has no name, and
     * an item the store does not hold has none either: such a ref is left out of what is shown.
     */
    fun names(content: ContentSource, refs: Set<Pair<String, String>>): Map<String, String> {
        val out = mutableMapOf<String, String>()
        refs.groupBy({ it.first }, { it.second }).forEach { (target, ids) ->
            val feed = when (target) {
                "participant" -> Feeds.PARTICIPANTS
                "place" -> Feeds.PLACES
                "session" -> Feeds.SESSIONS
                "activity" -> Feeds.ACTIVITIES
                else -> target.takeIf { it.startsWith(Feeds.CUSTOM_PREFIX) && it.length > Feeds.CUSTOM_PREFIX.length }
            } ?: return@forEach
            val items = runCatching { content.items(feed, ids.distinct()) }.getOrDefault(emptyList())
            if (feed.startsWith(Feeds.CUSTOM_PREFIX)) {
                val schemas = schemas(content, items)
                items.forEach { item ->
                    val id = item.string("id") ?: return@forEach
                    present(schemas[item.string("collectionId")], item)?.title?.takeIf { it.isNotBlank() }?.let { out[refKey(target, id)] = it }
                }
            } else {
                val key = if (feed == Feeds.SESSIONS || feed == Feeds.ACTIVITIES) "title" else "name"
                items.forEach { item ->
                    val id = item.string("id") ?: return@forEach
                    item.string(key)?.takeIf { it.isNotBlank() }?.let { out[refKey(target, id)] = it }
                }
            }
        }
        return out
    }

    private fun JsonElement.string(key: String): String? =
        runCatching { (this as? JsonObject)?.get(key)?.jsonPrimitive?.contentOrNull }.getOrNull()
}
