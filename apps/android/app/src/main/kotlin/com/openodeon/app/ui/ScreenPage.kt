package com.openodeon.app.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Inbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openodeon.app.R
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.EmptyState
import com.openodeon.app.blocks.FavoritesOnlyButton
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.LocalLeading
import com.openodeon.app.blocks.ScheduleModeButton
import com.openodeon.app.blocks.ScheduleScreen
import com.openodeon.app.blocks.rememberScheduleFilters
import com.openodeon.app.map.MapScreen
import com.openodeon.app.promos.PromoScope
import com.openodeon.app.promos.PromoSlots
import com.openodeon.app.theme.LocalMotion
import com.openodeon.generated.HeroBlock
import com.openodeon.generated.MapBlock
import com.openodeon.generated.ScheduleBlock
import com.openodeon.generated.Screen
import com.openodeon.generated.TicketsBlock

/**
 * A screen of the snapshot, block by block, with its title in a top bar; the home tab's root
 * ([isHome]) has the event there instead ([HomeTitle]). Over an image hero the bar is clear, its
 * content white on a shade of the photo, and turns solid once the hero scrolls away; only the home
 * bar shows a title while clear. A screen that is one schedule keeps the schedule's day picker
 * under the bar. A screen with nothing to show now says so.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScreenPage(screen: Screen, isRoot: Boolean, bottom: PaddingValues, isHome: Boolean = false) {
    val env = LocalBlockEnv.current
    val shell = LocalShell.current
    val blocks = remember(screen, env.moment, env.editions) { BlockRegistry.visible(screen.blocks, env) }
    // A poster keeps its picture whole on the page's background: nothing for a clear bar to sit on.
    val hero = (blocks.firstOrNull() as? HeroBlock)?.takeIf { it.variant != "minimal" && it.variant != "poster" && it.props.imageId != null && env.lookups.media[it.props.imageId] != null }
    val schedule = blocks.singleOrNull() as? ScheduleBlock
    // A screen whose only block is a full map is the map screen.
    (blocks.singleOrNull() as? MapBlock)?.takeIf { it.variant == "full" && !env.killSwitches.isBlockOff(it.type) }?.let { map ->
        MapScreen(map.props.mapId, null, map.props.heading ?: screen.title, isRoot, bottom)
        return
    }
    val listState = rememberLazyListState()
    val back = { shell?.navigator?.pop(); Unit }
    // Every slot of the screen, drawn in one call (the blocks' own promos and their lists').
    val promos = remember(blocks, env.killSwitches, env.editions) { PromoSlots.of(blocks, env) }
    // A screen with the `sale` block has the bar of its choice over its bottom, and room for it.
    val sells = blocks.any { it is TicketsBlock && it.variant == "sale" }
    var barHeight by remember { mutableStateOf(0.dp) }
    val density = LocalDensity.current

    val screenTitle: @Composable () -> Unit = { Text(screen.title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("screen.title")) }
    val title: @Composable () -> Unit = { if (isHome) HomeTitle(screen.title) else screenTitle() }

    val list: @Composable (PaddingValues) -> Unit = { top ->
        // Under a bar that is not the home's, the first block keeps a small distance from it: the
        // bar's own height already parts them.
        val first = if (hero == null && !isHome) com.openodeon.app.theme.LocalSpacing.current.small else 0.dp
        BoxWithConstraints(Modifier.fillMaxSize()) {
            // A block that lists many items gives its rows one by one; null: the block is one item.
            val split = blocks.mapIndexed { i, b ->
                key(i, b.id) { if (BlockRegistry.splits(b, env)) BlockRegistry.parts(b, maxWidth) to BlockRegistry.gap(blocks, i, first) else null }
            }
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(top = top.calculateTopPadding(), bottom = bottom.calculateBottomPadding() + 32.dp + barHeight),
            ) {
                // The home bar says it is offline itself.
                if (hero == null && !isHome) item("offline") { OfflineBanner() }
                if (blocks.isEmpty()) {
                    item("empty") {
                        EmptyState(Icons.Rounded.Inbox, stringResource(R.string.app_screen_empty), stringResource(R.string.app_screen_emptyHint), Modifier.padding(top = 24.dp))
                    }
                }
                blocks.forEachIndexed { i, b ->
                    val id = b.id.ifEmpty { "i$i" }
                    val parts = split[i]
                    if (parts == null) {
                        item(key = id, contentType = b.type) {
                            CompositionLocalProvider(LocalLeading provides (hero != null && i == 0)) { BlockRegistry.Spaced(blocks, i, first) }
                        }
                    } else {
                        val (rows, gap) = parts
                        itemsIndexed(rows, key = { _, part -> "$id/${part.key}" }, contentType = { _, part -> part.type }) { r, part ->
                            Box(Modifier.padding(top = if (r == 0) gap else part.gap)) { part.content() }
                        }
                    }
                }
            }
        }
    }

    PromoScope(promos) {
        Box(Modifier.fillMaxSize()) {
            ScreenBody(screen, isRoot, isHome, bottom, hero, schedule, listState, title, screenTitle, list, back)
            if (sells) {
                PassSaleBar(
                    Modifier.align(Alignment.BottomCenter).padding(bottom = bottom.calculateBottomPadding())
                        .onSizeChanged { barHeight = with(density) { it.height.toDp() } },
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ScreenBody(
    screen: Screen,
    isRoot: Boolean,
    isHome: Boolean,
    bottom: PaddingValues,
    hero: HeroBlock?,
    schedule: ScheduleBlock?,
    listState: LazyListState,
    title: @Composable () -> Unit,
    screenTitle: @Composable () -> Unit,
    list: @Composable (PaddingValues) -> Unit,
    back: () -> Unit,
) {
    if (hero != null) {
        val collapsed by remember { derivedStateOf { listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > 500 } }
        StatusBarIcons(light = !collapsed)
        val scheme = MaterialTheme.colorScheme
        val fade = tween<Color>(LocalMotion.current.ms(200))
        val container by animateColorAsState(if (collapsed) scheme.surfaceContainer else scheme.surfaceContainer.copy(alpha = 0f), fade, label = "bar")
        val content by animateColorAsState(if (collapsed) scheme.onSurface else Color.White, fade, label = "barContent")
        val muted by animateColorAsState(if (collapsed) scheme.onSurfaceVariant else Color.White.copy(alpha = 0.88f), fade, label = "barMuted")
        val shade by animateFloatAsState(if (collapsed) 0f else BAR_SHADE, tween(LocalMotion.current.ms(200)), label = "barShade")
        val motion = LocalMotion.current
        OnTabAgain { listState.toTop(motion) }
        Box(Modifier.fillMaxSize().testTag("screen.${screen.id}")) {
            Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets(0))) { list(PaddingValues(0.dp)) }
            TopAppBar(
                title = { if (isHome) HomeTitle(screen.title, content, muted) else if (collapsed) screenTitle() },
                navigationIcon = { if (!isRoot) BackButton(back) },
                actions = { if (isRoot) RootActions(tint = if (isHome) content else muted) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = container, navigationIconContentColor = content, titleContentColor = content),
                modifier = Modifier.barShade(shade),
            )
        }
    } else if (schedule != null) {
        // A screen that shows one block, a schedule, is that schedule: its day picker pins under the
        // bar, which stays flat so the two read as one header. The bar holds the schedule's own
        // controls, the favorites filter and a timetable's grid/list switch, after search.
        StatusBarIcons(light = false)
        val filters = rememberScheduleFilters(schedule.id)
        Scaffold(
            modifier = Modifier.testTag("screen.${screen.id}"),
            containerColor = MaterialTheme.colorScheme.background,
            contentWindowInsets = WindowInsets(0),
            topBar = {
                TopAppBar(
                    title = title,
                    navigationIcon = { if (!isRoot) BackButton(back) },
                    actions = {
                        if (isRoot) RootActions(favorites = false, settings = false)
                        FavoritesOnlyButton(filters)
                        if (schedule.variant == "timetable") ScheduleModeButton(filters)
                        if (isRoot) RootSettingsAction()
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
                )
            },
        ) { inner ->
            Column(Modifier.padding(top = inner.calculateTopPadding())) {
                if (!isHome) OfflineBanner()
                BlockRegistry.InEdition(schedule) { ScheduleScreen(schedule, bottom, filters) }
            }
        }
    } else {
        StatusBarIcons(light = false)
        val scroll = TopAppBarDefaults.pinnedScrollBehavior()
        val motion = LocalMotion.current
        OnTabAgain {
            listState.toTop(motion)
            // The bar hears of a drag only: told here that nothing is under it any more.
            scroll.state.contentOffset = 0f
        }
        Scaffold(
            modifier = Modifier.testTag("screen.${screen.id}").nestedScroll(scroll.nestedScrollConnection),
            containerColor = MaterialTheme.colorScheme.background,
            contentWindowInsets = WindowInsets(0),
            topBar = {
                TopAppBar(
                    title = title,
                    navigationIcon = { if (!isRoot) BackButton(back) },
                    actions = { if (isRoot) RootActions() },
                    scrollBehavior = scroll,
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = MaterialTheme.colorScheme.background,
                        scrolledContainerColor = MaterialTheme.colorScheme.surfaceContainer,
                    ),
                )
            },
        ) { inner ->
            Box(Modifier.fillMaxSize().padding(top = inner.calculateTopPadding())) {
                Column { list(PaddingValues(top = 4.dp)) }
            }
        }
    }
}

/**
 * The black behind a clear bar's white title and icons. Over a white photo it composites to sRGB
 * 0.45 (relative luminance 0.17), 4.7:1 with white, before the hero's own shade under it.
 */
internal const val BAR_SHADE = 0.55f

/** [shade] black behind a clear bar, eased out over 24 dp under it. */
internal fun Modifier.barShade(shade: Float): Modifier = drawBehind {
    if (shade > 0f) {
        val height = size.height + 24.dp.toPx()
        drawRect(
            Brush.verticalGradient(0f to Color.Black.copy(alpha = shade), size.height / height * 0.6f to Color.Black.copy(alpha = shade * 0.8f), 1f to Color.Transparent, endY = height),
            size = Size(size.width, height),
        )
    }
}
