package com.openodeon.app.ui

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.blocks.iconFor
import com.openodeon.app.insights.CountShown
import com.openodeon.app.insights.LocalScreenView
import com.openodeon.app.insights.ScreenView
import com.openodeon.app.map.MapScreen
import com.openodeon.app.navigation.MoreEntry
import com.openodeon.app.navigation.LocalStackEntry
import com.openodeon.app.navigation.Navigator
import com.openodeon.app.navigation.Route
import com.openodeon.app.navigation.Tabs
import com.openodeon.app.promos.LocalPromoSeed
import com.openodeon.core.PromoDetailSlot
import com.openodeon.app.theme.LocalMotion
import com.openodeon.generated.LayoutSnapshot
import com.openodeon.generated.StatKind
import kotlin.random.Random
import com.openodeon.app.theme.LocalBrand

/** What the settings page shows and changes. */
@Immutable
data class SettingsModel(
    val enabledLocales: List<String>,
    val localeOverride: String?,
    /** The clock picked: true 24-hour, false 12-hour; null follows the device. */
    val use24h: Boolean?,
    val about: List<Pair<String, String>>,
    val actions: SettingsActions,
    /** The app's version, which the source code row names. */
    val version: String,
    val device: DeviceSettings? = null,
    val measurement: MeasurementSettings? = null,
)

/**
 * The navigation host: a bottom bar from the snapshot's tabs (and More), one back stack per tab,
 * predictive back (the page follows the gesture, then pops), transitions scaled by the theme's
 * motion and the system's animator setting.
 */
@Composable
fun Shell(snapshot: LayoutSnapshot, navigator: Navigator, more: List<MoreEntry>, settings: SettingsModel) {
    val tabs = navigator.tabs
    val motion = LocalMotion.current
    // How far the back gesture has gone, and the entry of the page it moves. A page that leaves
    // keeps where the gesture left it while it goes out; a gesture let go of brings it back.
    val backProgress = remember { Animatable(0f) }
    var backEntry by remember { mutableIntStateOf(NO_ENTRY) }
    val scope = rememberCoroutineScope()
    PredictiveBackHandler(enabled = navigator.canGoBack) { events ->
        backEntry = navigator.baseEntry
        backProgress.snapTo(0f)
        try {
            events.collect { backProgress.snapTo(it.progress) }
            navigator.pop()
        } catch (e: CancellationException) {
            scope.launch { backProgress.animateTo(0f, tween(motion.ms(160))) }
            throw e
        }
    }
    val holder = rememberSaveableStateHolder()
    // What a route held is dropped once its entry leaves every stack: opened again, it starts empty.
    val entries = navigator.entries
    var held by rememberSaveable { mutableStateOf(entries.toIntArray()) }
    LaunchedEffect(entries) {
        held.filter { it !in entries }.forEach { holder.removeState(it) }
        held = entries.toIntArray()
    }
    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = if (tabs.size > 1) WindowInsets(0) else WindowInsets.navigationBars.only(WindowInsetsSides.Bottom),
        bottomBar = {
            if (tabs.size > 1) {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
                    tabs.forEachIndexed { i, tab ->
                        val label = tab.label ?: stringResource(R.string.app_tab_more)
                        NavigationBarItem(
                            selected = navigator.currentTab == i,
                            onClick = { navigator.selectTab(i) },
                            icon = { Icon(iconFor(tab.icon), contentDescription = null) },
                            label = { TabLabel(label) },
                            modifier = Modifier.testTag(if (tab.root == Route.More) "tab.more" else "tab.${tab.id}"),
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = LocalBrand.current.primaryText,
                                selectedTextColor = LocalBrand.current.primaryText,
                                indicatorColor = MaterialTheme.colorScheme.primaryContainer,
                            ),
                        )
                    }
                }
            }
        },
    ) { padding ->
        val tab = navigator.currentTab
        // A sheet in front leaves the route under it drawn, as it was.
        val depth = navigator.baseDepth
        val route = navigator.base
        AnimatedContent(
            targetState = Shown(tab, depth, route, navigator.showing, navigator.baseEntry),
            transitionSpec = {
                val (fromTab, fromDepth) = initialState
                val (toTab, toDepth) = targetState
                val d = { ms: Int -> motion.ms(ms) }
                // Every page fills the host, so there is no size to animate between two of them: the
                // host's own height follows the keyboard at once. Animated, it lags behind a keyboard
                // that opens or closes during the transition, and the page jumps to stay centered in it.
                val pages = when {
                    !motion.enabled -> fadeIn(tween(0)) togetherWith fadeOut(tween(0))
                    fromTab != toTab -> fadeIn(tween(d(160))) togetherWith fadeOut(tween(d(120)))
                    toDepth > fromDepth -> (slideInHorizontally(tween(d(260))) { it / 3 } + fadeIn(tween(d(200)))) togetherWith fadeOut(tween(d(160)))
                    else -> fadeIn(tween(d(200))) togetherWith (slideOutHorizontally(tween(d(240))) { it / 3 } + fadeOut(tween(d(160))))
                }
                pages using null
            },
            // A route that comes back is composed under the same keys, so the holder finds what it saved.
            contentKey = { it.entry },
            label = "route",
            // Edge to edge, the window keeps its size under the keyboard: the page ends at the top of
            // it, so what is typed in, its error and the button after it scroll into view. The page
            // runs behind the tab bar, which the keyboard covers, so the whole height is taken.
            modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(WindowInsets.ime.only(WindowInsetsSides.Bottom).asPaddingValues()),
        ) { (_, d, r, showing, entry) ->
            // Gone from the screen, the page is itself again when its tab shows it next.
            DisposableEffect(entry) { onDispose { if (backEntry == entry) backEntry = NO_ENTRY } }
            Box(
                Modifier.fillMaxSize().graphicsLayer {
                    // The page follows the back gesture: it shrinks and slides toward the edge.
                    val p = if (entry == backEntry) backProgress.value else 0f
                    scaleX = 1f - 0.08f * p
                    scaleY = 1f - 0.08f * p
                    translationX = size.width * 0.08f * p
                    transformOrigin = TransformOrigin(1f, 0.5f)
                    shape = androidx.compose.foundation.shape.RoundedCornerShape((32 * p).dp)
                    clip = p > 0f
                },
            ) {
                RouteContent(r, showing, entry, holder, snapshot, isRoot = d == 1, bottom = padding, more = more, settings = settings)
            }
        }
        navigator.sheet?.let { (sheet, entry) ->
            key(entry) {
                when (sheet) {
                    is Route.Form -> FormSheet(sheet.id, entry) { if (navigator.sheet?.second == entry) navigator.pop() }
                    else -> {}
                }
            }
        }
    }
}

