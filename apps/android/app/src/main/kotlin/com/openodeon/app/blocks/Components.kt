package com.openodeon.app.blocks

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Accessible
import androidx.compose.material.icons.automirrored.rounded.Help
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ConfirmationNumber
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Group
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Map
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Newspaper
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.Restaurant
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.ShoppingBag
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.Widgets
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import com.openodeon.app.promos.ListPromo
import androidx.compose.ui.unit.dp
import coil3.Image as CoilImage
import coil3.SingletonImageLoader
import coil3.asImage
import coil3.compose.SubcomposeAsyncImage
import coil3.request.ImageRequest
import com.openodeon.app.ui.Pictures
import com.openodeon.app.ui.ThumbHash
import coil3.compose.SubcomposeAsyncImageContent
import coil3.compose.AsyncImagePainter
import com.openodeon.app.R
import com.openodeon.app.theme.LocalMotion
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.generated.AppIcon
import com.openodeon.generated.MediaUpsert
import kotlin.math.max
import kotlin.math.roundToInt
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.brandTint

/** Horizontal page inset of blocks. */
@Composable
fun gutter(): Dp = LocalSpacing.current.gutter

/**
 * Full width, height from [ratio] (width / height) but at most [maxHeight]: `aspectRatio` with a
 * `heightIn` cap ignores the cap.
 */
fun Modifier.widthRatioCapped(ratio: Float, maxHeight: Dp): Modifier = layout { measurable, constraints ->
    val width = constraints.maxWidth
    val height = minOf((width / ratio).roundToInt(), maxHeight.roundToPx()).coerceIn(constraints.minHeight, constraints.maxHeight)
    val placeable = measurable.measure(Constraints.fixed(width, height))
    layout(width, height) { placeable.place(0, 0) }
}

/** `AppIcon` to Material Icons, one for each; an unknown icon gets a neutral one. */
fun iconFor(icon: AppIcon?): ImageVector = when (icon) {
    AppIcon.Home -> Icons.Rounded.Home
    AppIcon.Calendar -> Icons.Rounded.CalendarMonth
    AppIcon.Clock -> Icons.Rounded.Schedule
    AppIcon.Music -> Icons.Rounded.MusicNote
    AppIcon.Microphone -> Icons.Rounded.Mic
    AppIcon.People -> Icons.Rounded.Group
    AppIcon.Star -> Icons.Rounded.Star
    AppIcon.Heart -> Icons.Rounded.Favorite
    AppIcon.Map -> Icons.Rounded.Map
    AppIcon.Pin -> Icons.Rounded.Place
    AppIcon.News -> Icons.Rounded.Newspaper
    AppIcon.Info -> Icons.Rounded.Info
    AppIcon.Question -> Icons.AutoMirrored.Rounded.Help
    AppIcon.Ticket -> Icons.Rounded.ConfirmationNumber
    AppIcon.Search -> Icons.Rounded.Search
    AppIcon.Bell -> Icons.Rounded.Notifications
    AppIcon.Food -> Icons.Rounded.Restaurant
    AppIcon.Shop -> Icons.Rounded.ShoppingBag
    AppIcon.Accessibility -> Icons.AutoMirrored.Rounded.Accessible
    AppIcon.More -> Icons.Rounded.MoreHoriz
    is AppIcon.Unknown, null -> Icons.Rounded.Widgets
}

/** A stable gradient from a string, for image placeholders that still carry the theme's colours. */
@Composable
private fun placeholderBrush(seed: String): Brush {
    val scheme = MaterialTheme.colorScheme
    val h = seed.hashCode()
    val a = lerp(scheme.primary, scheme.secondary, ((h ushr 8) and 0xFF) / 255f)
    val b = lerp(scheme.secondary, scheme.primary, ((h ushr 16) and 0xFF) / 255f)
    return Brush.linearGradient(listOf(lerp(a, Color.Black, 0.05f), lerp(b, Color.Black, 0.35f)))
}

