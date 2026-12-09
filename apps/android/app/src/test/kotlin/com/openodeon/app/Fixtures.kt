package com.openodeon.app

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import com.openodeon.app.content.ContentSource
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.Lookups
import com.openodeon.app.content.decodeEach
import com.openodeon.app.sync.ContentBundle
import com.openodeon.app.sync.CoreBridge
import com.openodeon.app.sync.Feeds
import com.openodeon.app.sync.OfflineStore
import com.openodeon.app.sync.SyncClient
import com.openodeon.app.sync.Syncer
import com.openodeon.core.neededFeeds
import com.openodeon.core.SearchHit
import com.openodeon.core.Store
import com.openodeon.core.resolveQuery
import com.openodeon.generated.DataQuery
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.SnapshotEvent
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.time.Instant
import java.util.Collections

/** Serves canned responses to OkHttp, or fails every request as offline when [handler] is null. */
class Stub : Interceptor {
    class Reply(val status: Int = 200, val body: ByteArray, val headers: Map<String, String> = emptyMap())

    /** null: every request fails. A handler returning null fails that request. */
    @Volatile var handler: ((Request) -> Reply?)? = null
        set(value) {
            field = value
            requests.clear()
        }

    val requests: MutableList<Request> = Collections.synchronizedList(mutableListOf())

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        requests.add(request)
        val reply = handler?.invoke(request) ?: throw IOException("offline")
        return Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(reply.status)
            .message("stub")
            .apply { reply.headers.forEach { (k, v) -> header(k, v) } }
            .body(reply.body.toResponseBody("application/json".toMediaType()))
            .build()
    }

    fun client(): OkHttpClient = OkHttpClient.Builder().addInterceptor(this).build()

    /** The paths requested, without `/v1/`. */
    fun paths(): List<String> = synchronized(requests) { requests.map { it.url.encodedPath.removePrefix("/v1/") } }
}

object Fixtures {
    /** apps/android/bundle, set by app/build.gradle.kts. */
    val bundleDir = File(System.getProperty("odeon.bundleDir") ?: "../bundle")

    val bundle = ContentBundle { path -> File(bundleDir, path).inputStream() }

    fun manifest() = bundle.manifest()

    fun data(locale: String, file: String): ByteArray = bundle.read("$locale/$file")

    /** The feeds the stored snapshot of [locale] needs (the core's `neededFeeds`), with no map target. */
    suspend fun needed(store: OfflineStore, locale: String = "en"): List<String> =
        neededFeeds(store.run { snapshot(locale) }!!.data, emptyList(), emptyList())

    val client = ClientInfo(version = "0.1.0", build = 1)

    /** The second evening of the bundled event (chanclachella, 18 to 24 December 2026, Madrid). */
    val midFestivalNow: Instant = Instant.parse("2026-12-19T18:00:00Z")

    /** A store file in a fresh temporary directory. */
    fun storePath(): String = Files.createTempDirectory("odeon-tests-").toFile().resolve("store.sqlite").path

    fun store(path: String = storePath(), io: CoroutineDispatcher = Dispatchers.IO) = OfflineStore(Store.open(path), io)

    /**
     * Stores the bundled snapshot of [locale] and answers its edition: feed pages applied straight
     * to the store are for the stored snapshot's edition.
     */
    suspend fun putBundledSnapshot(store: OfflineStore, locale: String = "en"): String? {
        val data = data(locale, "snapshot.json")
        return store.run {
            putSnapshot(locale, com.openodeon.app.sync.sha256(data), data)
            edition(locale)
        }
    }

    fun syncer(stub: Stub, store: OfflineStore, event: String = manifest().event) =
        Syncer(SyncClient("https://odeon.test".toHttpUrl(), client, stub.client()), store, event)

    fun model(stub: Stub?, store: OfflineStore, scope: CoroutineScope, languages: List<String> = listOf("en-GB"), build: Int = 1) = AppModel(
        bundle = bundle,
        store = store,
        syncer = stub?.let { syncer(it, store) },
        client = ClientInfo("0.1.0", build),
        scope = scope,
        preferredLanguages = { languages },
    )

    fun json(vararg pairs: Pair<String, Any?>): ByteArray = obj(*pairs).toString().encodeToByteArray()

    fun obj(vararg pairs: Pair<String, Any?>): JsonObject = buildJsonObject { for ((k, v) in pairs) put(k, element(v)) }

