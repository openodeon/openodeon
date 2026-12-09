package com.openodeon.app.map

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.RectF
import android.util.DisplayMetrics
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdate
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.location.LocationComponentActivationOptions
import org.maplibre.android.location.LocationComponentOptions
import org.maplibre.android.location.OnCameraTrackingChangedListener
import org.maplibre.android.location.engine.LocationEngineCallback
import org.maplibre.android.location.engine.LocationEngineResult
import org.maplibre.android.location.modes.CameraMode
import org.maplibre.android.location.modes.RenderMode
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapLibreMapOptions
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.expressions.Expression
import org.maplibre.android.style.layers.FillExtrusionLayer
import org.maplibre.android.style.layers.FillLayer
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.SymbolLayer
import org.maplibre.android.style.sources.GeoJsonSource
import com.openodeon.app.content.MediaUrls
import com.openodeon.app.theme.Motion
import com.openodeon.core.MapData
import com.openodeon.core.MapFeatureSummary
import com.openodeon.core.MapLngLatBounds
import com.openodeon.core.mapMediaIconName
import com.openodeon.core.mapMinZoom
import com.openodeon.core.mapSelectionFilters
import com.openodeon.generated.MediaUpsert

/** How the visitor's position is followed, cycled by the locate button. */
enum class Tracking { Off, Follow, Heading }

/**
 * What a screen asks of a drawn map: move the camera to a feature, face north, show and follow
 * the visitor's position. Read [bearing] and [tracking] to draw the compass and the locate button.
 */
@Stable
class MapController {
    internal var map: MapLibreMap? = null
    internal var context: Context? = null
    internal var motion: Motion = Motion(1f)
    internal var locationColor: Int = 0

    var bearing by mutableFloatStateOf(0f)
        internal set

    /** The style is loaded and the camera placed: [focus] can run. */
    var ready by mutableStateOf(false)
        internal set
    var tracking by mutableStateOf(Tracking.Off)
        internal set

    /** The camera's limit (the map's `maxBounds`), as the canvas set it. */
    internal var limit: MapLngLatBounds? = null

    /** The limit is stretched to reach a feature drawn beyond it ([focus]). */
    private var widened = false

    private fun move(update: CameraUpdate, ms: Int) {
        val m = map ?: return
        if (motion.enabled) m.animateCamera(update, motion.ms(ms).coerceAtLeast(1)) else m.moveCamera(update)
    }

    /**
     * Brings [item] into the part of the map the sheet leaves visible ([bottomPx] hidden at the
     * bottom): an area or a path whole, a point at a zoom where it shows.
     */
    fun focus(item: MapFeatureSummary, bottomPx: Int, topPx: Int = 0) {
        val m = map ?: return
        val cam = m.cameraPosition
        val bounds = item.bounds
        val c = item.center ?: return
        reach(c.latitude, c.longitude)
        var zoom = maxOf(cam.zoom, item.minZoom + 0.5, 16.5).coerceAtMost(MAX_FOCUS_ZOOM)
        if (bounds != null && (bounds.east - bounds.west > 1e-6 || bounds.north - bounds.south > 1e-6)) {
            // An area or a path whole, but never closer than a point would be: a small stage
            // fitted to the screen loses everything around it.
            val margin = (48 * (context?.resources?.displayMetrics?.density ?: 2f)).toInt()
            val fit = m.getCameraForLatLngBounds(bounds.toLatLngBounds(), intArrayOf(margin, topPx + margin, margin, bottomPx + margin), cam.bearing, cam.tilt)
            zoom = minOf(fit?.zoom ?: zoom, zoom)
        }
        move(
            CameraUpdateFactory.newCameraPosition(
                CameraPosition.Builder().target(LatLng(c.latitude, c.longitude)).zoom(zoom).bearing(cam.bearing).tilt(cam.tilt)
                    .padding(0.0, topPx.toDouble(), 0.0, bottomPx.toDouble()).build(),
            ),
            700,
        )
    }

    /**
     * A feature beyond the camera's limit (a station, a square in town) is shown by stretching
     * the limit to reach it; [settle] shrinks it back as the camera returns.
     */
    private fun reach(latitude: Double, longitude: Double) {
        val m = map ?: return
        val l = limit ?: return
        if (l.contains(latitude, longitude, margin = 0.0) && !widened) return
        widened = true
        m.setLatLngBoundsForCameraTarget(mapLimitReaching(l, latitude, longitude).toLatLngBounds())
    }

