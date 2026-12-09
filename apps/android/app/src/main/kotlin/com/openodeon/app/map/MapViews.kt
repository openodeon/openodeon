package com.openodeon.app.map

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Accessible
import androidx.compose.material.icons.rounded.Power
import androidx.compose.material.icons.rounded.Apartment
import androidx.compose.material.icons.rounded.Checkroom
import androidx.compose.material.icons.rounded.ConfirmationNumber
import androidx.compose.material.icons.rounded.CropSquare
import androidx.compose.material.icons.rounded.DirectionsBus
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Payments
import androidx.compose.material.icons.rounded.SportsBar
import androidx.compose.material.icons.rounded.LocalParking
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.automirrored.rounded.Login
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.rounded.Map
import androidx.compose.material.icons.rounded.LocalHospital
import androidx.compose.material.icons.rounded.MeetingRoom
import androidx.compose.material.icons.rounded.TheaterComedy
import androidx.compose.material.icons.rounded.Festival
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.Restaurant
import androidx.compose.material.icons.rounded.Route
import androidx.compose.material.icons.rounded.SportsSoccer
import androidx.compose.material.icons.rounded.Storefront
import androidx.compose.material.icons.rounded.LocalDrink
import androidx.compose.material.icons.rounded.Wc
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import com.openodeon.app.R
import com.openodeon.app.blocks.BlockHeading
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.MediaImage
import com.openodeon.app.blocks.Shimmer
import com.openodeon.app.blocks.gutter
import com.openodeon.app.navigation.Destination
import com.openodeon.app.theme.LocalMotion
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.core.MapData
import com.openodeon.core.MapFeatureSummary
import com.openodeon.core.MapIconKind
import com.openodeon.core.MapShape
import com.openodeon.generated.MapBlock

/** What a map draws, read off the main thread; null while it loads or without a [MapSource]. */
@Composable
fun rememberMapData(mapId: String?, places: JsonArray? = null): MapData? {
    val env = LocalBlockEnv.current
    val source = env.maps ?: return null
    val placesJson = places?.toString()
    // Fixture content (golden tests) is read during composition, as queries are.
    if (env.content.immediate) return remember(source, mapId, placesJson) { source.data(mapId, placesJson) }
    val data by produceState<MapData?>(null, source, mapId, placesJson) {
        value = withContext(Dispatchers.IO) { source.data(mapId, placesJson) }
    }
    return data
}

/** The palette's tokens as the map's style uses them. */
@Composable
fun mapColors(): MapColors {
    val scheme = MaterialTheme.colorScheme
    fun hex(c: Color) = "#%06x".format(c.toArgb() and 0xFFFFFF)
    return MapColors(background = hex(scheme.background), text = hex(scheme.onBackground), primary = hex(scheme.primary), onPrimary = hex(scheme.onPrimary))
}

/** The style of [data] for MapLibre; null while it is being read (or fetched). */
@Composable
fun rememberMapStyle(data: MapData?): MapStyle? {
    val source = LocalBlockEnv.current.maps ?: return null
    val colors = mapColors()
    val style by produceState<MapStyle?>(null, source, data?.style, data?.mapId, colors) {
        val d = data ?: return@produceState
        value = source.style(d, colors)
    }
    return style
}

/**
 * A map drawn from the store: [data] on its style, or the flat stand-in where maps are not drawn
 * (golden tests) or not yet loaded. The basemap's attribution sits at the bottom start, above
 * [bottomInset]; it is a licence condition, never hidden.
 */
