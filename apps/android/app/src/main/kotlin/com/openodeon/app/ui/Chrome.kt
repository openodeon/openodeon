package com.openodeon.app.ui

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.ConfirmationNumber
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import com.openodeon.app.R
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.tickets.LocalTickets
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Navigator
import com.openodeon.app.navigation.Route
import com.openodeon.app.theme.LocalIsDark
import com.openodeon.app.theme.Motion
import com.openodeon.generated.Moment
import java.time.LocalDate
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop
import java.time.temporal.ChronoUnit

/**
 * What pages ask of the shell. Tests provide one that records. A value: one built again with the
 * same parts is equal, and what reads [LocalShell] is not composed again for it.
 */
@Immutable
data class ShellActions(
    val navigator: Navigator,
    val open: (Destination) -> Unit,
    val share: (link: String, subject: String?) -> Unit = { _, _ -> },
    val addToCalendar: (title: String, start: java.time.Instant, end: java.time.Instant?, location: String?) -> Unit = { _, _, _, _ -> },
    /** The last sync failed: content may be older than the server's. */
    val offline: Boolean = false,
)

val LocalShell = staticCompositionLocalOf<ShellActions?> { null }

/**
 * Runs [toTop] each time the selected tab is tapped with its root in front ([Navigator.toTop]):
 * the page goes back to its top. Only a tab's root is in front then, so a page pushed over one
 * never runs it.
 */
@Composable
fun OnTabAgain(toTop: suspend () -> Unit) {
    val navigator = LocalShell.current?.navigator ?: return
    val run by rememberUpdatedState(toTop)
    LaunchedEffect(navigator) { snapshotFlow { navigator.toTop }.drop(1).collectLatest { run() } }
}

/** Back to the first row, in a scroll the person can follow unless motion is off. */
suspend fun LazyListState.toTop(motion: Motion) = if (motion.enabled) animateScrollToItem(0) else scrollToItem(0)

/** Back to the start, in a scroll the person can follow unless motion is off. */
suspend fun ScrollState.toTop(motion: Motion) {
    if (motion.enabled) animateScrollTo(0) else scrollTo(0)
}

@Composable
fun BackButton(onClick: () -> Unit) {
    IconButton(onClick = onClick) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = stringResource(R.string.app_back)) }
}

/** A round button for over images. */
@Composable
fun FloatingRoundButton(icon: ImageVector, label: String, onClick: () -> Unit) {
    IconButton(onClick = onClick) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.32f)), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = label, tint = Color.White, modifier = Modifier.size(24.dp))
        }
    }
}

/**
 * The actions of a tab's root screen: search and favorites (unless switched off), settings. A
 * schedule screen leaves [favorites] out, as its own heart, in the bar too, filters the schedule
 * and two hearts side by side would read as one thing; it draws its controls after search and
 * [RootSettingsAction] after them ([settings] off here).
 */
@Composable
fun RootActions(favorites: Boolean = true, settings: Boolean = true, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    LocalShell.current ?: return
    RootAction(Icons.Rounded.Search, stringResource(R.string.app_search), Route.Search, "open.search", tint)
    if (favorites) RootAction(Icons.Rounded.FavoriteBorder, stringResource(R.string.app_favorites_title), Route.Favorites, "open.favorites", tint)
    if (settings) RootSettingsAction(tint)
}

/**
 * Where no More tab leads to them: My tickets wherever More would offer it ([offersMyTickets]: one
 * tap from every tab at the gate, and a way in for tickets bought elsewhere), and settings.
 */
@Composable
fun RootSettingsAction(tint: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    val shell = LocalShell.current ?: return
    if (shell.navigator.tabs.any { it.root == Route.More }) return
    if (offersMyTickets()) {
        RootAction(Icons.Rounded.ConfirmationNumber, stringResource(R.string.app_tickets_title), Route.Tickets, "open.tickets", tint)
    }
    RootAction(Icons.Rounded.Settings, stringResource(R.string.app_settings), Route.Settings, "open.settings", tint)
}

