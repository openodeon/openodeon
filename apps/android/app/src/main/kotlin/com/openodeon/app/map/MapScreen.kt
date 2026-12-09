package com.openodeon.app.map

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.PredictiveBackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Directions
import androidx.compose.material.icons.rounded.Explore
import androidx.compose.material.icons.rounded.LocationSearching
import androidx.compose.material.icons.rounded.MyLocation
import androidx.compose.material.icons.rounded.Navigation
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.SearchOff
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Map
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.openodeon.app.insights.CountShown
import com.openodeon.app.R
import com.openodeon.app.blocks.CollectionSummary
import com.openodeon.app.blocks.CollectionValues
import com.openodeon.app.blocks.EmptyState
import com.openodeon.app.blocks.FilterChips
import com.openodeon.app.blocks.FilterOption
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.MarkdownParser
import com.openodeon.app.blocks.MediaImage
import com.openodeon.app.blocks.SearchClearButton
import com.openodeon.app.blocks.SessionRow
import com.openodeon.app.blocks.openSession
import com.openodeon.app.blocks.placeKindLabel
import com.openodeon.app.blocks.rememberRead
import com.openodeon.app.blocks.rememberQuery
import com.openodeon.app.content.CollectionCard
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.navigation.Links
import com.openodeon.app.theme.LocalIsDark
import com.openodeon.app.theme.LocalMotion
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.ui.LocalShell
import com.openodeon.app.ui.RootActions
import com.openodeon.app.ui.StatusBarIcons
import com.openodeon.core.MapData
import com.openodeon.core.MapFeatureSummary
import com.openodeon.generated.DataQuery
import com.openodeon.generated.DataQueryFilter
import com.openodeon.generated.PlaceKind
import com.openodeon.generated.QuerySort
import com.openodeon.generated.QuerySource
import com.openodeon.generated.QueryWhen
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.branded

/** Height of the collapsed sheet: the handle and one row (the search field, or the picked feature). */
private val PEEK = 84.dp

/**
 * The map screen: the map [mapId] (null: the edition's map) edge to edge,
 * with a sheet of three heights. Browsing, the sheet has a search over what is on the map, chips
 * of one tag kind and every named feature by `position`; a picked feature (a row, a tap on the
 * map, [initialFeature] from a link) shows its item: picture, name, description, what is on now
 * and next at a place, directions, share and its page; for a custom item, what its collection's
 * schema presents (subtitle, picture, text, a few values, its link) and its screen. Back closes the item, then lowers the sheet,
 * then leaves.
 */
@Composable
fun MapScreen(
    mapId: String?,
    initialFeature: String?,
    title: String,
    isRoot: Boolean,
    bottom: PaddingValues,
    /** Where the sheet opens; null: half with a feature, else collapsed. */
    sheetAt: SheetValue? = null,
) {
    CountShown { mapOpen() }
    val data = rememberMapData(mapId)
    val shell = LocalShell.current
    StatusBarIcons(light = LocalIsDark.current)
    if (data == null) {
        Box(Modifier.fillMaxSize().testTag("screen.map")) { MapStandIn(Modifier.fillMaxSize()) }
        return
    }
    if (data.map == null && data.features.items.isEmpty()) {
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).testTag("screen.map"), contentAlignment = Alignment.Center) {
            EmptyState(Icons.Rounded.Map, stringResource(R.string.app_map_empty), null, Modifier.padding(24.dp))
            if (!isRoot) TopButtons(isRoot, onBack = { shell?.navigator?.pop() }, Modifier.align(Alignment.TopStart))
        }
        return
    }
    MapScreenContent(data, initialFeature, title, isRoot, bottom, sheetAt)
}

