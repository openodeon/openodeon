package com.openodeon.app.content

import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonObject
import com.openodeon.app.sync.CoreBridge
import com.openodeon.app.sync.Feeds
import com.openodeon.core.PromoDraw
import com.openodeon.core.PromoRequest
import com.openodeon.core.SearchHit
import com.openodeon.core.editionFeed
import com.openodeon.generated.ActivityTypeUpsert
import com.openodeon.generated.ActivityUpsert
import com.openodeon.generated.ArticleUpsert
import com.openodeon.generated.CustomItemUpsert
import com.openodeon.generated.DataQuery
import com.openodeon.generated.FaqUpsert
import com.openodeon.generated.FormUpsert
import com.openodeon.generated.MediaUpsert
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.ParticipantUpsert
import com.openodeon.generated.PartnerUpsert
import com.openodeon.generated.PlaceUpsert
import com.openodeon.generated.QuerySource
import com.openodeon.generated.SessionUpsert
import com.openodeon.generated.SnapshotEvent
import com.openodeon.generated.TagUpsert
import com.openodeon.generated.CategoryUpsert
import java.time.Instant

/**
 * The synced items of the current locale, as blocks and screens read them. Every call may block
 * (the store resolves over SQLite and its handles), so composables call it off the main thread
 * ([rememberQuery]); [peek] answers from what was already resolved without blocking.
 */
interface ContentSource {
    /** Changes whenever a feed's items change: the key of every read. */
    val revision: Long

    /** The query's items as JSON, resolved at [now] in the edition's time zone. */
    fun query(query: DataQuery, now: Instant): List<JsonElement>

    /** The live items of a feed with these ids, in the order of [ids]. */
    fun items(feed: String, ids: List<String>): List<JsonElement>

    fun search(text: String, perCollection: Int): List<SearchHit>

    /** An earlier [query] result for the same arguments and revision, or null. */
    fun peek(query: DataQuery, now: Instant): List<JsonElement>? = null

    /** The query's items decoded with [serializer]: each that decodes ([decodeEach]). */
    fun <T> queryDecoded(query: DataQuery, now: Instant, serializer: KSerializer<T>): List<T> = query(query, now).decodeEach(serializer)

    /**
     * An earlier [queryDecoded] result for the same arguments and revision, or null: what a
     * screen come back to draws at once, with nothing read or decoded again.
     */
    fun <T> peekDecoded(query: DataQuery, now: Instant, serializer: KSerializer<T>): List<T>? = peek(query, now)?.decodeEach(serializer)

    /** The live items of a feed with these ids, decoded with [serializer], in the order of [ids]. */
    fun <T> itemsDecoded(feed: String, ids: List<String>, serializer: KSerializer<T>): List<T> = items(feed, ids).decodeEach(serializer)

    /**
     * The items with these ids when every one of them was decoded before, by a query or by
     * [itemsDecoded], at this revision; else null. An item's screen opened from a list draws
     * its first frame with the item the list drew.
     */
    fun <T> peekItems(ids: List<String>, serializer: KSerializer<T>): List<T>? = null

    /**
     * The content of another edition the snapshot lists ([Editions]): its queries resolve over that
     * edition's feeds in its time zone, [items] reads them, and [search] finds nothing (search is
     * of the snapshot's edition). Null for an edition the snapshot does not list.
     */
    fun inEdition(id: String): ContentSource? = null

    /**
     * Where the item [id] of [feed] is: in the snapshot's edition, else in the listed editions,
     * the latest first. Null when no edition the app holds has it.
     */
    fun locate(feed: String, id: String): Located? = if (items(feed, listOf(id)).isNotEmpty()) Located(null) else null

    /**
     * Which promo each slot of a screen shows, by the core's draw over the `promos` feed of the
     * snapshot's edition ([com.openodeon.app.promos.PromoScope]); none without one.
     */
    fun drawPromos(slots: List<PromoRequest>, nowMs: Long, seed: UInt): PromoDraw = PromoDraw(slots.map { emptyList() }, null)

