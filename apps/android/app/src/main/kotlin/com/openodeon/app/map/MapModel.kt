package com.openodeon.app.map

import com.openodeon.app.content.CollectionCard
import com.openodeon.app.content.CollectionItems
import com.openodeon.app.content.ContentSource
import com.openodeon.app.navigation.Destination
import com.openodeon.app.sync.Feeds
import com.openodeon.core.MapFeatureSummary
import com.openodeon.core.SearchHit
import com.openodeon.generated.PlaceKind
import com.openodeon.generated.PlaceUpsert
import com.openodeon.generated.TagUpsert
import java.text.Normalizer

/** A chip of the sheet: a tag of the chosen kind, or a place kind when no tag kind applies. */
data class MapChip(val id: String, val label: String)

/** The chips of a map and which features each one keeps. */
data class MapChips(
    /** The tag kind the chips are of (`place-type`), or null for place kinds or no chips. */
    val tagKind: String?,
    val options: List<MapChip>,
    /** A feature's id to the chip ids it carries. */
    val byFeature: Map<String, Set<String>>,
) {
    companion object {
        val NONE = MapChips(null, emptyList(), emptyMap())
    }
}

/**
 * What the map screen's sheet lists, without any view: the features in
 * `position` order, filtered by the search text and a chip.
 */
object MapSheetModel {
    /** Place kinds in the order the places block groups them. */
    private val KIND_ORDER = listOf(PlaceKind.Venue, PlaceKind.Stage, PlaceKind.Room, PlaceKind.Pitch, PlaceKind.Poi)

    /** Every feature a visitor can pick from a list: named, by `position` then name. */
    fun listed(items: List<MapFeatureSummary>): List<MapFeatureSummary> =
        items.filter { !it.name.isNullOrBlank() }.sortedWith(compareBy<MapFeatureSummary> { it.position }.thenBy { it.name.orEmpty().lowercase() })

    /**
     * The chips of the places on the map: the tags of the kind most of those places carry, when
     * at least two of its tags are used (one chip would filter nothing); else the place kinds,
     * when at least two are on the map; else none. A tie between tag kinds goes to the one with
     * more tags in use, then to the name.
     */
    fun chips(items: List<MapFeatureSummary>, places: Map<String, PlaceUpsert>, tags: Map<String, TagUpsert>, kindLabel: (PlaceKind) -> String): MapChips {
        val onMap = items.mapNotNull { item -> item.placeId()?.let { places[it] }?.let { item.id to it } }
        if (onMap.isEmpty()) return MapChips.NONE
        // kind -> (places carrying one, tags used)
        val placesByKind = mutableMapOf<String, MutableSet<String>>()
        val tagsByKind = mutableMapOf<String, MutableSet<String>>()
        for ((_, place) in onMap) {
            for (tagId in place.tagIds.orEmpty()) {
                val tag = tags[tagId] ?: continue
                placesByKind.getOrPut(tag.kind) { mutableSetOf() } += place.id
                tagsByKind.getOrPut(tag.kind) { mutableSetOf() } += tag.id
            }
        }
        val chosen = tagsByKind.entries
            .filter { it.value.size >= 2 }
            .sortedWith(compareByDescending<Map.Entry<String, Set<String>>> { placesByKind[it.key]?.size ?: 0 }.thenByDescending { it.value.size }.thenBy { it.key })
            .firstOrNull()
        if (chosen != null) {
            val (kind, tagIds) = chosen
            val used = tagIds.mapNotNull { tags[it] }.sortedWith(compareBy<TagUpsert> { it.position }.thenBy { it.name })
            val byFeature = onMap.associate { (featureId, place) ->
                featureId to place.tagIds.orEmpty().filter { tags[it]?.kind == kind }.map { "tag:$it" }.toSet()
            }
            return MapChips(kind, used.map { MapChip("tag:${it.id}", it.name) }, byFeature)
        }
        val kinds = onMap.map { (_, p) -> normalKind(p.kind) }.toSet()
        if (kinds.size < 2) return MapChips.NONE
        val ordered = KIND_ORDER.filter { it in kinds }
        return MapChips(
            tagKind = null,
            options = ordered.map { MapChip("kind:${it.wire}", kindLabel(it)) },
            byFeature = onMap.associate { (featureId, p) -> featureId to setOf("kind:${normalKind(p.kind).wire}") },
        )
    }

    private fun normalKind(kind: PlaceKind) = if (kind in KIND_ORDER) kind else PlaceKind.Poi

    /**
     * The rows shown: [listed] items kept by [chip] (null: all) and by [query]. A row matches the
     * query when its name contains every word of it (case and accents aside), or when the store's
     * search found what it stands for ([hits], keys of [hitKey]).
     */
    fun rows(items: List<MapFeatureSummary>, query: String, hits: Set<String>, chip: String?, chips: MapChips): List<MapFeatureSummary> {
        val words = fold(query).split(' ').filter { it.isNotEmpty() }
        return listed(items).filter { item ->
            (chip == null || chip in chips.byFeature[item.id].orEmpty()) &&
                (words.isEmpty() || words.all { it in fold(item.name.orEmpty()) } || keys(item).any { it in hits })
        }
    }

    /** What a feature stands for, as [hitKey] names a search hit: its own id and its target's. */
    fun keys(item: MapFeatureSummary): Set<String> = buildSet {
        add(item.id)
        val entity = item.targetEntity
        val target = item.targetId
        if (entity != null && target != null) add("$entity:$target")
    }

    /**
     * A hit of the store's search as [keys] names features: `place:<id>`, `collection:<key>:<id>`,
     * or a scenery feature's own id. Null for what a map cannot draw.
     */
    fun hitKey(hit: SearchHit): String? = when {
        hit.collection == "places" -> "place:${hit.id}"
        hit.collection == "map-features" -> hit.id
        hit.collection.startsWith("collection:") -> "${hit.collection}:${hit.id}"
        else -> null
    }

    /**
     * The custom items [items] stand for (`target.entity` `collection:<key>`), presented from their
     * collections' schemas, by feature id. A feature whose item the store does not hold has none.
     * Reads the store: call it off the main thread.
     */
    fun customCards(content: ContentSource, items: List<MapFeatureSummary>): Map<String, CollectionCard> {
        val out = mutableMapOf<String, CollectionCard>()
        items.mapNotNull { f -> f.targetEntity?.takeIf { it.startsWith(Feeds.CUSTOM_PREFIX) && f.targetId != null }?.let { it to f } }
            .groupBy({ it.first }, { it.second })
            .forEach { (feed, features) ->
                val cards = CollectionItems.cards(content, feed, features.mapNotNull { it.targetId }.distinct()).associateBy { it.id }
                features.forEach { f -> cards[f.targetId]?.let { out[f.id] = it } }
            }
        return out
    }

    /**
     * Where a picked feature's "See details" leads: the place it stands for when the app holds it
     * ([hasPlace]), the custom item [card] presents, else nowhere.
     */
    fun details(item: MapFeatureSummary, card: CollectionCard?, hasPlace: (String) -> Boolean): Destination? {
        item.placeId()?.takeIf(hasPlace)?.let { return Destination.Place(it) }
        return card?.let { Destination.CollectionItem.of(it.feed, it.id) }
    }

    /** Lowercase without accents, so "cafe" finds "Café". */
    fun fold(s: String): String =
        Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").trim()
}

/** The place a feature stands for, if it is one. */
fun MapFeatureSummary.placeId(): String? = targetId?.takeIf { targetEntity == "place" }