@Composable
private fun MapScreenContent(data: MapData, initialFeature: String?, title: String, isRoot: Boolean, bottom: PaddingValues, sheetAt: SheetValue?) {
    val env = LocalBlockEnv.current
    val shell = LocalShell.current
    val motion = LocalMotion.current
    val scope = rememberCoroutineScope()
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val items = data.features.items
    var selectedId by rememberSaveable(data.mapId) { mutableStateOf(initialFeature) }
    val selected = items.firstOrNull { it.id == selectedId }
    var query by rememberSaveable { mutableStateOf("") }
    var chip by rememberSaveable { mutableStateOf<String?>(null) }
    val sheet = rememberMapSheetState(sheetAt ?: if (initialFeature != null) SheetValue.Half else SheetValue.Collapsed)
    val controller = remember { MapController() }

    // The store's search, over what the map draws; the names themselves are matched as typed.
    var hits by remember { mutableStateOf(emptySet<String>()) }
    LaunchedEffect(query, env.content) {
        val q = query.trim()
        if (q.isEmpty()) {
            hits = emptySet()
            return@LaunchedEffect
        }
        delay(120)
        hits = withContext(Dispatchers.IO) { env.content.search(q, 200).mapNotNull(MapSheetModel::hitKey).toSet() }
    }
    val kindLabels = PlaceKind.known.associateWith { placeKindLabel(it) }
    val chips = remember(items, env.lookups) { MapSheetModel.chips(items, env.lookups.places, env.lookups.tags) { kindLabels[it].orEmpty() } }
    val rows = remember(items, query, hits, chip, chips) { MapSheetModel.rows(items, query, hits, chip, chips) }
    // The custom items features stand for, presented from their collections' schemas.
    val custom = rememberRead(items) { content -> MapSheetModel.customCards(content, items) }.orEmpty()

    // The map under the status bar and the buttons over it (TopButtons: 6 + 48 + 6 dp).
    val density = LocalDensity.current
    val topInset = with(density) { WindowInsets.statusBars.getTop(this).toDp() }
    val topPx = with(density) { (topInset + 60.dp).roundToPx() }

    fun select(item: MapFeatureSummary?, fromMap: Boolean) {
        selectedId = item?.id
        focusManager.clearFocus()
        keyboard?.hide()
        if (item == null) return
        scope.launch {
            if (sheet.value != SheetValue.Half || !fromMap) sheet.animateTo(SheetValue.Half, motion.enabled)
        }
        controller.focus(item, sheet.hiddenAtHalf, topPx)
    }
    // A feature named by the link the screen was opened with: in view once the map is drawn.
    LaunchedEffect(controller.ready, initialFeature) {
        if (!controller.ready) return@LaunchedEffect
        items.firstOrNull { it.id == initialFeature }?.let { controller.focus(it, sheet.hiddenAtHalf, topPx) }
    }

    // Lowered, the sheet is under the keyboard: the search gives it up.
    LaunchedEffect(sheet.target) {
        if (sheet.target == SheetValue.Collapsed) focusManager.clearFocus()
    }

    // Back: the item, then the search or a raised sheet, then the screen (the shell's handler).
    val raised = sheet.value != SheetValue.Collapsed
    PredictiveBackHandler(enabled = selected != null || raised || query.isNotEmpty()) { events ->
        try {
            events.collect { }
            when {
                selected != null -> selectedId = null
                else -> {
                    query = ""
                    focusManager.clearFocus()
                    sheet.animateTo(SheetValue.Collapsed, motion.enabled)
                }
            }
        } catch (e: CancellationException) {
            throw e
        }
    }

    val bottomInset = bottom.calculateBottomPadding()
    var locationMessage by remember { mutableStateOf<LocationMessage?>(null) }
    val context = LocalContext.current
    val follow = { controller.locate(data.maxBounds) { locationMessage = LocationMessage.Outside } }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted.values.any { it }) follow() else locationMessage = LocationMessage.Denied
    }
    val locate = {
        val held = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            .any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }
        if (held) follow() else permission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
    }
    val mapName = remember(data.map) { mapName(data) } ?: title

    MapSheetLayout(
        state = sheet,
        peek = PEEK,
        topInset = topInset,
        bottomInset = bottomInset,
        background = { hiddenPx, sheetTop ->
            MapFrame(
                data = data,
                selected = selectedId,
                onSelect = { item -> if (item == null) selectedId = null else select(item, fromMap = true) },
                controller = controller,
                description = mapName,
                modifier = Modifier.fillMaxSize().testTag("map.canvas"),
                bottomInset = with(density) { (sheet.heightPx - sheetTop).coerceAtLeast(0f).toDp() },
                bottomPx = with(density) { (PEEK + bottomInset).roundToPx() },
                topPx = topPx,
            )
            TopButtons(isRoot, onBack = { shell?.navigator?.pop() }, Modifier.padding(top = 0.dp))
            // The controls ride on the sheet up to its half position, and hide above it.
            val controlsTop = sheetTop - with(density) { CONTROLS_HEIGHT.toPx() }
            AnimatedVisibility(
                visible = sheetTop >= sheet.halfPx - 1f || sheet.halfPx == 0f,
                enter = fadeIn(),
                exit = fadeOut(),
                modifier = Modifier.offset { IntOffset(0, controlsTop.toInt().coerceAtLeast(0)) }.fillMaxWidth(),
            ) {
                MapControls(controller, onLocate = locate)
            }
            locationMessage?.let { message ->
                LocationNote(
                    message = message,
                    onSettings = {
                        locationMessage = null
                        runCatching {
                            context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        }
                    },
                    onDismiss = { locationMessage = null },
                    modifier = Modifier.offset { IntOffset(0, (sheetTop - with(density) { 200.dp.toPx() }).toInt().coerceAtLeast(0)) },
                )
                LaunchedEffect(message) {
                    delay(8_000)
                    locationMessage = null
                }
            }
        },
    ) {
        val crossfade = tween<Float>(motion.ms(180))
        AnimatedContent(
            targetState = selected,
            contentKey = { it?.id },
            transitionSpec = { fadeIn(crossfade) togetherWith fadeOut(crossfade) },
            label = "sheet",
        ) { item ->
            if (item == null) {
                Browse(
                    query = query,
                    onQuery = { query = it },
                    onSearchFocus = { scope.launch { sheet.animateTo(SheetValue.Expanded, motion.enabled) } },
                    chips = chips,
                    chip = chip,
                    onChip = { chip = it },
                    rows = rows,
                    subtitle = { subtitleOf(it, chips, custom[it.id]) },
                    onPick = { select(it, fromMap = false) },
                )
            } else {
                Detail(item, data, subtitleOf(item, chips, custom[item.id], describe = false), custom[item.id], onClose = { selectedId = null })
            }
        }
    }
}