    /** The items of the snapshot's edition's `promos` feed with these ids, as served. */
    fun promos(ids: List<String>): List<JsonElement> = emptyList()

    /** The items of the `ticket-types` feed the store holds (what `tickets@1`'s `sale` style lists). */
    fun ticketTypes(): List<JsonElement> = emptyList()

    /** True when reads are cheap enough to run during composition (fixtures in tests). */
    val immediate: Boolean get() = false

    object Empty : ContentSource {
        override val revision = 0L
        override fun query(query: DataQuery, now: Instant) = emptyList<JsonElement>()
        override fun items(feed: String, ids: List<String>) = emptyList<JsonElement>()
        override fun search(text: String, perCollection: Int) = emptyList<SearchHit>()
        override val immediate = true
    }
}

/**
 * [ContentSource] over the offline store, one locale, with a small cache for [peek]. With
 * [edition], the content of that listed edition: [event] is then the snapshot's as that edition
 * has it ([Editions.eventOf]).
 */
class StoreContentSource(
    private val store: com.openodeon.core.Store,
    private val locale: String,
    private val event: SnapshotEvent,
    override val revision: Long,
    private val edition: String? = null,
) : ContentSource {
    private val cache = object : LinkedHashMap<String, List<JsonElement>>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<JsonElement>>?) = size > 64
    }

    /** A query that filters by `when` is the one that reads the clock: any other has one answer per revision. */
    private fun key(query: DataQuery, now: Instant): String {
        val json = CoreBridge.queryJson(query)
        return if (query.filter?.`when` != null) json + "@" + now.toEpochMilli() else json
    }

    override fun query(query: DataQuery, now: Instant): List<JsonElement> {
        // The store picks the feed and the zone of the edition a query names.
        val asked = if (edition == null) query else query.copy(edition = edition)
        val out = runCatching {
            parseArray(store.query(locale, CoreBridge.queryJson(asked), CoreBridge.queryContext(event, now)))
        }.getOrDefault(emptyList())
        synchronized(cache) { cache[key(query, now)] = out }
        return out
    }

    override fun peek(query: DataQuery, now: Instant): List<JsonElement>? = synchronized(cache) { cache[key(query, now)] }

    /** The items [queryDecoded] decoded, by the query's key and the serializer's name. */
    private val decoded = object : LinkedHashMap<String, List<Any?>>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<Any?>>?) = size > 64
    }

    private fun <T> decodedKey(query: DataQuery, now: Instant, serializer: KSerializer<T>) = serializer.descriptor.serialName + "#" + key(query, now)

    override fun <T> queryDecoded(query: DataQuery, now: Instant, serializer: KSerializer<T>): List<T> {
        // A query that names another edition answers with that edition's items: not this content's.
        val out = decodeAndKeep(query(query, now), serializer, keep = edition != null || query.edition == null)
        synchronized(decoded) { decoded[decodedKey(query, now, serializer)] = out }
        return out
    }

    /** Every item decoded at this revision, by its serializer's name and its id ([peekItems]). */
    private val byId = HashMap<String, Any?>()

    /** [decodeEach], and with [keep] each item is kept by its id. */
    private fun <T> decodeAndKeep(elements: List<JsonElement>, serializer: KSerializer<T>, keep: Boolean): List<T> {
        val name = serializer.descriptor.serialName
        val out = ArrayList<T>(elements.size)
        val kept = ArrayList<Pair<String, T>>(if (keep) elements.size else 0)
        for (element in elements) {
            val item = element.decodeOrNull(serializer) ?: continue
            out += item
            if (keep) ((element as? JsonObject)?.get("id") as? JsonPrimitive)?.takeIf { it.isString }?.let { kept += "$name#${it.content}" to item }
        }
        if (kept.isNotEmpty()) synchronized(byId) { byId.putAll(kept) }
        return out
    }

    override fun <T> itemsDecoded(feed: String, ids: List<String>, serializer: KSerializer<T>): List<T> = decodeAndKeep(items(feed, ids), serializer, keep = true)

    @Suppress("UNCHECKED_CAST")
    override fun <T> peekItems(ids: List<String>, serializer: KSerializer<T>): List<T>? {
        val name = serializer.descriptor.serialName
        return synchronized(byId) { ids.map { byId["$name#$it"] ?: return@synchronized null } } as List<T>?
    }

    @Suppress("UNCHECKED_CAST")
    override fun <T> peekDecoded(query: DataQuery, now: Instant, serializer: KSerializer<T>): List<T>? =
        synchronized(decoded) { decoded[decodedKey(query, now, serializer)] } as List<T>?

    override fun items(feed: String, ids: List<String>): List<JsonElement> =
        if (ids.isEmpty()) emptyList() else runCatching { parseArray(store.items(locale, editionFeed(feed, edition), ids)) }.getOrDefault(emptyList())

    override fun search(text: String, perCollection: Int): List<SearchHit> =
        if (edition != null) emptyList() else runCatching { store.search(locale, text, perCollection.toUInt()) }.getOrDefault(emptyList())

    override fun inEdition(id: String): ContentSource? {
        if (edition != null) return null
        val listed = event.editions?.get(id) ?: return null
        return StoreContentSource(store, locale, Editions.eventOf(event, id, listed), revision, id)
    }

    // Promos are the snapshot's edition's, whichever edition an item is shown in.
    override fun drawPromos(slots: List<PromoRequest>, nowMs: Long, seed: UInt): PromoDraw =
        runCatching { store.drawPromos(locale, slots, nowMs, seed) }.getOrElse { super.drawPromos(slots, nowMs, seed) }

    override fun promos(ids: List<String>): List<JsonElement> =
        if (ids.isEmpty()) emptyList() else runCatching { parseArray(store.items(locale, Feeds.PROMOS, ids)) }.getOrDefault(emptyList())

    override fun ticketTypes(): List<JsonElement> =
        if (edition != null) emptyList() else runCatching { parseArray(store.allItems(locale, Feeds.TICKET_TYPES)) }.getOrDefault(emptyList())

    override fun locate(feed: String, id: String): Located? =
        if (edition != null) super.locate(feed, id) else runCatching { store.findItem(locale, feed, id) }.getOrNull()?.let { Located(it.edition) }
}

