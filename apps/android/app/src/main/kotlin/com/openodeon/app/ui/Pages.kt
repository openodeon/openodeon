package com.openodeon.app.ui

import com.openodeon.app.tickets.LocalTickets
import com.openodeon.app.tickets.LocalTicketActions
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ConfirmationNumber
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.pluralStringResource
import kotlinx.coroutines.launch
import com.openodeon.app.device.DeviceState
import com.openodeon.app.device.DeviceStatus
import com.openodeon.app.reminders.ReminderPlan
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.openodeon.app.blocks.PromoRow
import com.openodeon.app.promos.PromoScope
import com.openodeon.app.promos.PromoSlots
import com.openodeon.app.promos.screenPromos
import com.openodeon.core.PromoListSlot
import com.openodeon.app.R
import com.openodeon.app.blocks.EmptyState
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.GroupHeading
import com.openodeon.app.blocks.IconDisc
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.PeopleList
import com.openodeon.app.blocks.SessionRow
import com.openodeon.app.blocks.openSession
import com.openodeon.app.blocks.gutter
import com.openodeon.app.blocks.iconFor
import com.openodeon.app.blocks.rememberItems
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.MoreEntry
import com.openodeon.app.navigation.Route
import com.openodeon.app.theme.LocalMotion
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import java.util.Locale
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.tickets.DeviceTicket
import com.openodeon.app.content.decodeEach
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.material3.Button
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width

/**
 * A page of the shell with a plain top bar: back, unless it is a tab's root. [grouped]: a list of
 * settings as the system's own, [RowGroup]s on the theme's surface.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ShellPage(title: String, isRoot: Boolean, bottom: PaddingValues, grouped: Boolean = false, content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit) {
    val shell = LocalShell.current
    val color = if (grouped) MaterialTheme.colorScheme.surfaceContainer else MaterialTheme.colorScheme.background
    StatusBarIcons(light = false)
    val list = rememberLazyListState()
    val motion = LocalMotion.current
    OnTabAgain { list.toTop(motion) }
    Scaffold(
        containerColor = color,
        contentWindowInsets = WindowInsets(0),
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("screen.title")) },
                navigationIcon = { if (!isRoot) BackButton { shell?.navigator?.pop() } },
                actions = { if (isRoot) RootActions() },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = color),
            )
        },
    ) { inner ->
        LazyColumn(
            state = list,
            contentPadding = PaddingValues(top = inner.calculateTopPadding() + if (grouped) 8.dp else 4.dp, bottom = bottom.calculateBottomPadding() + 32.dp),
            verticalArrangement = Arrangement.spacedBy(if (grouped) 24.dp else LocalSpacing.current.item),
            content = content,
        )
    }
}

/**
 * A group of rows of a grouped [ShellPage], like the More tab's and the settings': a card on the
 * theme's raised surface with a separator between [rows], a [header] above it and a [footer]
 * below it, outside. [dividerInset]: where separators start, past a row's icon when its rows have one.
 * [selectable]: its rows are the choices of one question.
 */
@Composable
fun RowGroup(rows: List<@Composable () -> Unit>, header: String? = null, footer: String? = null, dividerInset: Dp = 16.dp, selectable: Boolean = false, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(LocalRadii.current.medium)
    Column(modifier.fillMaxWidth().padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(7.dp)) {
        if (!header.isNullOrEmpty()) {
            Text(
                header.uppercase(LocalBlockEnv.current.locale),
                style = MaterialTheme.typography.labelMedium,
                color = colors.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp).semantics { heading() },
            )
        }
        Column(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(colors.surfaceContainerLowest)
                // A theme whose raised surface is its surface still shows where a group ends.
                .then(if (colors.surfaceContainerLowest == colors.surfaceContainer) Modifier.border(1.dp, colors.outlineVariant, shape) else Modifier)
                .then(if (selectable) Modifier.selectableGroup() else Modifier),
        ) {
            rows.forEachIndexed { i, row ->
                row()
                if (i < rows.lastIndex) HorizontalDivider(Modifier.padding(start = dividerInset), color = colors.outlineVariant)
            }
        }
        if (!footer.isNullOrEmpty()) {
            Text(footer, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp))
        }
    }
}

/** The width of the column a row's icon is centered in. */
private val ICON_COLUMN = 28.dp