@Composable
fun MapFrame(
    data: MapData,
    selected: String?,
    onSelect: (MapFeatureSummary?) -> Unit,
    controller: MapController,
    description: String,
    modifier: Modifier = Modifier,
    gestures: Boolean = true,
    taps: Boolean = true,
    rotate: Boolean = true,
    texture: Boolean = false,
    /** The first camera; null: the map's own, or its features framed. */
    camera: MapCamera? = null,
    bottomInset: Dp = 0.dp,
    bottomPx: Int = 0,
    topPx: Int = 0,
    overlay: @Composable BoxScope.() -> Unit = {},
) {
    val env = LocalBlockEnv.current
    val style = if (env.drawMaps) rememberMapStyle(data) else null
    val first = remember(data, camera) { camera ?: MapCamera.of(data) }
    LaunchedEffect(env.maps, data.mapId) { env.maps?.opened() }
    Box(modifier) {
        if (style == null) {
            MapStandIn(Modifier.fillMaxSize())
        } else {
            MapCanvas(
                data = data,
                style = style,
                camera = first,
                selected = selected,
                onSelect = onSelect,
                controller = controller,
                media = env.media,
                mediaItems = env.lookups.media,
                motion = LocalMotion.current,
                locationColor = MaterialTheme.colorScheme.primary,
                description = description,
                modifier = Modifier.fillMaxSize(),
                gestures = gestures,
                taps = taps,
                rotate = rotate,
                bottomPx = bottomPx,
                topPx = topPx,
                texture = texture,
            )
        }
        overlay()
        style?.attribution?.let { Attribution(it, Modifier.align(Alignment.BottomStart).padding(bottom = bottomInset)) }
    }
}

/** A still stand-in for a map: what golden tests draw, and what shows while the style loads. */
@Composable
fun MapStandIn(modifier: Modifier = Modifier) {
    Box(modifier.background(MaterialTheme.colorScheme.surfaceContainer), contentAlignment = Alignment.Center) {
        if (LocalBlockEnv.current.drawMaps) Shimmer(Modifier.fillMaxSize())
        Icon(Icons.Rounded.Map, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(40.dp))
    }
}

/** The tile source's attribution, compact: plain text, as the server stores it (CONTRACT.md). */
@Composable
private fun Attribution(text: String, modifier: Modifier) {
    Text(
        text,
        fontSize = 10.sp,
        lineHeight = 12.sp,
        color = Color(0xFF333333),
        modifier = modifier
            .padding(4.dp)
            .clip(RoundedCornerShape(4.dp))
            .background(Color.White.copy(alpha = 0.75f))
            .padding(horizontal = 4.dp, vertical = 1.dp),
    )
}

/** The Material symbol closest to each `MapIcon`'s Lucide glyph (`MAP_ICON_GLYPHS`), for list rows; the map draws the sprite. */
fun mapIconVector(item: MapFeatureSummary): ImageVector = when (item.icon) {
    "venue" -> Icons.Rounded.Apartment
    "stage" -> Icons.Rounded.TheaterComedy
    "room" -> Icons.Rounded.MeetingRoom
    "pitch" -> Icons.Rounded.SportsSoccer
    "booth" -> Icons.Rounded.Storefront
    "info" -> Icons.Rounded.Info
    "entrance" -> Icons.AutoMirrored.Rounded.Login
    "exit" -> Icons.AutoMirrored.Rounded.Logout
    "tickets" -> Icons.Rounded.ConfirmationNumber
    "bar" -> Icons.Rounded.SportsBar
    "food" -> Icons.Rounded.Restaurant
    "water" -> Icons.Rounded.LocalDrink
    "toilets" -> Icons.Rounded.Wc
    "firstAid" -> Icons.Rounded.LocalHospital
    "accessibility" -> Icons.Rounded.Accessible
    "lockers" -> Icons.Rounded.Lock
    "charging" -> Icons.Rounded.Power
    "atm" -> Icons.Rounded.Payments
    "merch" -> Icons.Rounded.Checkroom
    "parking" -> Icons.Rounded.LocalParking
    "camping" -> Icons.Rounded.Festival
    "transport" -> Icons.Rounded.DirectionsBus
    null -> when (item.shape) {
        MapShape.LINE -> Icons.Rounded.Route
        MapShape.AREA -> Icons.Rounded.CropSquare
        MapShape.POINT -> Icons.Rounded.Place
    }
    else -> Icons.Rounded.Place
}