    /**
     * After every camera move, a stretched limit shrinks to reach only where the camera now is,
     * and is the map's own again once the camera is back inside it: a gesture can always move
     * back towards the map, never further away than the feature that was shown.
     */
    internal fun settle() {
        if (!widened) return
        val m = map ?: return
        val l = limit ?: return
        val t = m.cameraPosition.target ?: return
        if (l.contains(t.latitude, t.longitude, margin = 0.0)) {
            widened = false
            m.setLatLngBoundsForCameraTarget(l.toLatLngBounds())
        } else {
            m.setLatLngBoundsForCameraTarget(mapLimitReaching(l, t.latitude, t.longitude).toLatLngBounds())
        }
    }

    /** Turns the map back to north, and stops following the heading. */
    fun faceNorth() {
        if (map == null) return
        if (tracking == Tracking.Heading) setTracking(Tracking.Follow)
        move(CameraUpdateFactory.bearingTo(0.0), 400)
    }

    /**
     * Shows the visitor's position, then follows it, then follows their heading too; the next
     * press goes back to following without heading. Only call with the location permission held.
     */
    @SuppressLint("MissingPermission")
    fun locate(bounds: MapLngLatBounds? = null, onOutside: () -> Unit = {}) {
        val m = map ?: return
        val style = m.style ?: return
        val ctx = context ?: return
        val lc = m.locationComponent
        if (!lc.isLocationComponentActivated) {
            // The default engine is MapLibre's own over the platform LocationManager: no Play services.
            lc.activateLocationComponent(
                LocationComponentActivationOptions.Builder(ctx, style)
                    .useDefaultLocationEngine(true)
                    .locationComponentOptions(
                        LocationComponentOptions.builder(ctx)
                            .foregroundTintColor(locationColor)
                            .bearingTintColor(locationColor)
                            .accuracyColor(locationColor)
                            .accuracyAlpha(0.12f)
                            .trackingAnimationDurationMultiplier(if (motion.enabled) 1f else 0.0001f)
                            .build(),
                    )
                    .build(),
            )
            lc.addOnCameraTrackingChangedListener(object : OnCameraTrackingChangedListener {
                override fun onCameraTrackingDismissed() {
                    tracking = Tracking.Off
                }

                override fun onCameraTrackingChanged(currentMode: Int) = Unit
            })
        }
        lc.isLocationComponentEnabled = true
        val next = if (tracking == Tracking.Follow) Tracking.Heading else Tracking.Follow
        if (bounds == null || tracking != Tracking.Off) return setTracking(next)
        // Far from the map (at home before the festival), following would pin the camera to the
        // edge of its bounds: the position shows if it is in view, and the visitor is told.
        val engine = lc.locationEngine ?: return setTracking(next)
        engine.getLastLocation(object : LocationEngineCallback<LocationEngineResult> {
            override fun onSuccess(result: LocationEngineResult?) {
                val l = result?.lastLocation
                if (l != null && !bounds.contains(l.latitude, l.longitude)) onOutside() else setTracking(next)
            }

            override fun onFailure(exception: Exception) = setTracking(next)
        })
    }

    @SuppressLint("MissingPermission")
    private fun setTracking(t: Tracking) {
        val lc = map?.locationComponent ?: return
        if (!lc.isLocationComponentActivated) return
        tracking = t
        when (t) {
            Tracking.Off -> lc.cameraMode = CameraMode.NONE
            Tracking.Follow -> {
                lc.renderMode = RenderMode.NORMAL
                lc.cameraMode = CameraMode.TRACKING
            }
            Tracking.Heading -> {
                lc.renderMode = RenderMode.COMPASS
                lc.cameraMode = CameraMode.TRACKING_COMPASS
            }
        }
    }
}

/** No further out than the zoom at which [bounds] fits the view; again when its size changes. */
private fun limitZoom(m: MapLibreMap, view: MapView, bounds: MapLngLatBounds) {
    fun apply() {
        val d = view.resources.displayMetrics.density
        if (view.width > 0 && view.height > 0) {
            m.setMinZoomPreference(mapMinZoom(bounds, view.width / d.toDouble(), view.height / d.toDouble()))
        }
    }
    apply()
    view.addOnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
        if (r - l != or - ol || b - t != ob - ot) apply()
    }
}

/** The closest a focused feature brings the camera. */
private const val MAX_FOCUS_ZOOM = 18.0