/** The separator inset of rows with an icon: the title's leading edge. */
internal val ICON_DIVIDER_INSET = 16.dp + ICON_COLUMN + 14.dp

/**
 * A row's leading icon: the glyph alone in the text color, centered in a column of one width so
 * titles line up. It takes no color from the brand, so it reads the same on every theme.
 */
@Composable
private fun RowIcon(icon: ImageVector) {
    Box(Modifier.size(ICON_COLUMN), contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(24.dp))
    }
}

/**
 * A row of a [RowGroup]: an optional [icon], a [title] (and a line under it), and what is on the
 * trailing side (a value, a check, a chevron). The caller's [modifier] makes it clickable.
 */
@Composable
internal fun GroupRow(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: ImageVector? = null,
    titleColor: Color = MaterialTheme.colorScheme.onSurface,
    trailing: @Composable () -> Unit = {},
) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        icon?.let { RowIcon(it) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = titleColor)
            if (!subtitle.isNullOrEmpty()) Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        trailing()
    }
}

/** A [GroupRow]'s chevron: the row opens a screen. */
@Composable
internal fun RowChevron() {
    Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(22.dp))
}

@Composable
private fun NavRow(icon: ImageVector, label: String, id: String, onClick: () -> Unit) {
    GroupRow(label, Modifier.testTag(id).clickable(role = Role.Button, onClick = onClick), icon = icon) { RowChevron() }
}

/**
 * My tickets is offered where the install can hold tickets: claimed ones, links waiting, or a sale
 * of the event's own.
 */
@Composable
fun offersMyTickets(): Boolean {
    val state = LocalTickets.current ?: return false
    return state.tickets.isNotEmpty() || state.pending > 0 || LocalBlockEnv.current.event?.ticketsUrl != null
}

/**
 * The More tab: My tickets first while the install can hold tickets ([MoreTicketsGroup], with
 * today's ticket), then the promo of its `more` slot, the snapshot's `more` entries in a group, and
 * favorites and settings in another.
 */
@Composable
fun MorePage(entries: List<MoreEntry>, bottom: PaddingValues) {
    PromoScope(PromoSlots.more) { MoreList(entries, bottom) }
}

@Composable
private fun MoreList(entries: List<MoreEntry>, bottom: PaddingValues) {
    val shell = LocalShell.current
    val promo = screenPromos(PromoSlots.MORE, PromoSlots.more.single().request)[0]
    val offersTickets = offersMyTickets()
    val tickets = LocalTickets.current?.tickets.orEmpty()
    val today = rememberTodayTickets()
    val env = LocalBlockEnv.current
    val count = remember(tickets, env) { com.openodeon.app.tickets.TicketRules.current(tickets, env.now()) }
    ShellPage(stringResource(R.string.app_tab_more), isRoot = true, bottom, grouped = true) {
        if (offersTickets) item("tickets") { MoreTicketsGroup(today, count) }
        promo?.let { item("promo") { PromoRow(it) } }
        if (entries.isNotEmpty()) {
            item("entries") {
                RowGroup(
                    entries.map { e -> { NavRow(iconFor(e.icon), e.label, "more.${e.id}") { shell?.navigator?.push(Route.Screen(e.screenId)) } } },
                    dividerInset = ICON_DIVIDER_INSET,
                )
            }
        }
        item("own") {
            RowGroup(
                buildList<@Composable () -> Unit> {
                    add { NavRow(Icons.Rounded.FavoriteBorder, stringResource(R.string.app_favorites_title), "more.favorites") { shell?.navigator?.push(Route.Favorites) } }
                    add { NavRow(Icons.Rounded.Settings, stringResource(R.string.app_settings), "more.settings") { shell?.navigator?.push(Route.Settings) } }
                },
                dividerInset = ICON_DIVIDER_INSET,
            )
        }
    }
}

/** The install's tickets usable today ([com.openodeon.app.tickets.TicketRules.today]), the next first. */
@Composable
private fun rememberTodayTickets(): List<DeviceTicket> {
    val env = LocalBlockEnv.current
    val tickets = LocalTickets.current?.tickets.orEmpty()
    if (tickets.isEmpty()) return emptyList()
    val types = com.openodeon.app.blocks.rememberRead("ticket-types") {
        it.ticketTypes().decodeEach(com.openodeon.generated.TicketTypeItem.serializer())
    }.orEmpty()
    val formats = remember(env) { Formats.of(env) }
    return remember(tickets, types, env) {
        com.openodeon.app.tickets.TicketRules.today(tickets, types, env.event?.startsOn, env.event?.endsOn, env.now()) { formats.festivalDay(it).toString() }
    }
}