/** The map's own name, from its feed item. */
private fun mapName(data: MapData): String? = data.map?.let {
    runCatching {
        (com.openodeon.generated.OpenodeonJson.parseToJsonElement(it) as kotlinx.serialization.json.JsonObject)["name"]
            ?.let { n -> (n as kotlinx.serialization.json.JsonPrimitive).content }
    }.getOrNull()
}

/**
 * What a row says under the name: the place's tags (the chips' kind first), else its description's
 * start; a custom item's subtitle, else its text's start.
 */
@Composable
private fun subtitleOf(item: MapFeatureSummary, chips: MapChips, card: CollectionCard?, describe: Boolean = true): String? {
    val env = LocalBlockEnv.current
    if (card != null) {
        card.presentation.subtitle?.let { return it }
        if (!describe) return null
        return card.presentation.text?.let { CollectionValues.paragraphs(it).joinToString(" ").take(120) }?.takeIf { it.isNotBlank() }
    }
    val place = item.placeId()?.let { env.lookups.places[it] } ?: return null
    val tags = place.tagIds.orEmpty().mapNotNull { env.lookups.tags[it] }
        .sortedBy { if (it.kind == chips.tagKind) 0 else 1 }
        .map { it.name }
    if (tags.isNotEmpty()) return tags.joinToString(" · ")
    if (!describe) return null
    return place.description?.let { MarkdownParser.excerpt(it, 80) }?.takeIf { it.isNotBlank() }
}

