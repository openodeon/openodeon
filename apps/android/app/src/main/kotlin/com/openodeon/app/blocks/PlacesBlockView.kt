package com.openodeon.app.blocks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Directions
import androidx.compose.material.icons.rounded.Map
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.JsonArray
import com.openodeon.app.R
import com.openodeon.app.map.MapStandIn
import com.openodeon.app.map.PlacesMapView
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.navigation.Destination
import com.openodeon.app.promos.ListLayout
import com.openodeon.app.promos.ListPromo
import com.openodeon.app.promos.listPromos
import com.openodeon.core.PromoListSlot
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.generated.PlaceKind
import com.openodeon.generated.PlaceUpsert
import com.openodeon.generated.PlacesBlock
import com.openodeon.app.theme.LocalBrand

/** The heading of a place kind. */
@Composable
fun placeKindLabel(kind: PlaceKind): String = stringResource(
    when (kind) {
        PlaceKind.Venue -> R.string.app_places_kind_venue
        PlaceKind.Stage -> R.string.app_places_kind_stage
        PlaceKind.Room -> R.string.app_places_kind_room
        PlaceKind.Pitch -> R.string.app_places_kind_pitch
        else -> R.string.app_places_kind_poi
    },
)

private val KIND_ORDER = listOf(PlaceKind.Venue, PlaceKind.Stage, PlaceKind.Room, PlaceKind.Pitch, PlaceKind.Poi)

object PlacesModel {
    /**
     * The places' list as promos are placed in it ([ListLayout]), counting places: each kind's
     * group under its heading, else the grid's lines of [columns] cards, or the list's rows.
     */
    fun layout(groups: List<Pair<PlaceKind?, List<PlaceUpsert>>>, grid: Boolean, columns: Int): ListLayout = ListLayout(
        groups.map { (kind, members) ->
            when {
                kind != null -> ListLayout.Group(members.size)
                grid -> ListLayout.Lines(members.chunked(columns).map { it.size })
                else -> ListLayout.Run(members.size)
            }
        },
    )
}

/**
 * `places@1`: the places of the block's query. `grid`: cards with the picture on top; `list`: rows
 * with a square picture; `map`: the places on the edition's map ([PlacesMap]), above the
 * rows of `list`. A row with coordinates opens them in the attendee's map app.
 * `groupByKind` puts them under a heading per kind.
 */
@Composable
fun PlacesBlockView(block: PlacesBlock) {
    val places = rememberQuery(block.props.query, ItemTypes.places) ?: return
    if (places.isEmpty()) return
    val groups: List<Pair<PlaceKind?, List<PlaceUpsert>>> = if (block.props.groupByKind == true) {
        places.groupBy { if (it.kind in KIND_ORDER) it.kind else PlaceKind.Poi }.toList().sortedBy { KIND_ORDER.indexOf(it.first) }
    } else {
        listOf(null to places)
    }
    Column(verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.item)) {
        BlockHeading(block.props.heading, gap = false)
        // The maps of another edition are not drawn: there the variant is its list alone.
        if (block.variant == "map" && LocalBlockEnv.current.shown == null) {
            val located = places.filter { it.latitude != null && it.longitude != null }
            if (located.isNotEmpty()) {
                PlacesMap(
                    block,
                    Modifier.padding(horizontal = gutter()).fillMaxWidth().height(320.dp).testTag("places.map").clip(RoundedCornerShape(LocalRadii.current.large)),
                )
            }
        }
        val grid = block.variant == "grid" || block.variant == null
        val spacing = LocalSpacing.current
        val gutter = gutter()
        BoxWithConstraints {
            val columns = tileColumns(maxWidth - gutter * 2, PLACE_CELL, 2, spacing.item)
            val layout = PlacesModel.layout(groups, grid, columns)
            val placed = listPromos(block.id, PromoListSlot.PLACES, layout)
            Column(verticalArrangement = Arrangement.spacedBy(spacing.item)) {
                groups.forEachIndexed { g, (kind, members) ->
                    val run = layout.parts[g] !is ListLayout.Group
                    if (!run) placed.at(g, 0)?.let { key("promo", g) { PromoRow(it) } }
                    kind?.let { GroupHeading(placeKindLabel(it)) }
                    val promoAt = { r: Int -> if (run) placed.at(g, r) else null }
                    if (grid) PlaceGrid(members, promoAt) else PlaceList(members, promoAt)
                }
            }
        }
    }
}