@Composable
private fun RootAction(icon: ImageVector, label: String, route: Route, id: String, tint: Color) {
    val shell = LocalShell.current ?: return
    IconButton(onClick = { shell.navigator.push(route) }, modifier = Modifier.testTag(id)) { Icon(icon, contentDescription = label, tint = tint) }
}

/** The smallest the home bar draws the event's name: small enough that no name is cut. */
private val HOME_TITLE_MIN = 4.sp

/** Between the home bar's title and the first of the bar's buttons. */
private val HOME_TITLE_GAP = 12.dp

/**
 * The title of the home tab's bar: the event's name ([fallback], the screen's title, without one)
 * over a line naming its edition (where the event stands, for an edition without a name), or
 * saying that the content shown is what the device holds while the server cannot be reached. The name is always whole on its one line: one too long for
 * the bar at the title's size is drawn smaller.
 */
@Composable
fun HomeTitle(fallback: String, color: Color = MaterialTheme.colorScheme.onSurface, muted: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    val env = LocalBlockEnv.current
    val offline = LocalShell.current?.offline == true
    val formats = remember(env) { Formats.of(env) }
    val status = if (offline) stringResource(R.string.app_bar_offline) else env.event?.editionName?.takeIf { it.isNotBlank() } ?: eventStatus(env, formats)
    val style = MaterialTheme.typography.titleLarge
    // The bar gives the title all the width up to its buttons: the name stops short of them.
    Column(Modifier.padding(end = HOME_TITLE_GAP)) {
        Text(
            env.event?.name?.takeIf { it.isNotBlank() } ?: fallback,
            // The line is as high as the name is drawn, so the status stays right under a smaller one.
            style = style.copy(lineHeight = (style.lineHeight.value / style.fontSize.value).em),
            color = color,
            // A long name is drawn smaller until all of it fits the line.
            autoSize = TextAutoSize.StepBased(minFontSize = HOME_TITLE_MIN, maxFontSize = style.fontSize, stepSize = 0.5.sp),
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.testTag("screen.title").semantics { heading() },
        )
        if (status != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (offline) {
                    Icon(Icons.Rounded.CloudOff, null, tint = muted, modifier = Modifier.size(14.dp))
                    Spacer(Modifier.width(4.dp))
                }
                Text(status, style = MaterialTheme.typography.labelMedium, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("screen.status"))
            }
        }
    }
}

/**
 * Where the event stands: "Day 2 of 3" during an event of several days, else its dates. Null for
 * an event without dates (a venue).
 */
@Composable
private fun eventStatus(env: BlockEnv, formats: Formats): String? {
    val event = env.event ?: return null
    fun day(s: String?) = s?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    val start = day(event.startsOn) ?: return null
    val end = day(event.endsOn)?.takeIf { it.isAfter(start) } ?: start
    val days = ChronoUnit.DAYS.between(start, end) + 1
    val today = ChronoUnit.DAYS.between(start, formats.festivalDay(env.now())) + 1
    return if (env.moment == Moment.During && days > 1 && today in 1..days) {
        stringResource(R.string.app_bar_day, formats.number(today), formats.number(days))
    } else {
        formats.dayRange(start, end)
    }
}

/** A line saying the content shown is what the device holds, while the server cannot be reached. */
@Composable
fun OfflineBanner(modifier: Modifier = Modifier) {
    if (LocalShell.current?.offline != true) return
    Row(
        modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.CloudOff, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.app_offline), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** Light status bar icons over imagery, the theme's otherwise. */
@Composable
fun StatusBarIcons(light: Boolean) {
    val activity = LocalActivity.current ?: return
    val view = LocalView.current
    val dark = LocalIsDark.current
    SideEffect {
        WindowCompat.getInsetsController(activity.window, view).isAppearanceLightStatusBars = !light && !dark
    }
}