/** A media item's width over its height, when it carries both. */
val MediaUpsert.aspectRatio: Float?
    get() {
        val w = width ?: return null
        val h = height ?: return null
        return if (w > 0 && h > 0) w.toFloat() / h else null
    }

/**
 * The image of a media item ([mediaId]), at the app's width for the view. Until it has loaded the
 * view shows what there is of it ([RemoteImage]), else a gradient placeholder, which is also what
 * an item without a picture and golden tests show. [description] null: the media item's own alt
 * text; empty: decorative. With [fullScreen], a tap opens the picture in the [PictureViewer],
 * paging through the pictures of [gallery] (media ids) when it is among them.
 */
@Composable
fun MediaImage(
    mediaId: String?,
    modifier: Modifier = Modifier,
    description: String? = null,
    contentScale: ContentScale = ContentScale.Crop,
    placeholderIcon: ImageVector? = null,
    fullScreen: Boolean = false,
    gallery: List<String> = emptyList(),
) {
    val env = LocalBlockEnv.current
    val item = mediaId?.let { env.lookups.media[it] }
    val alt = description ?: item?.alt
    // The viewer's renditions cover the screen's longer side, so a zoom has pixels to show.
    val screen = LocalWindowInfo.current.containerSize.let { max(it.width, it.height) }
    BoxWithConstraints(modifier) {
        val px = with(LocalDensity.current) { maxWidth.roundToPx() }.coerceAtLeast(1)
        val viewer: (() -> Pair<List<ViewerPicture>, Int>)? = if (fullScreen && mediaId != null && item?.contentType?.startsWith("image/") == true) {
            {
                val ids = if (mediaId in gallery) gallery else listOf(mediaId)
                val pictures = ids.mapNotNull { id ->
                    val m = env.lookups.media[id]?.takeIf { it.contentType.startsWith("image/") }
                    env.media.image(m, screen)?.let { id to ViewerPicture(it, env.media.image(m, px), m?.alt) }
                }
                pictures.map { it.second } to pictures.indexOfFirst { it.first == mediaId }
            }
        } else {
            null
        }
        RemoteImage(
            env.media.image(item, px),
            alt?.ifBlank { null },
            Modifier.fillMaxSize(),
            contentScale,
            placeholderIcon,
            seed = mediaId,
            viewer = viewer,
            thumbhash = item?.thumbhash,
            thumbnail = env.media.thumbnail(item),
        )
    }
}

/**
 * A remote image by address. Until it has loaded the view shows, in this order: an image of the
 * same media file that memory holds (a list's thumbnail under a detail's header; a wider one is
 * shown as the image itself, with no request), the [thumbnail] when the disk holds it, the
 * picture of [thumbhash] (a media item's), and a sweep; without a URL, offline with nothing held
 * and in golden tests, the gradient placeholder. [onLoaded] runs once the image is drawn, never
 * for what stands in for it. With [viewer], a tap opens the [PictureViewer] on the pictures it
 * returns, at the index it returns.
 */