/**
 * Back (when the map is pushed), floating over the map under the status bar. The root actions
 * join it only when the map is the app's one tab: with more, the other tabs' bars have them, and
 * the map keeps its own search in the sheet.
 */
@Composable
private fun TopButtons(isRoot: Boolean, onBack: () -> Unit, modifier: Modifier) {
    val oneTab = (LocalShell.current?.navigator?.tabs?.size ?: 0) <= 1
    Row(modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.statusBars).padding(horizontal = 8.dp, vertical = 6.dp)) {
        if (!isRoot) RoundButton(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.app_back), onBack)
        Spacer(Modifier.weight(1f))
        if (isRoot && oneTab) Row { RootActionsOnMap() }
    }
}

@Composable
private fun RootActionsOnMap() {
    // The shell's actions, on round surfaces so they read over any part of the map.
    Surface(shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surface.copy(alpha = 0.94f), shadowElevation = 3.dp) {
        Row { RootActions() }
    }
}

@Composable
private fun RoundButton(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, iconModifier: Modifier = Modifier) {
    Surface(onClick = onClick, shape = CircleShape, color = MaterialTheme.colorScheme.surface, shadowElevation = 3.dp, modifier = modifier.size(48.dp)) {
        Box(contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = label, tint = MaterialTheme.colorScheme.onSurface, modifier = iconModifier.size(24.dp))
        }
    }
}

/** Room for the two controls above the sheet: each 48 dp, 12 dp between them and under them. */
private val CONTROLS_HEIGHT = 120.dp

/**
 * The locate button at the end edge, just above the sheet, and over it the compass once the map
 * is turned: the locate button stays where it is when the compass comes and goes.
 */
@Composable
private fun MapControls(controller: MapController, onLocate: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().height(CONTROLS_HEIGHT).padding(start = 12.dp, end = 12.dp, bottom = 12.dp),
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.Bottom),
    ) {
        val turned = kotlin.math.abs(controller.bearing) > 0.5f && kotlin.math.abs(controller.bearing - 360f) > 0.5f
        AnimatedVisibility(turned || controller.tracking == Tracking.Heading, enter = fadeIn(), exit = fadeOut()) {
            RoundButton(Icons.Rounded.Navigation, stringResource(R.string.app_map_north), controller::faceNorth, Modifier.testTag("map.north"), iconModifier = Modifier.rotate(-controller.bearing))
        }
        val icon = when (controller.tracking) {
            Tracking.Off -> Icons.Rounded.LocationSearching
            Tracking.Follow -> Icons.Rounded.MyLocation
            Tracking.Heading -> Icons.Rounded.Explore
        }
        RoundButton(icon, stringResource(R.string.app_map_locate), onLocate, Modifier.testTag("map.locate"))
    }
}

/** What the locate button could not do. */
private enum class LocationMessage { Denied, Outside }

/**
 * Location was refused (the system settings are where it is turned back on), or the visitor is
 * far from the map, which then does not follow them to the edge of its bounds.
 */
@Composable
private fun LocationNote(message: LocationMessage, onSettings: () -> Unit, onDismiss: () -> Unit, modifier: Modifier) {
    Surface(
        modifier = modifier.padding(horizontal = 16.dp).fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.inverseSurface,
        shadowElevation = 4.dp,
    ) {
        Row(Modifier.padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            val text = if (message == LocationMessage.Denied) R.string.app_map_locationDenied else R.string.app_map_outside
            Text(stringResource(text), color = MaterialTheme.colorScheme.inverseOnSurface, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f).padding(vertical = 12.dp))
            if (message == LocationMessage.Denied) {
                TextButton(onClick = onSettings) { Text(stringResource(R.string.app_map_openSettings), color = MaterialTheme.colorScheme.inversePrimary) }
            }
            IconButton(onClick = onDismiss) { Icon(Icons.Rounded.Close, stringResource(R.string.app_back), tint = MaterialTheme.colorScheme.inverseOnSurface) }
        }
    }
}