/**
 * The first group of More while the install can hold tickets ([offersMyTickets]): My tickets, with
 * how many tickets are still to use ([count]), and under it, while one is usable today ([today]),
 * what it is, when and where, and Show ticket, which opens its code. With several today, the next
 * by time; the others are in My tickets.
 *
 * Tags: `more.tickets` (the row), `more.tickets.today` (Show ticket).
 */
@Composable
fun MoreTicketsGroup(today: List<DeviceTicket>, count: Int) {
    val shell = LocalShell.current
    RowGroup(
        buildList<@Composable () -> Unit> {
            add {
                GroupRow(
                    stringResource(R.string.app_tickets_title),
                    Modifier.testTag("more.tickets").clickable(role = Role.Button) { shell?.navigator?.push(Route.Tickets) },
                    icon = Icons.Rounded.ConfirmationNumber,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (count > 0) Text("$count", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(end = 8.dp))
                        RowChevron()
                    }
                }
            }
            today.firstOrNull()?.let { ticket -> add { TodayTicket(ticket) } }
        },
        dividerInset = ICON_DIVIDER_INSET,
    )
}

/** Today's ticket under My tickets: "Today · 21:00 · Main stage", what it is, and Show ticket. */
@Composable
private fun TodayTicket(ticket: DeviceTicket) {
    val env = LocalBlockEnv.current
    val shell = LocalShell.current
    val formats = remember(env) { Formats.of(env) }
    val scheme = MaterialTheme.colorScheme
    val brand = LocalBrand.current
    val title = ticket.session?.title?.takeIf { it.isNotBlank() } ?: ticket.name
    val start = formats.parse(ticket.session?.startsAt)
    val line = listOfNotNull(
        stringResource(R.string.app_tickets_today),
        start?.let { formats.time(it) } ?: stringResource(R.string.app_tickets_allDay),
        ticket.session?.placeName?.takeIf { start != null && it.isNotBlank() },
    ).joinToString(" · ")
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(line.uppercase(env.locale), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = brand.primaryText)
            Text(title, style = MaterialTheme.typography.titleMedium, color = scheme.onSurface)
            if (ticket.session != null && ticket.name.isNotBlank() && ticket.name != title) {
                Text(ticket.name, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
            }
        }
        Button(
            onClick = { shell?.navigator?.push(Route.Ticket(ticket.id)) },
            shape = LocalRadii.current.pill,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("more.tickets.today"),
        ) {
            Icon(Icons.Rounded.QrCode2, null, Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(stringResource(R.string.app_tickets_show))
        }
    }
}

/**
 * My schedule: the favorite sessions by festival day, then the favorite activities, then the
 * favorite participants and places,
 * with the promo of its `favorites` slot above a section's heading (the first one above the
 * screen's first heading), or above its message when nothing is saved.
 */
@Composable
fun FavoritesPage(isRoot: Boolean, bottom: PaddingValues) {
    PromoScope(PromoSlots.favorites) { FavoritesList(isRoot, bottom) }
}