/** Whether a position is inside the box, with a little room around it. */
fun MapLngLatBounds.contains(latitude: Double, longitude: Double, margin: Double = 0.002): Boolean =
    latitude in (south - margin)..(north + margin) && longitude in (west - margin)..(east + margin)

/**
 * The box a map opens on, within the camera's limit: the centre stays inside [limit]
 * and the zoom never goes out past the whole of it, so features beyond it (a station, a square in
 * town) cannot all be framed; the part of the box inside [limit] is, and a box wholly outside
 * opens on [limit].
 */
fun mapOpeningBox(box: MapLngLatBounds, limit: MapLngLatBounds?): MapLngLatBounds {
    val l = limit ?: return box
    val cut = MapLngLatBounds(maxOf(box.west, l.west), maxOf(box.south, l.south), minOf(box.east, l.east), minOf(box.north, l.north))
    return if (cut.west <= cut.east && cut.south <= cut.north) cut else l
}

/** [limit] stretched just enough to hold the point (a feature, or the camera on its way back). */
fun mapLimitReaching(limit: MapLngLatBounds, latitude: Double, longitude: Double): MapLngLatBounds =
    MapLngLatBounds(minOf(limit.west, longitude), minOf(limit.south, latitude), maxOf(limit.east, longitude), maxOf(limit.north, latitude))

/** MapLibre's box from the core's. */
fun MapLngLatBounds.toLatLngBounds(): LatLngBounds = LatLngBounds.from(north, east, south, west)

/** The layers a tap can pick a feature from, in the order they are tried: what is drawn on top first. */
private val ICON_LAYERS = arrayOf("feature-selected-icon", "feature-icons", "feature-media-icons")
private val PATH_LAYERS = arrayOf("feature-selected-path", "feature-path-labels", "feature-paths")
private val AREA_LAYERS = arrayOf("feature-raised-areas", "feature-selected-area", "feature-areas", "feature-area-outlines")

/**
 * A MapLibre map of [data] drawn with [style]: the `features` source filled with the
 * map's features, uploaded icons added through the app's image loader, the camera held to the
 * map's bounds, [selected] drawn with the core's selection filters. A tap picks the feature drawn
 * there with MapLibre's own hit-testing, which holds under a tilted camera because icons keep
 * their size on screen (checked by hand: points, labels, raised and flat areas at 35° and 60°).
 *
 * The canvas is one element for TalkBack ([description]); lists beside it are the accessible
 * way to every feature. [gestures] false keeps the camera still (a preview in a scrolling
 * screen); [taps] false leaves taps to whatever is drawn over the map.
 */