@Composable
fun RemoteImage(
    url: String?,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    placeholderIcon: ImageVector? = null,
    seed: String? = url,
    onLoaded: (() -> Unit)? = null,
    viewer: (() -> Pair<List<ViewerPicture>, Int>)? = null,
    thumbhash: String? = null,
    thumbnail: String? = null,
) {
    val env = LocalBlockEnv.current
    val blur = remember(thumbhash) { ThumbHash.bitmap(thumbhash) }
    val placeholder: @Composable () -> Unit = {
        if (blur != null) {
            Image(blur.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = contentScale)
        } else {
            Box(Modifier.fillMaxSize().background(placeholderBrush(seed.orEmpty())), contentAlignment = Alignment.Center) {
                if (placeholderIcon != null) Icon(placeholderIcon, null, tint = Color.White.copy(alpha = 0.6f), modifier = Modifier.size(40.dp))
            }
        }
    }
    val described = if (contentDescription.isNullOrBlank()) modifier else modifier.semantics { this.contentDescription = contentDescription }
    if (url.isNullOrBlank() || !env.loadImages) {
        Box(described) { placeholder() }
        return
    }
    var viewing by remember { mutableStateOf(false) }
    // Nothing opens while there is no picture to show.
    var drawn by remember(url) { mutableStateOf(false) }
    val tappable = if (viewer != null) modifier.clickable(enabled = drawn, onClickLabel = stringResource(R.string.app_image_open)) { viewing = true } else modifier
    if (viewing && viewer != null) {
        val (pictures, start) = remember(viewer) { viewer() }
        PictureViewer(pictures, start) { viewing = false }
    }
    val context = LocalContext.current
    val loader = remember(context) { SingletonImageLoader.get(context) }
    // The request is made once what stands in for the image is known: at once from memory, or
    // after a look at the disk for the thumbnail, which takes no request.
    fun request(address: String, standIn: CoilImage?): ImageRequest =
        ImageRequest.Builder(context).data(address).placeholder(standIn).error(standIn).build()
    val now = remember(url, thumbnail, blur, loader) {
        val held = Pictures.held(loader, url)
        when {
            held != null && held.covers -> request(held.url, null)
            held != null -> request(url, held.image)
            thumbnail == null || thumbnail == url -> request(url, blur?.asImage())
            else -> null
        }
    }
    // Held per address: a view whose address changes never shows the request of the one before.
    var late by remember(url, thumbnail, blur, loader) { mutableStateOf<ImageRequest?>(null) }
    LaunchedEffect(url, thumbnail, blur, loader) {
        if (now == null) late = request(url, thumbnail?.let { Pictures.stored(loader, context, it) } ?: blur?.asImage())
    }
    val model = now ?: late
    if (model == null) {
        Box(tappable) { if (blur != null) placeholder() else Shimmer(Modifier.fillMaxSize()) }
        return
    }
    SubcomposeAsyncImage(model = model, imageLoader = loader, contentDescription = contentDescription, contentScale = contentScale, modifier = tappable) {
        val state by painter.state.collectAsState()
        when {
            state is AsyncImagePainter.State.Success -> {
                SubcomposeAsyncImageContent()
                LaunchedEffect(Unit) { drawn = true }
                if (onLoaded != null) LaunchedEffect(Unit) { onLoaded() }
            }
            // What stands in for it, which the image fades in over.
            state.painter != null -> SubcomposeAsyncImageContent()
            state is AsyncImagePainter.State.Error -> placeholder()
            else -> Shimmer(Modifier.fillMaxSize())
        }
    }
}

/**
 * The outline of a card that is a picture with text under it, for its press highlight: the
 * picture's corners above, and below corners small enough to clear the text, which starts at the
 * card's edge.
 */
@Composable
fun pictureCardShape(): Shape {
    val radii = LocalRadii.current
    val below = radii.small.coerceAtMost(6.dp)
    return RoundedCornerShape(topStart = radii.large, topEnd = radii.large, bottomStart = below, bottomEnd = below)
}

/** A skeleton surface with a slow sweep, still when motion is off. */
@Composable
fun Shimmer(modifier: Modifier = Modifier, shape: Shape = RoundedCornerShape(0.dp)) {
    val base = MaterialTheme.colorScheme.surfaceContainerHigh
    val highlight = MaterialTheme.colorScheme.surfaceContainerLowest
    val moving = LocalBlockEnv.current.live && LocalMotion.current.enabled
    // The sweep's place is read where it is drawn: a frame of it draws again and composes nothing.
    val sweep = if (moving) {
        rememberInfiniteTransition(label = "shimmer").animateFloat(
            initialValue = -1f,
            targetValue = 2f,
            animationSpec = infiniteRepeatable(tween(1400, easing = LinearEasing), RepeatMode.Restart),
            label = "sweep",
        )
    } else {
        null
    }
    val stops = remember(highlight) { arrayOf(0f to Color.Transparent, 0.5f to highlight.copy(alpha = 0.55f), 1f to Color.Transparent) }
    Box(
        modifier.clip(shape).background(base).drawBehind {
            val x = sweep?.value ?: 0.5f
            drawRect(Brush.linearGradient(*stops, start = Offset(x * 600f - 300f, 0f), end = Offset(x * 600f + 300f, 300f)))
        },
    )
}