@Composable
private fun FavoritesList(isRoot: Boolean, bottom: PaddingValues) {
    val env = LocalBlockEnv.current
    val sessionIds = com.openodeon.app.blocks.FavoriteKeys.idsOf("session", env.favorites).sorted()
    val sessions = rememberItems("sessions", sessionIds, ItemTypes.sessions).orEmpty()
    val formats = remember(env) { Formats.of(env) }
    val byDay = sessions.sortedBy { it.startsAt ?: it.day ?: "" }.groupBy { formats.sessionDay(it.startsAt, it.day) }
    val activityIds = com.openodeon.app.blocks.FavoriteKeys.idsOf("activity", env.favorites).sorted()
    val activities = rememberItems("activities", activityIds, ItemTypes.activities).orEmpty().sortedWith(compareBy({ it.position }, { it.id }))
    val people = com.openodeon.app.blocks.FavoriteKeys.idsOf("participant", env.favorites)
        .mapNotNull { env.lookups.participants[it] }
        .sortedBy { it.sortName ?: it.name }
    // Places hearted on the map.
    val placeIds = com.openodeon.app.blocks.FavoriteKeys.idsOf("place", env.favorites).sorted()
    val places = rememberItems("places", placeIds, ItemTypes.places).orEmpty().sortedBy { it.position }
    val title = stringResource(R.string.app_favorites_title)
    // The sections shown, in order, by their rows: each day's sessions, the activities, the people, the places.
    val groups = byDay.values.map { it.size } + listOfNotNull(activities.size.takeIf { it > 0 }, people.size.takeIf { it > 0 }, places.size.takeIf { it > 0 })
    val promos = screenPromos(PromoSlots.FAVORITES, PromoSlots.messageOrGroups(PromoListSlot.FAVORITES, groups))
    fun LazyListScope.promoBefore(index: Int) {
        promos[index]?.let { item("promo-$index") { PromoRow(it, Modifier.padding(vertical = 8.dp)) } }
    }
    // No item while notifications are on: an empty one would still take the list's spacing.
    val notificationsOff = LocalNotificationsOff.current != null
    ShellPage(title, isRoot, bottom) {
        var group = 0
        if (sessions.isEmpty() && activities.isEmpty() && people.isEmpty() && places.isEmpty()) {
            promoBefore(0)
            item("empty") {
                EmptyState(Icons.Rounded.FavoriteBorder, stringResource(R.string.app_favorites_empty), stringResource(R.string.app_favorites_empty_hint), Modifier.padding(top = 16.dp))
            }
        }
        // A saved session without its reminder: said where it is missed.
        if (notificationsOff && sessions.isNotEmpty()) item("push-off") { NotificationsOffRow(stringResource(R.string.app_push_off_favorites)) }
        byDay.forEach { (day, list) ->
            promoBefore(group++)
            item("d-$day") {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    day?.let { GroupHeading(formats.dayLabel(it)) }
                    Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        list.forEach { s -> SessionRow(s, { env.openSession(it) }) }
                    }
                }
            }
        }
        if (activities.isNotEmpty()) {
            promoBefore(group++)
            item("activities") {
                Column {
                    GroupHeading(com.openodeon.app.blocks.activitiesName())
                    com.openodeon.app.blocks.ActivityList(activities)
                }
            }
        }
        if (people.isNotEmpty()) {
            promoBefore(group++)
            item("people") {
                Column {
                    GroupHeading(stringResource(R.string.app_favorites_people))
                    PeopleList(people)
                }
            }
        }
        if (places.isNotEmpty()) {
            promoBefore(group++)
            item("places") {
                Column {
                    GroupHeading(stringResource(R.string.app_search_kind_places))
                    com.openodeon.app.blocks.PlaceList(places)
                }
            }
        }
    }
}

/** What settings change (the language, the clock), and the source code's page. */
@Immutable
data class SettingsActions(
    val setLocale: (String?) -> Unit,
    /** True 24-hour, false 12-hour; null follows the device. */
    val setUse24h: (Boolean?) -> Unit,
    val openSourceCode: () -> Unit,
)

/** openodeon's repository: the source openodeon Go names, which has no build manifest (LICENSE-APP-STORE). */
const val SOURCE_CODE_URL = "https://github.com/openodeon/openodeon"

/** Notifications, reminders and the server's copy of this install's data, in settings. */
@Immutable
data class DeviceSettings(
    val state: DeviceState,
    /** The permission can still be asked for in a system dialog; else system settings. */
    val canAsk: Boolean,
    val requestPermission: () -> Unit,
    val openSystemSettings: () -> Unit,
    val setLeadMinutes: (Int?) -> Unit,
    /** False when the server could not be reached. */
    val deleteData: suspend () -> Boolean,
    /** After a deletion: sync with the server again. */
    val resume: suspend () -> Unit,
)

/**
 * The event's statistics in settings, present while the app's `measurement` is not off:
 * the privacy text's sentence about them, and the switch when the event offers one.
 */
@Immutable
data class MeasurementSettings(
    val switchShown: Boolean,
    val on: Boolean,
    /** Off deletes what was counted and not yet sent. */
    val setOn: (Boolean) -> Unit,
)