@Composable
fun MapCanvas(
    data: MapData,
    style: MapStyle,
    camera: MapCamera,
    selected: String?,
    onSelect: (MapFeatureSummary?) -> Unit,
    controller: MapController,
    media: MediaUrls,
    mediaItems: Map<String, MediaUpsert>,
    motion: Motion,
    locationColor: androidx.compose.ui.graphics.Color,
    description: String,
    modifier: Modifier = Modifier,
    gestures: Boolean = true,
    taps: Boolean = true,
    rotate: Boolean = true,
    /** Pixels of the map hidden at the bottom (the sheet at its lowest, the bottom bar), for the first framing. */
    bottomPx: Int = 0,
    /** Pixels of the map hidden at the top (the status bar, buttons over the map), for the first framing. */
    topPx: Int = 0,
    /** A texture view: needed inside a scrolling list, slower full screen. */
    texture: Boolean = false,
) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val select by rememberUpdatedState(onSelect)
    val items by rememberUpdatedState(data.features.items)
    controller.motion = motion
    controller.locationColor = locationColor.toArgb()
    val view = remember(texture) {
        MapLibre.getInstance(context)
        val options = MapLibreMapOptions.createFromAttributes(context)
            .textureMode(texture)
            .logoEnabled(false)
            .attributionEnabled(false)
            .compassEnabled(false)
        MapView(context, options).apply { onCreate(null) }
    }
    DisposableEffect(lifecycle, view) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> view.onStart()
                Lifecycle.Event.ON_RESUME -> view.onResume()
                Lifecycle.Event.ON_PAUSE -> view.onPause()
                Lifecycle.Event.ON_STOP -> view.onStop()
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) view.onStart()
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) view.onResume()
        onDispose {
            lifecycle.removeObserver(observer)
            controller.map = null
            controller.ready = false
            view.onPause()
            view.onStop()
            view.onDestroy()
        }
    }
    var loaded by remember(view) { mutableStateOf<Style?>(null) }
    DisposableEffect(view, gestures, taps, rotate) {
        view.getMapAsync { m ->
            controller.map = m
            controller.context = context
            m.uiSettings.apply {
                setAllGesturesEnabled(gestures)
                isRotateGesturesEnabled = gestures && rotate
                isTiltGesturesEnabled = false
                isCompassEnabled = false
                isLogoEnabled = false
                isAttributionEnabled = false
            }
            m.addOnCameraMoveListener { controller.bearing = m.cameraPosition.bearing.toFloat() }
            m.addOnCameraIdleListener { controller.settle() }
            if (taps && gestures) {
                m.addOnMapClickListener { point ->
                    val hit = hitTest(m, m.projection.toScreenLocation(point), context.resources.displayMetrics.density)
                    select(hit?.let { id -> items.firstOrNull { it.id == id } })
                    true
                }
            }
        }
        onDispose { }
    }
    // The style: loaded once per style JSON, the camera placed on the first load only.
    var placed by remember(view, data.mapId) { mutableStateOf(false) }
    LaunchedEffect(view, style.json) {
        view.getMapAsync { m ->
            m.setStyle(Style.Builder().fromJson(style.json)) { s ->
                loaded = s
                // The camera's limit: the centre inside the bounds, the zoom no further
                // out than the whole area in this view.
                controller.limit = data.maxBounds
                data.maxBounds?.let { b ->
                    m.setLatLngBoundsForCameraTarget(b.toLatLngBounds())
                    limitZoom(m, view, b)
                }
                if (!placed) {
                    placed = true
                    place(m, view, camera, data.maxBounds, topPx, bottomPx)
                }
                view.post { controller.ready = true }
            }
        }
    }
    // The features, their uploaded icons and the selection, on the loaded style.
    LaunchedEffect(loaded, data.features.collection) {
        val s = loaded ?: return@LaunchedEffect
        (s.getSource("features") as? GeoJsonSource)?.setGeoJson(data.features.collection)
    }
    LaunchedEffect(loaded, data.features.mediaIcons, mediaItems) {
        val s = loaded ?: return@LaunchedEffect
        for (id in data.features.mediaIcons) {
            val name = mapMediaIconName(id)
            if (s.getImage(name) != null) continue
            val url = media.variant(mediaItems[id], MAP_ICON_VARIANT) ?: continue
            val bitmap = loadIcon(context, url) ?: continue
            if (s.isFullyLoaded) s.addImage(name, bitmap)
        }
    }
    LaunchedEffect(loaded, selected) {
        val s = loaded ?: return@LaunchedEffect
        for (f in mapSelectionFilters(selected)) {
            val filter = Expression.Converter.convert(f.filter)
            when (val layer = s.getLayer(f.layerId)) {
                is SymbolLayer -> layer.setFilter(filter)
                is LineLayer -> layer.setFilter(filter)
                is FillLayer -> layer.setFilter(filter)
                is FillExtrusionLayer -> layer.setFilter(filter)
                else -> Unit
            }
        }
    }
    Box(modifier.clearAndSetSemantics { contentDescription = description }) {
        AndroidView(factory = { view }, modifier = Modifier.fillMaxSize())
        if (!gestures) {
            // A still map in a scrolling screen: the view gets no touch, so a swipe scrolls the
            // screen; a tap still picks what is drawn there.
            Box(
                Modifier.fillMaxSize().pointerInput(taps) {
                    detectTapGestures { p ->
                        if (!taps) return@detectTapGestures
                        val m = controller.map ?: return@detectTapGestures
                        val hit = hitTest(m, android.graphics.PointF(p.x, p.y), context.resources.displayMetrics.density)
                        select(hit?.let { id -> items.firstOrNull { it.id == id } })
                    }
                },
            )
        }
    }
}

/** The media variant an uploaded icon is drawn from (CONTRACT.md, "The map"). */
const val MAP_ICON_VARIANT = "w128-h128-cover.png"