fun parseArray(json: String): List<JsonElement> = (OpenodeonJson.parseToJsonElement(json) as? JsonArray).orEmpty()

/** Each element that decodes; one bad item never hides the others. */
fun <T> List<JsonElement>.decodeEach(serializer: KSerializer<T>): List<T> =
    mapNotNull { runCatching { OpenodeonJson.decodeFromJsonElement(serializer, it) }.getOrNull() }

fun <T> JsonElement.decodeOrNull(serializer: KSerializer<T>): T? = runCatching { OpenodeonJson.decodeFromJsonElement(serializer, this) }.getOrNull()

/** The serializer of an item of each query source this app renders. */
object ItemTypes {
    val sessions = SessionUpsert.serializer()
    val activities = ActivityUpsert.serializer()
    val activityTypes = ActivityTypeUpsert.serializer()
    val participants = ParticipantUpsert.serializer()
    val places = PlaceUpsert.serializer()
    val categories = CategoryUpsert.serializer()
    val tags = TagUpsert.serializer()
    val partners = PartnerUpsert.serializer()
    val articles = ArticleUpsert.serializer()
    val faqs = FaqUpsert.serializer()
    val media = MediaUpsert.serializer()
    val custom = CustomItemUpsert.serializer()
    val forms = FormUpsert.serializer()

    fun query(source: QuerySource, sort: com.openodeon.generated.QuerySort? = null) = DataQuery(source = source, sort = sort)
}

