package com.openodeon.app.map

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import com.openodeon.app.sync.MapFiles
import com.openodeon.core.MapData
import com.openodeon.core.MapFeatureSummary
import com.openodeon.core.MapLngLatBounds
import com.openodeon.core.MapStyleLocations
import com.openodeon.core.Store
import com.openodeon.core.mapAppStyle
import com.openodeon.core.mapPlacesStyle
import com.openodeon.generated.OpenodeonJson

/** The four palette tokens a map's feature layers use (`@openodeon/map-style`'s `featureLayers`). */
data class MapColors(val background: String, val text: String, val primary: String, val onPrimary: String)

/** A style ready for MapLibre, and what the screen draws around it. */
data class MapStyle(
    val json: String,
    /** The basemap's attribution (OpenStreetMap's), drawn on the map; null without a basemap. */
    val attribution: String?,
    /** Drawn from the files kept offline. */
    val offline: Boolean,
)

/**
 * Where a screen reads a map: the store's `mapData` over the stored feeds, and the style
 * MapLibre loads. One per content revision and locale, like [com.openodeon.app.content.ContentSource].
 */
interface MapSource {
    val revision: Long

    /**
     * What a map draws: [mapId] (null: the edition's map) with its features, and [places] (a JSON
     * array of places items, a `places@1` block's query) or every stored place. Blocks; call it
     * off the main thread. Null when the store cannot say.
     */
    fun data(mapId: String?, places: String?): MapData?

    /** The style of [data], or the fallback (features on the theme's background) without one. */
    suspend fun style(data: MapData, colors: MapColors): MapStyle

    /** A map is on screen: its offline files may download now (the policy of [MapFiles]). */
    fun opened() {}
}

/** [MapSource] over the offline store of one locale and its [MapFiles]. */
class StoreMapSource(
    private val store: Store,
    private val locale: String,
    private val files: MapFiles?,
    override val revision: Long,
) : MapSource {
    override fun data(mapId: String?, places: String?): MapData? =
        runCatching { store.mapData(locale, mapId, places) }.getOrNull()

    override suspend fun style(data: MapData, colors: MapColors): MapStyle = withContext(Dispatchers.IO) {
        val at = files?.locations() ?: MapStyleLocations(MapFiles.ASSETS_URL, "", null)
        val name = data.style
        if (name != null) {
            runCatching { store.mapStyleJson(name, at) }.getOrNull()?.let { return@withContext MapStyles.of(it.json, it.offline) }
            // Not stored yet (a first sync still running): fetched now, kept, drawn from the API.
            val fetched = runCatching { files?.fetchStyle(name) }.getOrNull()
            if (fetched != null) {
                runCatching { store.putMapStyle(name, fetched) }
                runCatching { mapAppStyle(fetched.decodeToString(), at.copy(files = null)) }.getOrNull()?.let { return@withContext MapStyles.of(it, false) }
            }
        }
        MapStyles.of(MapStyles.fallback(colors, at), offline = true)
    }

    override fun opened() {
        files?.demand()
    }
}

/** Reading styles and cameras out of their JSON. */
object MapStyles {
    fun of(json: String, offline: Boolean) = MapStyle(json, attribution(json), offline)

    /**
     * The style of a map without one from the server (no map, or none stored yet and no
     * network): `@openodeon/map-style`'s style without a map, the feature layers on the theme's
     * background, as the website draws places without a map: the core's `mapPlacesStyle` (as on
     * iOS), its `odeon://map/` URLs rewritten.
     */
    fun fallback(colors: MapColors, at: MapStyleLocations): String {
        val palette = JsonObject(
            mapOf(
                "background" to JsonPrimitive(colors.background),
                "text" to JsonPrimitive(colors.text),
                "primary" to JsonPrimitive(colors.primary),
                "onPrimary" to JsonPrimitive(colors.onPrimary),
            ),
        )
        return mapAppStyle(mapPlacesStyle(palette.toString()), at.copy(files = null))
    }

    /** `sources.basemap.attribution`: drawn whenever the style draws streets. */
    fun attribution(json: String): String? = runCatching {
        val root = OpenodeonJson.parseToJsonElement(json).jsonObject
        ((root["sources"] as? JsonObject)?.get("basemap") as? JsonObject)?.get("attribution")?.jsonPrimitive?.contentOrNull
    }.getOrNull()?.takeIf { it.isNotBlank() }
}

/**
 * Where a map opens: [fit] fitted into the view with [padding] dp on
 * each side and no closer than [maxZoom], turned by [bearing] and tilted by [pitch] (the core's
 * `MapData.opening`: the map's view, else its features, else its bounds); without it, the style's
 * own camera ([latitude], [longitude], [zoom]).
 */
data class MapCamera(
    val latitude: Double?,
    val longitude: Double?,
    val zoom: Double?,
    val bearing: Double,
    val pitch: Double,
    val fit: MapLngLatBounds?,
    val padding: Double = 40.0,
    val maxZoom: Double = 17.0,
) {
    /** This camera's bearing and pitch, framing [items] instead (a places block: its places). */
    fun framing(items: List<MapFeatureSummary>): MapCamera =
        fitOf(items)?.let { copy(zoom = null, fit = it, padding = 40.0, maxZoom = 17.0) } ?: this

    companion object {
        fun of(data: MapData): MapCamera {
            val map = data.map?.let { runCatching { OpenodeonJson.parseToJsonElement(it).jsonObject }.getOrNull() }
            fun num(o: JsonObject?, key: String) = o?.get(key)?.jsonPrimitive?.doubleOrNull
            val center = map?.get("center") as? JsonObject
            val bounds = map?.get("bounds") as? JsonObject
            val lat = num(center, "latitude") ?: bounds?.let { b -> num(b, "south")?.let { s -> num(b, "north")?.let { n -> (s + n) / 2 } } }
            val lng = num(center, "longitude") ?: bounds?.let { b -> num(b, "west")?.let { w -> num(b, "east")?.let { e -> (w + e) / 2 } } }
            val o = data.opening
            return MapCamera(
                latitude = lat,
                longitude = lng,
                zoom = num(map, "zoom"),
                bearing = o?.bearing ?: num(map, "bearing") ?: 0.0,
                pitch = o?.pitch ?: num(map, "pitch") ?: 0.0,
                fit = o?.bounds,
                padding = o?.padding ?: 40.0,
                maxZoom = o?.maxZoom ?: 17.0,
            )
        }

        /** The box around every feature drawn, or null without any. */
        fun fitOf(items: List<MapFeatureSummary>): MapLngLatBounds? {
            var w = Double.MAX_VALUE
            var s = Double.MAX_VALUE
            var e = -Double.MAX_VALUE
            var n = -Double.MAX_VALUE
            for (i in items) {
                val b = i.bounds ?: i.center?.let { MapLngLatBounds(it.longitude, it.latitude, it.longitude, it.latitude) } ?: continue
                w = minOf(w, b.west)
                s = minOf(s, b.south)
                e = maxOf(e, b.east)
                n = maxOf(n, b.north)
            }
            return if (w <= e && s <= n) MapLngLatBounds(w, s, e, n) else null
        }
    }
}