/** The narrowest card of the grid. */
private val PLACE_CELL = 160.dp

@Composable
private fun PlaceGrid(places: List<PlaceUpsert>, promoAt: (Int) -> ListPromo?) {
    val env = LocalBlockEnv.current
    val radii = LocalRadii.current
    TileGrid(places, minCell = PLACE_CELL, minColumns = 2, promoAt = promoAt) { place ->
        Column(
            Modifier
                .clip(pictureCardShape())
                .testTag("place.${place.id}").clickable(role = Role.Button) { env.onOpen(Destination.Place(place.id)) },
        ) {
            MediaImage(place.imageId, Modifier.fillMaxWidth().aspectRatio(4f / 3f).clip(RoundedCornerShape(radii.large)), description = "", placeholderIcon = Icons.Rounded.Place)
            Text(
                place.name,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 8.dp, start = 2.dp, end = 2.dp),
            )
            Text(
                placeKindLabel(place.kind),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 2.dp, end = 2.dp, bottom = 4.dp),
            )
        }
    }
}

/** Rows with a square picture, a promo before a row where [promoAt] names one. */
@Composable
fun PlaceList(places: List<PlaceUpsert>, promoAt: (Int) -> ListPromo? = { null }) {
    val env = LocalBlockEnv.current
    val radii = LocalRadii.current
    val directions = stringResource(R.string.app_session_directions)
    Column {
        places.forEachIndexed { index, place ->
            val promo = promoAt(index)
            if (promo != null) key("promo", index) { PromoRow(promo, Modifier.padding(vertical = 8.dp)) }
            if (index > 0 && promo == null) HorizontalDivider(Modifier.padding(start = gutter() + 72.dp, end = gutter()), color = MaterialTheme.colorScheme.outlineVariant)
            Row(
                Modifier
                    .fillMaxWidth()
                    .testTag("place.${place.id}").clickable(role = Role.Button) { env.onOpen(Destination.Place(place.id)) }
                    .padding(start = gutter(), end = gutter() - 8.dp, top = 10.dp, bottom = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MediaImage(place.imageId, Modifier.size(56.dp).clip(RoundedCornerShape(radii.medium)), description = "", placeholderIcon = Icons.Rounded.Place)
                Column(Modifier.weight(1f).padding(horizontal = 16.dp)) {
                    Text(place.name, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    val sub = place.description?.let { MarkdownParser.excerpt(it, 120) } ?: placeKindLabel(place.kind)
                    Text(sub, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                val lat = place.latitude
                val lng = place.longitude
                if (lat != null && lng != null) {
                    IconButton(onClick = { env.onOpen(Destination.Map(lat, lng, place.name)) }) {
                        Icon(Icons.Rounded.Directions, contentDescription = directions, tint = LocalBrand.current.primaryIcon)
                    }
                }
            }
        }
    }
}

/**
 * The map of the `map` variant: the block's places on the edition's map, or alone on the
 * theme's background framed to fit when the edition has none. Golden tests get a still stand-in.
 */
@Composable
fun PlacesMap(block: PlacesBlock, modifier: Modifier) {
    val now = rememberQueryClock(block.props.query)
    val places = rememberRead(block.props.query, now) { content -> JsonArray(content.query(block.props.query, now)) }
    if (places == null) {
        MapStandIn(modifier)
        return
    }
    PlacesMapView(places, modifier)
}