    private fun element(v: Any?): JsonElement = when (v) {
        null -> JsonNull
        is JsonElement -> v
        is String -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        is Boolean -> JsonPrimitive(v)
        is Map<*, *> -> buildJsonObject { for ((k, x) in v) put(k as String, element(x)) }
        is List<*> -> buildJsonArray { for (x in v) add(element(x)) }
        else -> error("unsupported $v")
    }

    fun pointer(name: String, minSupportedBuild: Int = 0, recommendedBuild: Int = 0, proto: Int = 1) =
        json("name" to name, "proto" to proto, "minSupportedBuild" to minSupportedBuild, "recommendedBuild" to recommendedBuild)

    /** A delta page (`full: false`) of epoch 0, as the server answers a `since` of the same epoch; the last one unless [more]. */
    fun feed(collection: String, cursor: String, upserts: List<JsonObject> = emptyList(), epoch: Int = 0, full: Boolean = false, more: Boolean = false, proto: Int = 1) =
        json("proto" to proto, "collection" to collection, "cursor" to cursor, "epoch" to epoch, "full" to full, "more" to more, "upserts" to upserts, "tombstones" to emptyList<Any>())

    fun query(request: Request): Map<String, String> =
        request.url.queryParameterNames.associateWith { request.url.queryParameter(it).orEmpty() }

    /** A server with the bundle's content: the pointer names the bundled snapshot, feeds answer empty deltas. */
    fun serveBundle(locale: (Request) -> String = { query(it)["locale"] ?: "en" }): (Request) -> Stub.Reply? = { r ->
        val path = r.url.encodedPath.removePrefix("/v1/")
        val l = locale(r)
        val snapshot = data(l, "snapshot.json")
        when {
            path == "snapshots/current" -> Stub.Reply(body = pointer(com.openodeon.app.sync.sha256(snapshot)))
            path.startsWith("snapshots/") -> Stub.Reply(body = snapshot)
            path.startsWith("feeds/") -> {
                val feed = path.removePrefix("feeds/").replace("collections/", "collection:")
                // A feed the bundle does not carry (one a newer build reads) answers empty.
                val cursor = runCatching {
                    OpenodeonJson.parseToJsonElement(data(l, Feeds.fileName(feed)).decodeToString()).jsonObject["cursor"]!!.jsonPrimitive.content
                }.getOrDefault("0")
                Stub.Reply(body = feed(feed, cursor))
            }
            else -> null
        }
    }
}

/** The schema's block fixtures and fixture feeds (scripts/export-fixtures.ts). */
object SchemaFixtures {
    private val root: JsonObject by lazy {
        val text = javaClass.classLoader!!.getResource("fixtures/en.json")!!.readText()
        OpenodeonJson.parseToJsonElement(text).jsonObject
    }

    val now: Instant by lazy { Instant.parse(root["now"]!!.jsonPrimitive.content) }

    val event: SnapshotEvent by lazy { OpenodeonJson.decodeFromJsonElement(SnapshotEvent.serializer(), root["event"]!!) }

    /** `name`, `type`, the block as a snapshot carries it. */
    val blocks: List<Triple<String, String, JsonObject>> by lazy {
        root["blocks"]!!.jsonArray.map { b ->
            val o = b.jsonObject
            Triple(o["name"]!!.jsonPrimitive.content, o["type"]!!.jsonPrimitive.content, o["block"]!!.jsonObject)
        }
    }

    val feeds: Map<String, JsonArray> by lazy { root["feeds"]!!.jsonObject.mapValues { it.value.jsonArray } }

    /** Where the fixture event's forms have their pages, as a snapshot's `event.formsUrl` says it. */
    const val FORMS_URL = "https://festival.example/form"

    /** The names of the block fixtures marked `venue`. */
    val venueBlocks: Set<String> by lazy {
        root["blocks"]!!.jsonArray.map { it.jsonObject }.filter { it["venue"]?.jsonPrimitive?.content == "true" }.map { it["name"]!!.jsonPrimitive.content }.toSet()
    }

    /** The event as a venue: always open, no edition dates, the fixture seasons. */
    val venueEvent: SnapshotEvent by lazy { OpenodeonJson.decodeFromJsonElement(SnapshotEvent.serializer(), root["venue"]!!.jsonObject["event"]!!) }

    /** The venue's shows, beside the edition's sessions in a venue fixture's `sessions` feed. */
    val venueFeeds: Map<String, JsonArray> by lazy { mapOf("sessions" to root["venue"]!!.jsonObject["sessions"]!!.jsonArray) }