/** An uploaded icon as a 64 × 64 image at pixel ratio 2, from the image loader and its cache. */
private suspend fun loadIcon(context: Context, url: String): Bitmap? = withContext(Dispatchers.IO) {
    val result = SingletonImageLoader.get(context).execute(ImageRequest.Builder(context).data(url).allowHardware(false).build())
    val bitmap = (result as? SuccessResult)?.image?.toBitmap() ?: return@withContext null
    // MapLibre reads the pixel ratio from the bitmap's density: 2 is xhdpi.
    bitmap.also { it.density = DisplayMetrics.DENSITY_XHIGH }
}

/**
 * The id of the feature drawn at [p]: an icon or its label first, then a path within a finger's
 * width, then an area. Null on bare map.
 */
private fun hitTest(m: MapLibreMap, p: android.graphics.PointF, density: Float): String? {
    fun box(dp: Float) = RectF(p.x - dp * density, p.y - dp * density, p.x + dp * density, p.y + dp * density)
    fun first(rect: RectF, layers: Array<String>) =
        m.queryRenderedFeatures(rect, *layers).firstNotNullOfOrNull { f -> f.getStringProperty("id")?.takeIf { it.isNotEmpty() } }
    return first(box(4f), ICON_LAYERS) ?: first(box(12f), PATH_LAYERS) ?: first(box(1f), AREA_LAYERS)
}

/**
 * The first camera: the opening box, cut to the camera's [limit]
 * ([mapOpeningBox]), fitted into the room the bars and the sheet leave ([topPx], [bottomPx]) less
 * its padding, with its bearing and pitch, no closer than its closest zoom; then moved and zoomed
 * out until the box's four corners are inside that room, centred in it (as iOS and the website
 * do). Without a box, the style's own camera.
 */
private fun place(m: MapLibreMap, view: MapView, camera: MapCamera, limit: MapLngLatBounds?, topPx: Int, bottomPx: Int) {
    val fit = camera.fit?.let { mapOpeningBox(it, limit) }
    if (fit != null) {
        // After layout: fitting bounds into a view not yet measured zooms to nothing.
        view.post {
            val pad = (camera.padding * view.resources.displayMetrics.density).toInt()
            val first = m.getCameraForLatLngBounds(fit.toLatLngBounds(), intArrayOf(pad, topPx + pad, pad, bottomPx + pad), camera.bearing, camera.pitch)
                ?: return@post
            // The padding keeps the target in the middle of the room the bars and the sheet leave.
            val padding = doubleArrayOf(0.0, topPx.toDouble(), 0.0, bottomPx.toDouble())
            fun go(target: LatLng, zoom: Double) = m.moveCamera(
                CameraUpdateFactory.newCameraPosition(
                    CameraPosition.Builder().target(target).zoom(zoom).bearing(camera.bearing).tilt(camera.pitch).padding(padding).build(),
                ),
            )
            go(LatLng((fit.south + fit.north) / 2, (fit.west + fit.east) / 2), minOf(first.zoom, camera.maxZoom))
            val room = RectF(pad.toFloat(), (topPx + pad).toFloat(), (view.width - pad).toFloat(), (view.height - bottomPx - pad).toFloat())
            if (room.width() <= 1f || room.height() <= 1f) return@post
            val corners = listOf(LatLng(fit.south, fit.west), LatLng(fit.south, fit.east), LatLng(fit.north, fit.east), LatLng(fit.north, fit.west))
            repeat(6) {
                val pts = corners.map { m.projection.toScreenLocation(it) }
                val seen = RectF(pts.minOf { it.x }, pts.minOf { it.y }, pts.maxOf { it.x }, pts.maxOf { it.y })
                val scale = minOf(room.width() / maxOf(seen.width(), 1f), room.height() / maxOf(seen.height(), 1f))
                val slack = RectF(room).apply { inset(-1f, -1f) }
                if (scale >= 0.99f && slack.contains(seen)) return@post
                val mid = m.projection.fromScreenLocation(android.graphics.PointF(seen.centerX(), seen.centerY()))
                val zoom = minOf(m.cameraPosition.zoom + kotlin.math.log2(minOf(scale, 1f).toDouble()), camera.maxZoom)
                go(mid, zoom)
            }
        }
        return
    }
    val lat = camera.latitude ?: return
    val lng = camera.longitude ?: return
    m.moveCamera(
        CameraUpdateFactory.newCameraPosition(
            CameraPosition.Builder().target(LatLng(lat, lng)).zoom(camera.zoom ?: 15.0).bearing(camera.bearing).tilt(camera.pitch)
                .padding(0.0, topPx.toDouble(), 0.0, bottomPx.toDouble()).build(),
        ),
    )
}