/**
 * Settings: the language among the event's enabled locales (or the device's), the clock times
 * are written on (the device's, 12-hour or 24-hour), notifications and
 * reminders, privacy (the statistics and deleting this install's data on the server), and about:
 * the app's version, its content's and where its source is.
 */
@Composable
fun SettingsPage(
    enabledLocales: List<String>,
    localeOverride: String?,
    use24h: Boolean?,
    about: List<Pair<String, String>>,
    actions: SettingsActions,
    /** The app's version, which the source code row names. */
    version: String,
    bottom: PaddingValues,
    device: DeviceSettings? = null,
    measurement: MeasurementSettings? = null,
) {
    ShellPage(stringResource(R.string.app_settings), isRoot = false, bottom, grouped = true) {
        item("lang") {
            RowGroup(
                buildList<@Composable () -> Unit> {
                    add { Choice(stringResource(R.string.app_settings_languageDevice), localeOverride == null) { actions.setLocale(null) } }
                    enabledLocales.forEach { tag ->
                        val locale = Locale.forLanguageTag(tag)
                        val name = locale.getDisplayName(locale).replaceFirstChar { it.titlecase(locale) }
                        add { Choice(name, localeOverride.equals(tag, ignoreCase = true)) { actions.setLocale(tag) } }
                    }
                },
                header = stringResource(R.string.app_settings_language),
                selectable = true,
                modifier = Modifier.testTag("settings.language"),
            )
        }
        item("time") {
            RowGroup(
                listOf(
                    { Choice(stringResource(R.string.app_settings_timeFormat_auto), use24h == null) { actions.setUse24h(null) } },
                    { Choice(stringResource(R.string.app_settings_timeFormat_h12), use24h == false) { actions.setUse24h(false) } },
                    { Choice(stringResource(R.string.app_settings_timeFormat_h24), use24h == true) { actions.setUse24h(true) } },
                ),
                header = stringResource(R.string.app_settings_timeFormat),
                selectable = true,
                modifier = Modifier.testTag("settings.timeFormat"),
            )
        }
        if (device != null) deviceSections(device)
        privacySection(device, measurement)
        item("about") {
            RowGroup(
                about.map<Pair<String, String>, @Composable () -> Unit> { (label, value) ->
                    {
                        GroupRow(label, Modifier.semantics(mergeDescendants = true) {}) {
                            Text(value, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                } + { SourceCodeRow(version, actions.openSourceCode) },
                header = stringResource(R.string.app_settings_about),
            )
        }
    }
}

/** The app's source code (LICENSE-APP-STORE): the openodeon release it is built from; opens its exact source. */
@Composable
private fun SourceCodeRow(version: String, open: () -> Unit) {
    GroupRow(
        stringResource(R.string.app_settings_sourceCode),
        Modifier.testTag("settings.sourceCode").clickable(role = Role.Button, onClick = open),
        subtitle = stringResource(R.string.app_settings_sourceCode_detail, version),
    ) {
        Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
    }
}

private fun LazyListScope.deviceSections(device: DeviceSettings) {
    val s = device.state
    item("notif") {
        RowGroup(
            listOf {
                Column(Modifier.testTag("settings.push").fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        stringResource(if (s.notificationsAllowed) R.string.app_push_status_on else R.string.app_push_status_off),
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    if (!s.notificationsAllowed) {
                        if (device.canAsk) {
                            OutlinedButton(onClick = device.requestPermission, modifier = Modifier.testTag("settings.push.turnOn")) { Text(stringResource(R.string.app_push_turnOn)) }
                        } else {
                            Text(stringResource(R.string.app_push_denied_hint), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            OutlinedButton(onClick = device.openSystemSettings, modifier = Modifier.testTag("settings.push.openSettings")) { Text(stringResource(R.string.app_push_openSettings)) }
                        }
                    }
                }
            },
            header = stringResource(R.string.app_push_title),
        )
    }
    item("lead") {
        RowGroup(
            ReminderPlan.LEAD_CHOICES.map<Int, @Composable () -> Unit> { m ->
                { Choice(pluralStringResource(R.plurals.app_reminders_minutesBefore, m, m), s.leadMinutes == m) { device.setLeadMinutes(m) } }
            } + { Choice(stringResource(R.string.app_reminders_off), s.leadMinutes == null) { device.setLeadMinutes(null) } },
            header = stringResource(R.string.app_reminders_leadTime),
            selectable = true,
            modifier = Modifier.testTag("settings.reminders"),
        )
    }
}

/**
 * What the app counts and deleting this install's data on the event's server: the switch when the
 * event offers one, the deletion, and under the group what the app counts.
 */
private fun LazyListScope.privacySection(device: DeviceSettings?, measurement: MeasurementSettings?) {
    val server = device?.takeIf { it.state.device != DeviceStatus.Unavailable }
    if (server == null && measurement == null) return
    val rows = buildList<@Composable () -> Unit> {
        if (measurement?.switchShown == true) add { SwitchRow(stringResource(R.string.app_measurement_switch), measurement.on, "settings.measurement", measurement.setOn) }
        if (server != null) add { if (server.state.device == DeviceStatus.Paused) ResumeRow(server) else DeleteDataRow(server) }
    }
    item("privacy") {
        if (rows.isEmpty()) {
            // Counted, with no switch and no server copy: the sentence about it stands alone.
            Column(Modifier.fillMaxWidth().padding(horizontal = gutter() + 16.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                Text(
                    stringResource(R.string.app_privacy_title).uppercase(LocalBlockEnv.current.locale),
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.semantics { heading() },
                )
                Text(stringResource(R.string.app_privacy_measurement), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            RowGroup(rows, header = stringResource(R.string.app_privacy_title), footer = if (measurement != null) stringResource(R.string.app_privacy_measurement) else null)
        }
    }
}

@Composable
private fun SwitchRow(label: String, checked: Boolean, id: String, onChange: (Boolean) -> Unit) {
    GroupRow(label, Modifier.testTag(id).toggleable(value = checked, onValueChange = onChange, role = Role.Switch)) {
        Switch(checked = checked, onCheckedChange = null)
    }
}

/** After a deletion the install stays off the server until the attendee asks for it again. */
@Composable
private fun ResumeRow(device: DeviceSettings) {
    val scope = rememberCoroutineScope()
    Column(
        Modifier
            .fillMaxWidth()
            .testTag("settings.privacy.resume")
            .clickable(role = Role.Button) { scope.launch { device.resume() } }
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(stringResource(R.string.app_privacy_resume), style = MaterialTheme.typography.bodyLarge, color = LocalBrand.current.primaryText)
        Text(stringResource(R.string.app_privacy_delete_done), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** "Delete my data on this event's server", confirmed in a dialog; the outcome shows below. */
@Composable
private fun DeleteDataRow(device: DeviceSettings) {
    var confirming by rememberSaveable { mutableStateOf(false) }
    var outcome by rememberSaveable { mutableStateOf<Boolean?>(null) }
    var working by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(
        Modifier
            .fillMaxWidth()
            .testTag("settings.privacy.delete")
            .clickable(enabled = !working, role = Role.Button) { confirming = true }
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(stringResource(R.string.app_privacy_delete_title), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.error)
        Text(stringResource(R.string.app_privacy_hint), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        outcome?.let { ok ->
            Text(
                stringResource(if (ok) R.string.app_privacy_delete_done else R.string.app_privacy_delete_failed),
                style = MaterialTheme.typography.bodyMedium,
                color = if (ok) LocalBrand.current.primaryText else MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
    }
    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text(stringResource(R.string.app_privacy_delete_title)) },
            text = { Text(stringResource(R.string.app_privacy_delete_message)) },
            confirmButton = {
                TextButton(colors = BrandDefaults.textButtonColors(), onClick = {
                    confirming = false
                    working = true
                    scope.launch {
                        outcome = device.deleteData()
                        working = false
                    }
                }) { Text(stringResource(R.string.app_privacy_delete_confirm), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirming = false }, colors = BrandDefaults.textButtonColors()) { Text(stringResource(R.string.app_privacy_delete_cancel)) } },
        )
    }
}

/** One of a group's choices: the chosen one has a check on its trailing side. */
@Composable
private fun Choice(label: String, selected: Boolean, onSelect: () -> Unit) {
    GroupRow(label, Modifier.selectable(selected = selected, onClick = onSelect, role = Role.RadioButton)) {
        if (selected) Icon(Icons.Rounded.Check, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(22.dp))
    }
}