/**
 * The small feeds every screen looks things up in (a session's place and category, a tag's name, an
 * image's address, a session's participants and activities, an activity's type), loaded once per
 * change of the feeds. [sessionCounts] is how many sessions of the edition name each activity: a
 * row says "3 times" by it.
 */
data class Lookups(
    val places: Map<String, PlaceUpsert> = emptyMap(),
    val categories: Map<String, CategoryUpsert> = emptyMap(),
    val tags: Map<String, TagUpsert> = emptyMap(),
    val participants: Map<String, ParticipantUpsert> = emptyMap(),
    val media: Map<String, MediaUpsert> = emptyMap(),
    val activities: Map<String, ActivityUpsert> = emptyMap(),
    val activityTypes: Map<String, ActivityTypeUpsert> = emptyMap(),
    val sessionCounts: Map<String, Int> = emptyMap(),
) {
    companion object {
        val EMPTY = Lookups()

        fun load(content: ContentSource, now: Instant): Lookups {
            fun <T> all(source: QuerySource, serializer: KSerializer<T>) =
                content.query(DataQuery(source = source, sort = com.openodeon.generated.QuerySort.Position), now).decodeEach(serializer)
            val activities = all(QuerySource.Activities, ItemTypes.activities).associateBy { it.id }
            return Lookups(
                places = all(QuerySource.Places, ItemTypes.places).associateBy { it.id },
                categories = all(QuerySource.Categories, ItemTypes.categories).associateBy { it.id },
                tags = all(QuerySource.Tags, ItemTypes.tags).associateBy { it.id },
                participants = all(QuerySource.Participants, ItemTypes.participants).associateBy { it.id },
                media = content.query(DataQuery(source = QuerySource.Media), now).decodeEach(ItemTypes.media).associateBy { it.id },
                activities = activities,
                activityTypes = activityTypes(content, activities.values),
                sessionCounts = sessionCounts(content, now),
            )
        }

        /**
         * The lookups of another edition the snapshot lists, over its [content]: its places, its
         * lineup, its activities and how many of its sessions name each. Categories, tags, media and
         * activity types are the same in every edition: those of [shown], with the types its
         * activities name that [shown] lacks.
         */
        fun loadEdition(content: ContentSource, now: Instant, shown: Lookups): Lookups {
            fun <T> all(source: QuerySource, serializer: KSerializer<T>) =
                content.query(DataQuery(source = source, sort = com.openodeon.generated.QuerySort.Position), now).decodeEach(serializer)
            val activities = all(QuerySource.Activities, ItemTypes.activities).associateBy { it.id }
            val missing = activities.values.filter { a -> a.activityTypeId != null && a.activityTypeId !in shown.activityTypes }
            return shown.copy(
                places = all(QuerySource.Places, ItemTypes.places).associateBy { it.id },
                participants = all(QuerySource.Participants, ItemTypes.participants).associateBy { it.id },
                activities = activities,
                activityTypes = shown.activityTypes + activityTypes(content, missing),
                sessionCounts = sessionCounts(content, now),
            )
        }

        /** The types [activities] name, by id: `activity-types` is no query source, so they are read by id. */
        private fun activityTypes(content: ContentSource, activities: Collection<ActivityUpsert>): Map<String, ActivityTypeUpsert> {
            val ids = activities.mapNotNull { it.activityTypeId }.distinct()
            return content.items(Feeds.ACTIVITY_TYPES, ids).decodeEach(ItemTypes.activityTypes).associateBy { it.id }
        }

        /** How many sessions name each activity, wherever in their list. */
        private fun sessionCounts(content: ContentSource, now: Instant): Map<String, Int> =
            content.query(DataQuery(source = QuerySource.Sessions), now).decodeEach(ItemTypes.sessions)
                .flatMap { it.activityIds.orEmpty().distinct() }
                .groupingBy { it }
                .eachCount()
    }
}