    /** A JSON test resource, `collections/exhibitors.json`. */
    fun resource(path: String): JsonObject =
        OpenodeonJson.parseToJsonElement(javaClass.classLoader!!.getResource(path)!!.readText()).jsonObject

    /** The custom collection of `collections/exhibitors.json`: its feeds and its two blocks. */
    val exhibitors: JsonObject by lazy { resource("collections/exhibitors.json") }

    val exhibitorFeeds: Map<String, JsonArray> by lazy { exhibitors["feeds"]!!.jsonObject.mapValues { it.value.jsonArray } }

    /**
     * Resolves queries over the fixture feeds with the core's stateless `resolveQuery`, during
     * composition. [extra] feeds are added to them (`collections` items join the fixture's), and
     * queries resolve for [event] (its zone, day start and seasons).
     */
    fun content(extra: Map<String, JsonArray> = emptyMap(), event: SnapshotEvent = this.event): ContentSource = object : ContentSource {
        private val all: Map<String, JsonArray> = (feeds.keys + extra.keys).associateWith { k ->
            JsonArray(feeds[k].orEmpty() + extra[k].orEmpty())
        }

        override val revision = 1L
        override val immediate = true

        override fun query(query: DataQuery, now: Instant): List<JsonElement> {
            val feed = Feeds.feedOf(query) ?: return emptyList()
            val items = all[feed] ?: return emptyList()
            val out = resolveQuery(CoreBridge.queryJson(query), items.toString(), CoreBridge.queryContext(event, now))
            return OpenodeonJson.parseToJsonElement(out).jsonArray
        }

        override fun items(feed: String, ids: List<String>): List<JsonElement> {
            val byId = all[feed].orEmpty().associateBy { it.jsonObject["id"]!!.jsonPrimitive.content }
            return ids.mapNotNull { byId[it] }
        }

        override fun search(text: String, perCollection: Int) = emptyList<SearchHit>()

        // The core's stateless draw over the fixture `promos` feed, as the store's draws over its own.
        override fun drawPromos(slots: List<com.openodeon.core.PromoRequest>, nowMs: Long, seed: UInt) =
            com.openodeon.core.drawPromos(all["promos"].orEmpty().toString(), slots, nowMs, seed)

        override fun promos(ids: List<String>) = items("promos", ids)
    }

    /**
     * The fixture map (`maps`, `map-features`) through the core's `map-features`, as the store's
     * `mapData` reads it: no style, since golden tests draw maps as a stand-in. [extraFeatures] join
     * the map's features; a custom item they stand for (in the fixture feeds or [extra]) is named
     * from its collection's schema.
     */
    fun maps(extraFeatures: List<JsonObject> = emptyList(), extra: Map<String, JsonArray> = emptyMap()): com.openodeon.app.map.MapSource = object : com.openodeon.app.map.MapSource {
        override val revision = 1L

        override fun data(mapId: String?, places: String?): com.openodeon.core.MapData {
            val map = feeds["maps"].orEmpty().firstOrNull { mapId == null || it.jsonObject["id"]!!.jsonPrimitive.content == mapId }
            val id = map?.jsonObject?.get("id")?.jsonPrimitive?.content
            val input = Fixtures.obj(
                "map" to map,
                "features" to (feeds["map-features"].orEmpty() + extraFeatures).filter { id != null && it.jsonObject["mapId"]!!.jsonPrimitive.content == id },
                "places" to (places?.let { OpenodeonJson.parseToJsonElement(it) } ?: feeds["places"]!!),
                "tags" to feeds["tags"]!!,
                "collections" to (feeds + extra).filterKeys { it.startsWith("collection:") },
                "collectionSchemas" to (feeds["collections"].orEmpty() + extra["collections"].orEmpty()).associate { c ->
                    "collection:" + c.jsonObject["key"]!!.jsonPrimitive.content to c.jsonObject["jsonSchema"]!!
                },
            )
            val features = com.openodeon.core.mapFeatures(input.toString())
            // The golden tests draw no canvas: no opening view.
            return com.openodeon.core.MapData(map?.toString(), id, null, map?.let { com.openodeon.core.mapMaxBounds(it.toString()) }, null, features)
        }

        override suspend fun style(data: com.openodeon.core.MapData, colors: com.openodeon.app.map.MapColors) =
            error("golden tests do not draw maps")
    }

    /** What the app looks up over the fixture feeds, as [Lookups.load] reads them from the store. */
    fun lookups(): Lookups = Lookups.load(content(), now)
}