/** A feature's badge in a list: its icon on its colour, as the map draws it, or its uploaded icon. */
@Composable
fun MapBadge(item: MapFeatureSummary, size: Dp = 40.dp) {
    val scheme = MaterialTheme.colorScheme
    if (item.iconKind == MapIconKind.MEDIA && item.iconMediaId != null) {
        MediaImage(item.iconMediaId, Modifier.size(size).clip(CircleShape), description = "", placeholderIcon = Icons.Rounded.Place)
        return
    }
    val color = ThemeEngine.parseColor(item.color, scheme.primary)
    val on = if (item.color == null) scheme.onPrimary else if (luminance(color) > 0.5f) Color(0xFF111111) else Color.White
    Box(Modifier.size(size).clip(CircleShape).background(color), contentAlignment = Alignment.Center) {
        Icon(mapIconVector(item), null, tint = on, modifier = Modifier.size(size * 0.55f))
    }
}

private fun luminance(c: Color): Float = 0.2126f * c.red + 0.7152f * c.green + 0.0722f * c.blue

/**
 * `map@1`: `inline` is the map at a fixed height in the screen's flow, a still preview
 * a tap opens on the map screen; `full` alone on a screen is the map screen (ui/ScreenPage), and
 * among other blocks draws as `inline`.
 */
@Composable
fun MapBlockView(block: MapBlock) {
    val env = LocalBlockEnv.current
    val data = rememberMapData(block.props.mapId)
    val radii = LocalRadii.current
    val title = stringResource(R.string.app_screen_map_title)
    Column(Modifier.testTag("block.map.${block.id}")) {
        BlockHeading(block.props.heading)
        val frame = Modifier.padding(horizontal = gutter()).fillMaxWidth().height(280.dp).clip(RoundedCornerShape(radii.large)).testTag("map.inline")
        if (data == null || (data.map == null && data.features.items.isEmpty())) {
            MapStandIn(frame)
            return@Column
        }
        val controller = remember { MapController() }
        val open = { env.onOpen(Destination.EventMap(block.props.mapId, null)) }
        MapFrame(
            data = data,
            selected = null,
            onSelect = { open() },
            controller = controller,
            description = block.props.heading ?: title,
            modifier = frame,
            gestures = false,
            taps = false,
            texture = true,
        ) {
            // The preview takes no gesture: the whole frame opens the map screen.
            Box(Modifier.fillMaxSize().clickable(role = Role.Button, onClickLabel = title, onClick = open))
        }
    }
}

/** The map of a `places@1` block's `map` variant: [places] on the edition's map, a tap opening the place. */
@Composable
fun PlacesMapView(places: JsonArray, modifier: Modifier) {
    val env = LocalBlockEnv.current
    val data = rememberMapData(null, places)
    if (data == null) {
        MapStandIn(modifier.testTag("map.inline"))
        return
    }
    val controller = remember { MapController() }
    MapFrame(
        data = data,
        selected = null,
        onSelect = { item ->
            val place = item?.placeId()
            if (place != null) env.onOpen(Destination.Place(place))
            else if (item != null) env.onOpen(Destination.EventMap(data.mapId, item.id))
        },
        controller = controller,
        description = stringResource(R.string.app_screen_map_title),
        modifier = modifier.testTag("map.inline"),
        // In a scrolling screen: still, so a swipe scrolls the screen; a tap opens a place.
        gestures = false,
        texture = true,
        camera = remember(data) { MapCamera.of(data).framing(data.features.items.filter { it.placeId() != null }) },
    )
}

/** Padding that keeps content clear of [bottom]. */
internal fun PaddingValues.bottomOnly(): PaddingValues = PaddingValues(bottom = calculateBottomPadding())