/**
 * A block's heading, read as a heading by TalkBack. [gap] is the space under it; a column that
 * spaces its own children passes false.
 */
@Composable
fun BlockHeading(text: String?, modifier: Modifier = Modifier, trailing: String? = null, gap: Boolean = true) {
    if (text.isNullOrBlank()) return
    Row(
        modifier.fillMaxWidth().padding(horizontal = gutter()).padding(bottom = if (gap) LocalSpacing.current.item else 0.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        Text(
            text,
            style = MaterialTheme.typography.titleLarge,
            color = MaterialTheme.colorScheme.onBackground,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        if (trailing != null) Text(trailing, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** An icon in a tinted circle, a title and a hint: empty, offline and not-found states. */
@Composable
fun EmptyState(icon: ImageVector, title: String, hint: String?, modifier: Modifier = Modifier) {
    Column(
        modifier
            .fillMaxWidth()
            .padding(horizontal = gutter())
            .clip(RoundedCornerShape(LocalRadii.current.large))
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .padding(vertical = 28.dp, horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(52.dp).clip(CircleShape).background(brandTint(LocalBrand.current.primaryIcon)), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(26.dp))
        }
        Text(
            title,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(top = 14.dp),
            textAlign = TextAlign.Center,
        )
        if (!hint.isNullOrBlank()) {
            Text(
                hint,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp),
                textAlign = TextAlign.Center,
            )
        }
    }
}

/**
 * A favorite's item id, `<kind>:<id>` (CONTRACT.md, Devices and push): what the store keeps and
 * what a later upload sends as `itemId`.
 */
object FavoriteKeys {
    fun session(id: String) = "session:$id"

    fun activity(id: String) = "activity:$id"

    fun participant(id: String) = "participant:$id"

    /** A place hearted on the map, as on iOS. */
    fun place(id: String) = "place:$id"

    /** The ids of [kind] among favorite keys. */
    fun idsOf(kind: String, keys: Collection<String>): List<String> = keys.filter { it.startsWith("$kind:") }.map { it.substringAfter(':') }
}

/** The heart toggle. [onImage] draws it on a dark disc. */
@Composable
fun FavoriteButton(itemId: String, modifier: Modifier = Modifier, onImage: Boolean = false) {
    val env = LocalBlockEnv.current
    val active = env.isFavorite(itemId)
    val tint by animateColorAsState(
        when {
            onImage -> Color.White
            active -> LocalBrand.current.primaryIcon
            else -> MaterialTheme.colorScheme.onSurfaceVariant
        },
        label = "favorite",
    )
    val label = stringResource(if (active) R.string.app_favorite_remove else R.string.app_favorite_add)
    IconButton(onClick = { env.onToggleFavorite(itemId) }, modifier = modifier.testTag("favorite.$itemId")) {
        Box(
            if (onImage) Modifier.size(36.dp).clip(CircleShape).background(Color.Black.copy(alpha = if (active) 0.55f else 0.35f)) else Modifier.size(36.dp),
            contentAlignment = Alignment.Center,
        ) {
            Icon(if (active) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder, contentDescription = label, tint = tint, modifier = Modifier.size(22.dp))
        }
    }
}

/** A small rounded label. */
@Composable
fun Pill(
    text: String,
    modifier: Modifier = Modifier,
    container: Color = MaterialTheme.colorScheme.secondaryContainer,
    content: Color = MaterialTheme.colorScheme.onSecondaryContainer,
) {
    Text(
        text,
        style = MaterialTheme.typography.labelMedium,
        color = content,
        maxLines = 1,
        modifier = modifier.clip(LocalRadii.current.pill).background(container).padding(horizontal = 10.dp, vertical = 4.dp),
    )
}

@Composable
fun IconDisc(icon: ImageVector, size: Dp = 40.dp) {
    Box(Modifier.size(size).clip(CircleShape).background(brandTint(LocalBrand.current.primaryIcon)), contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(size * 0.52f))
    }
}

/** The columns of a [TileGrid] [width] wide: as many as fit [minCell] with [gap] between them, at least [minColumns]. */
fun tileColumns(width: Dp, minCell: Dp, minColumns: Int, gap: Dp): Int = ((width + gap) / (minCell + gap)).toInt().coerceAtLeast(minColumns)

/**
 * Rows of equal cells, as many columns as fit [minCell] (at least [minColumns], [tileColumns]).
 * With [equalHeights] the cells of a row are as tall as its tallest, for cards whose texts differ.
 * A promo ([promoAt]) goes before a row.
 */
@Composable
fun <T> TileGrid(
    items: List<T>,
    minCell: Dp,
    minColumns: Int,
    modifier: Modifier = Modifier,
    equalHeights: Boolean = false,
    promoAt: (Int) -> ListPromo? = { null },
    cell: @Composable (T) -> Unit,
) {
    val spacing = LocalSpacing.current
    BoxWithConstraints(modifier.padding(horizontal = gutter())) {
        val columns = tileColumns(maxWidth, minCell, minColumns, spacing.item)
        Column(verticalArrangement = Arrangement.spacedBy(spacing.item)) {
            items.chunked(columns).forEachIndexed { r, row ->
                promoAt(r)?.let { key("promo", r) { PromoView(it.item, it.slot) } }
                // The row's intrinsic height: its cells must answer it, so a picture in one has a
                // size or an aspect ratio of its own.
                Row(if (equalHeights) Modifier.height(IntrinsicSize.Max) else Modifier, horizontalArrangement = Arrangement.spacedBy(spacing.item)) {
                    row.forEach { Box(if (equalHeights) Modifier.weight(1f).fillMaxHeight() else Modifier.weight(1f)) { cell(it) } }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** One option of a visitor filter. */
data class FilterOption(val value: String, val label: String)

/**
 * A row of chips: "All" and one per option, scrolling sideways. Fewer than two options render
 * nothing (there is nothing to filter).
 */
@Composable
fun FilterChips(
    options: List<FilterOption>,
    picked: String?,
    onPick: (String?) -> Unit,
    modifier: Modifier = Modifier,
    all: Boolean = true,
    allLabel: String = stringResource(R.string.app_filter_all),
    /** Drawn with one option: a season beside sessions in none. */
    one: Boolean = false,
) {
    if (options.size < if (one) 1 else 2) return
    Row(
        modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(PaddingValues(horizontal = gutter())),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        val colors = FilterChipDefaults.filterChipColors(
            selectedContainerColor = MaterialTheme.colorScheme.primaryContainer,
            selectedLabelColor = MaterialTheme.colorScheme.onPrimaryContainer,
        )
        if (all) FilterChip(selected = picked == null, onClick = { onPick(null) }, label = { Text(allLabel) }, colors = colors)
        options.forEach { o ->
            FilterChip(selected = picked == o.value, onClick = { onPick(if (picked == o.value) null else o.value) }, label = { Text(o.label) }, colors = colors)
        }
    }
}

/** A search field's trailing button: clears the text, and is there only while there is some. */
@Composable
fun SearchClearButton(text: String, onClear: () -> Unit) {
    if (text.isNotEmpty()) {
        IconButton(onClick = onClear, modifier = Modifier.testTag("search.clear")) {
            Icon(Icons.Rounded.Close, stringResource(R.string.app_search_clear))
        }
    }
}