/** No page: stack entries start at 1 ([Navigator.entry]). */
private const val NO_ENTRY = -1

/** A tab label stops growing at 1.3× text: TalkBack still reads it whole. */
@Composable
private fun TabLabel(title: String) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(1.3f))) {
        Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The route in front, which showing of it ([Navigator.showing]) and its stack entry ([Navigator.entry]). */
private data class Shown(val tab: Int, val depth: Int, val route: Route, val showing: Int, val entry: Int)

/**
 * One route shown: a new [ScreenView] and promo seed for each [showing] (pushed, popped back to,
 * its tab selected), both kept through a rotation; it counts a screen of the app document or an
 * entity's page. What the route itself remembers (what was typed, a filter, the scroll) is saved
 * in [holder] under its stack [entry] ([LocalStackEntry]), so it is there again when the route
 * comes back while it stayed in its stack, as on iOS.
 */
@Composable
private fun RouteContent(
    route: Route,
    showing: Int,
    entry: Int,
    holder: SaveableStateHolder,
    snapshot: LayoutSnapshot,
    isRoot: Boolean,
    bottom: PaddingValues,
    more: List<MoreEntry>,
    settings: SettingsModel,
) {
    // Outside the holder and keyed by the showing, so that coming back draws them again.
    val view = rememberSaveable(showing, saver = ScreenView.saver, key = "view/$showing") { ScreenView() }
    val seed = rememberSaveable(showing, key = "seed/$showing") { Random.nextInt() }
    holder.SaveableStateProvider(entry) {
        CompositionLocalProvider(LocalScreenView provides view, LocalPromoSeed provides seed.toUInt(), LocalStackEntry provides entry) {
            RouteBody(route, snapshot, isRoot, bottom, more, settings)
        }
    }
}

@Composable
private fun RouteBody(route: Route, snapshot: LayoutSnapshot, isRoot: Boolean, bottom: PaddingValues, more: List<MoreEntry>, settings: SettingsModel) {
    when (route) {
        is Route.Screen -> {
            val found = snapshot.screens.firstOrNull { it.id == route.screenId }
            if (found == null) {
                NotFound(bottom)
            } else {
                CountShown { screen(found.id) }
                val tabs = LocalShell.current?.navigator?.tabs.orEmpty()
                ScreenPage(found, isRoot, bottom, isHome = isRoot && tabs.getOrNull(Tabs.homeIndex(snapshot, tabs))?.root == route)
            }
        }
        is Route.Session -> {
            // Its view is counted where its screen is drawn: its own, or its participant's.
            ItemScreen("sessions", route.id, PromoDetailSlot.SESSION, bottom) { SessionDetail(route.id, bottom) }
        }
        is Route.Activity -> {
            CountShown { view(StatKind.Activity, route.id) }
            ItemScreen("activities", route.id, PromoDetailSlot.ACTIVITY, bottom) { ActivityDetail(route.id, bottom) }
        }
        is Route.Participant -> {
            CountShown { view(StatKind.Participant, route.id) }
            ItemScreen("participants", route.id, PromoDetailSlot.PARTICIPANT, bottom) { ParticipantDetail(route.id, bottom) }
        }
        is Route.Place -> {
            CountShown { view(StatKind.Place, route.id) }
            ItemScreen("places", route.id, PromoDetailSlot.PLACE, bottom) { PlaceDetail(route.id, bottom) }
        }
        is Route.Article -> {
            CountShown { view(StatKind.Article, route.id) }
            InItemEdition("articles", route.id, bottom) { ArticleDetail(route.id, bottom) }
        }
        is Route.Partner -> {
            CountShown { view(StatKind.Partner, route.id) }
            InItemEdition("partners", route.id, bottom) { PartnerDetail(route.id, bottom) }
        }
        is Route.CollectionItem -> CollectionItemDetail(route.collectionKey, route.id, bottom)
        // In a sheet over the route under it (Shell); never the route drawn full screen.
        is Route.Form -> {}
        is Route.Map -> MapScreen(route.mapId, route.featureId, stringResource(R.string.app_screen_map_title), isRoot, bottom)
        Route.More -> MorePage(more, bottom)
        Route.Search -> SearchPage(bottom)
        Route.Favorites -> FavoritesPage(isRoot, bottom)
        Route.Tickets -> TicketsPage(isRoot, bottom)
        is Route.Ticket -> TicketDetail(route.id, bottom)
        Route.Settings -> SettingsPage(settings.enabledLocales, settings.localeOverride, settings.use24h, settings.about, settings.actions, settings.version, bottom, settings.device, settings.measurement)
    }
}