/** Browsing: the search field, the chips, every named feature. */
@Composable
private fun Browse(
    query: String,
    onQuery: (String) -> Unit,
    onSearchFocus: () -> Unit,
    chips: MapChips,
    chip: String?,
    onChip: (String?) -> Unit,
    rows: List<MapFeatureSummary>,
    subtitle: @Composable (MapFeatureSummary) -> String?,
    onPick: (MapFeatureSummary) -> Unit,
) {
    val keyboard = LocalSoftwareKeyboardController.current
    Column(Modifier.fillMaxSize()) {
        TextField(
            value = query,
            onValueChange = onQuery,
            placeholder = { Text(stringResource(R.string.app_map_search), maxLines = 1, overflow = TextOverflow.Ellipsis) },
            leadingIcon = { Icon(Icons.Rounded.Search, null) },
            trailingIcon = { SearchClearButton(query) { onQuery("") } },
            singleLine = true,
            shape = RoundedCornerShape(28.dp),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                focusedIndicatorColor = Color.Transparent,
                unfocusedIndicatorColor = Color.Transparent,
            ).branded(),
            modifier = Modifier
                .padding(horizontal = 16.dp)
                .padding(bottom = 8.dp)
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .testTag("map.search")
                .onFocusChanged { if (it.isFocused) onSearchFocus() },
        )
        FilterChips(
            options = chips.options.map { FilterOption(it.id, it.label) },
            picked = chip,
            onPick = onChip,
            allLabel = stringResource(R.string.app_map_all),
            modifier = Modifier.padding(bottom = 4.dp),
        )
        val list = rememberLazyListState()
        LazyColumn(state = list, modifier = Modifier.weight(1f).testTag("map.list"), contentPadding = PaddingValues(bottom = 24.dp)) {
            if (rows.isEmpty()) {
                item("none") { EmptyState(Icons.Rounded.SearchOff, stringResource(R.string.app_search_no_results), null, Modifier.padding(top = 16.dp)) }
            }
            items(rows, key = { it.id }) { item ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .testTag("map.row.${item.id}")
                        .clickable(role = Role.Button) { onPick(item) }
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    MapBadge(item)
                    Column(Modifier.weight(1f).padding(start = 14.dp)) {
                        Text(item.name.orEmpty(), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        subtitle(item)?.let {
                            Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
    }
}

/** A picked feature: its item (a place, or a custom item as [card] presents it), what is on there, and what to do with it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Detail(item: MapFeatureSummary, data: MapData, subtitle: String?, card: CollectionCard?, onClose: () -> Unit) {
    val env = LocalBlockEnv.current
    val shell = LocalShell.current
    val scheme = MaterialTheme.colorScheme
    val radii = LocalRadii.current
    val place = item.placeId()?.let { env.lookups.places[it] }
    val name = item.name ?: place?.name ?: card?.presentation?.title.orEmpty()
    val link = card?.presentation?.link?.takeIf { Links.isWeb(it) }
    LazyColumn(Modifier.fillMaxSize().testTag("map.item"), contentPadding = PaddingValues(bottom = 24.dp)) {
        item("header") {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                MapBadge(item, 44.dp)
                Column(Modifier.weight(1f).padding(start = 14.dp)) {
                    Text(name, style = MaterialTheme.typography.titleLarge, color = scheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
                    subtitle?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                }
                IconButton(onClick = onClose, modifier = Modifier.testTag("map.item.close")) { Icon(Icons.Rounded.Close, stringResource(R.string.app_back)) }
            }
        }
        item("actions") {
            FlowRow(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item.center?.let { c ->
                    FilledTonalButton(onClick = { env.onOpen(Destination.Map(c.latitude, c.longitude, name)) }, modifier = Modifier.testTag("map.item.directions"), shape = radii.pill) {
                        Icon(Icons.Rounded.Directions, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.app_map_directions))
                    }
                }
                if (link != null) {
                    OutlinedButton(onClick = { env.onOpen(Destination.Web(link)) }, shape = radii.pill) {
                        Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(Links.host(link), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (shell != null) {
                    OutlinedButton(onClick = { shell.share(shareText(name, data.mapId, item, env.links)) }, shape = radii.pill) {
                        Icon(Icons.Rounded.Share, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.app_map_share))
                    }
                }
                // A place can be hearted here, and is listed with the favorites (as on iOS).
                if (place != null) {
                    com.openodeon.app.blocks.FavoriteButton(
                        com.openodeon.app.blocks.FavoriteKeys.place(place.id),
                        Modifier.testTag("map.item.favorite"),
                    )
                }
            }
        }
        (place?.imageId ?: card?.presentation?.imageId)?.takeIf { env.lookups.media[it] != null }?.let { image ->
            item("picture") {
                MediaImage(image, Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(radii.large)), contentScale = ContentScale.Crop, fullScreen = true)
            }
        }
        place?.description?.takeIf { it.isNotBlank() }?.let { d ->
            item("description") {
                Text(MarkdownParser.excerpt(d, 240), style = MaterialTheme.typography.bodyLarge, color = scheme.onSurface, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
            }
        }
        card?.presentation?.text?.let { CollectionValues.paragraphs(it) }?.takeIf { it.isNotEmpty() }?.let { paragraphs ->
            item("text") {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    paragraphs.forEach { Text(it, style = MaterialTheme.typography.bodyLarge, color = scheme.onSurface) }
                }
            }
        }
        if (card != null) {
            item("values") {
                val formats = remember(env) { Formats.of(env) }
                CollectionSummary(card, formats, maxFields = 4, modifier = Modifier.padding(horizontal = 16.dp))
            }
        }
        if (place != null) item("sessions") { NowNext(place.id) }
        val details = MapSheetModel.details(item, card) { env.lookups.places.containsKey(it) }
        if (details != null) {
            item("open") {
                HorizontalDivider(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), color = scheme.outlineVariant)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) { env.onOpen(details) }
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                        .testTag("map.item.open"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(stringResource(R.string.app_map_details), style = MaterialTheme.typography.titleMedium, color = LocalBrand.current.primaryText, modifier = Modifier.weight(1f))
                    Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = LocalBrand.current.primaryText)
                }
            }
        }
    }
}

/** What is on now and next at a place, by the core's `now` and `next` queries. */
@Composable
private fun NowNext(placeId: String) {
    val env = LocalBlockEnv.current
    val now = rememberQuery(
        remember(placeId) { DataQuery(source = QuerySource.Sessions, filter = DataQueryFilter(placeId = placeId, `when` = QueryWhen.Now), sort = QuerySort.Start) },
        ItemTypes.sessions,
    ).orEmpty()
    val next = rememberQuery(
        remember(placeId) { DataQuery(source = QuerySource.Sessions, filter = DataQueryFilter(placeId = placeId, `when` = QueryWhen.Next), sort = QuerySort.Start, limit = 1) },
        ItemTypes.sessions,
    ).orEmpty().filter { n -> now.none { it.id == n.id } }
    if (now.isEmpty() && next.isEmpty()) return
    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (now.isNotEmpty()) {
            SmallHeading(stringResource(R.string.app_map_now))
            now.forEach { s -> SessionRow(s, { env.openSession(it) }, showPlace = false) }
        }
        if (next.isNotEmpty()) {
            SmallHeading(stringResource(R.string.app_map_next))
            next.forEach { s -> SessionRow(s, { env.openSession(it) }, showPlace = false, showDay = true) }
        }
    }
}

@Composable
private fun SmallHeading(text: String) {
    Text(text, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp).semantics { heading() })
}

/** What Share sends: the name, then the app's link to the feature, or a map address without one. */
internal fun shareText(name: String, mapId: String?, item: MapFeatureSummary, links: LinkConfig = LinkConfig.build): String {
    val link = AppLinks.mapUri(links, mapId, item.id)
        ?: item.center?.let { "https://www.openstreetmap.org/?mlat=${it.latitude}&mlon=${it.longitude}#map=18/${it.latitude}/${it.longitude}" }
    return listOfNotNull(name, link).joinToString("\n")
}
