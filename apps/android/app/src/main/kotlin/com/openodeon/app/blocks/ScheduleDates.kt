package com.openodeon.app.blocks

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.openodeon.app.R
import com.openodeon.app.navigation.Destination
import com.openodeon.app.ui.elementIds
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.generated.SessionUpsert
import com.openodeon.generated.SnapshotSeason
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.WeekFields
import java.util.Locale
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand

/** A day of the agenda and its sessions, in the order they come. */
data class AgendaDay(val day: LocalDate, val sessions: List<SessionUpsert>)

/** A month of the agenda; [month] null for the sessions without a day. */
data class AgendaMonth(val month: YearMonth?, val days: List<AgendaDay>)

/** Months, days and seasons of a schedule (`ScheduleDates.swift`). Pure: the tests call it. */
object ScheduleDates {
    /** A programme longer than this many festival days gets the compact day picker (the schema's `DAY_CHIPS_MAX`). */
    const val DAY_CHIPS_MAX = 14

    /** The day a week starts on in [locale]: Sunday in `en` (the United States), Monday in `de`. */
    fun firstWeekday(locale: Locale): DayOfWeek = WeekFields.of(locale).firstDayOfWeek

    /** The weeks of [month], seven days each from [first], null before its first day and after its last. */
    fun grid(month: YearMonth, first: DayOfWeek): List<List<LocalDate?>> {
        val lead = (month.atDay(1).dayOfWeek.value - first.value + 7) % 7
        val cells = MutableList<LocalDate?>(lead) { null }
        for (d in 1..month.lengthOfMonth()) cells += month.atDay(d)
        while (cells.size % 7 != 0) cells += null
        return cells.chunked(7)
    }

    /** The month a calendar opens on: today's while a session of it is still to come, else the next session's, else the last. */
    fun openingMonth(days: List<LocalDate>, today: LocalDate): YearMonth? =
        (days.firstOrNull { it >= today } ?: days.lastOrNull())?.let(YearMonth::from)

    /** The day a calendar's month shows: the one asked for in the month, else the first with sessions from today on, else the month's first. */
    fun selectedDay(month: YearMonth, monthDays: List<LocalDate>, today: LocalDate, asked: LocalDate?): LocalDate? =
        asked?.takeIf { YearMonth.from(it) == month } ?: monthDays.firstOrNull { it >= today } ?: monthDays.firstOrNull()

    /** Sessions by month, then by festival day, in the order they come; those without a day last, as a month of their own. Linear. */
    fun months(sessions: List<SessionUpsert>, dayOf: (SessionUpsert) -> LocalDate?): List<AgendaMonth> {
        val out = mutableListOf<Pair<YearMonth, MutableList<Pair<LocalDate, MutableList<SessionUpsert>>>>>()
        val undated = mutableListOf<SessionUpsert>()
        for (s in sessions) {
            val day = dayOf(s) ?: run { undated += s; null } ?: continue
            val month = YearMonth.from(day)
            if (out.lastOrNull()?.first != month) out += month to mutableListOf()
            val days = out.last().second
            if (days.lastOrNull()?.first == day) days.last().second += s else days += day to mutableListOf(s)
        }
        return out.map { (m, days) -> AgendaMonth(m, days.map { AgendaDay(it.first, it.second) }) } +
            (if (undated.isEmpty()) emptyList() else listOf(AgendaMonth(null, listOf(AgendaDay(LocalDate.MIN, undated)))))
    }

    /** The days that have sessions, each with its sessions in the order they come. */
    fun byDay(sessions: List<SessionUpsert>, dayOf: (SessionUpsert) -> LocalDate?): Map<LocalDate, List<SessionUpsert>> {
        val out = LinkedHashMap<LocalDate, MutableList<SessionUpsert>>()
        for (s in sessions) dayOf(s)?.let { out.getOrPut(it) { mutableListOf() } += s }
        return out
    }

    /** The season chips, the pick they hold and the sessions it leaves. */
    data class Seasons(val options: List<FilterOption>, val picked: String?, val sessions: List<SessionUpsert>)

    /**
     * `filterBySeason`: the event's seasons that hold one of the sessions, in their order, when
     * picking one would leave something out; and the sessions [picked] leaves.
     */
    fun seasons(sessions: List<SessionUpsert>, enabled: Boolean, all: Map<String, SnapshotSeason>, picked: String?, dayOf: (SessionUpsert) -> LocalDate?): Seasons {
        if (!enabled || all.isEmpty()) return Seasons(emptyList(), null, sessions)
        val ordered = all.entries.sortedWith(compareBy({ it.value.startsOn }, { it.key }))
        val days = sessions.map { dayOf(it)?.toString() }
        fun within(s: SnapshotSeason) = { d: String? -> d != null && d >= s.startsOn && d <= s.endsOn }
        val held = ordered.filter { e -> days.any(within(e.value)) }
        if (!(held.size > 1 || (held.size == 1 && !days.all(within(held[0].value))))) return Seasons(emptyList(), null, sessions)
        val options = held.map { FilterOption(it.key, it.value.name ?: "${it.value.startsOn} – ${it.value.endsOn}") }
        val season = held.firstOrNull { it.key == picked } ?: return Seasons(options, null, sessions)
        val inside = within(season.value)
        return Seasons(options, season.key, sessions.filterIndexed { i, _ -> inside(days[i]) })
    }
}

/** The session's picture (its first activity's, else its first headliner's), when the app holds it. */
fun BlockEnv.thumbnail(s: SessionUpsert): String? = s.imageId?.takeIf { lookups.media.containsKey(it) }

/**
 * A session in the agenda: the day's number and weekday on the first row of a day ([date]), the
 * category's colour, the time and the doors, title, its line ([SessionModel.line]) and status, the picture and the favorite
 * heart. Without [showsDate] there is no date column (under the calendar's day).
 */
@Composable
fun AgendaRow(session: SessionUpsert, date: LocalDate?, showsDate: Boolean = true, modifier: Modifier = Modifier) {
    val env = LocalBlockEnv.current
    val scheme = MaterialTheme.colorScheme
    val formats = remember(env) { Formats.of(env) }
    val accent = session.categoryId?.let { env.lookups.categories[it] }?.color?.let { ThemeEngine.parseColor(it, LocalBrand.current.primaryIcon) } ?: LocalBrand.current.primaryIcon
    val cancelled = session.cancelled
    val on = !cancelled && !session.postponed && formats.isOn(session.startsAt, session.endsAt, env.now())
    val over = formats.isOverToday(session.startsAt, session.endsAt, session.day, env.now())
    val large = LocalDensity.current.fontScale >= 1.5f
    val doors = formats.parse(session.doorsAt)?.let { stringResource(R.string.app_schedule_doors, formats.time(it)) }
    val thumb = env.thumbnail(session)
    Row(
        modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .clip(RoundedCornerShape(LocalRadii.current.medium))
            .background(if (on) scheme.primaryContainer else scheme.surfaceContainerLow)
            .testTag("session.${session.id}")
            .then(if (Destination.opening(session) != null) Modifier.clickable(role = Role.Button) { env.openSession(session) } else Modifier)
            .alpha(if (over || cancelled) 0.5f else 1f)
            .padding(start = 12.dp, top = 12.dp, bottom = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showsDate) {
            Column(
                Modifier.width(40.dp).fillMaxHeight().then(if (date != null) Modifier.semantics { contentDescription = formats.dayLabel(date) } else Modifier),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (date != null) {
                    Text(formats.dayNumber(date), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = scheme.onSurface, maxLines = 1, modifier = Modifier.clearAndSetSemantics {})
                    Text(formats.weekday(date).uppercase(formats.locale), style = MaterialTheme.typography.labelSmall, color = scheme.onSurfaceVariant, maxLines = 1, modifier = Modifier.clearAndSetSemantics {})
                }
            }
        }
        Box(Modifier.padding(horizontal = 10.dp).width(3.dp).fillMaxHeight().clip(CircleShape).background(if (session.isLabelOnly) Color.Transparent else accent))
        Column(Modifier.weight(1f).padding(start = 2.dp)) {
            if (on) Pill(stringResource(R.string.app_schedule_live), container = scheme.primary, content = scheme.onPrimary, modifier = Modifier.padding(bottom = 4.dp))
            session.sessionStatus?.let { StatusPill(it, Modifier.padding(bottom = 4.dp)) }
            val times = formats.range(session.startsAt, session.endsAt).ifEmpty { stringResource(R.string.app_schedule_timeTba) }
            // The doors under the time: beside it they are cut off next to a date and a picture.
            Text(times, style = MaterialTheme.typography.titleSmall, color = scheme.onSurface, maxLines = if (large) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis)
            doors?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, maxLines = if (large) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis) }
            Text(session.title, style = if (session.isLabelOnly) MaterialTheme.typography.bodyLarge else MaterialTheme.typography.titleMedium, color = scheme.onSurface, maxLines = if (large) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis, textDecoration = if (cancelled) TextDecoration.LineThrough else null)
            sessionLine(session, ScheduleModel.placeLine(session.title, session.placeId?.let { env.lookups.places[it]?.name }), formats)?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (thumb != null && !large) {
            MediaImage(thumb, Modifier.padding(start = 8.dp).size(48.dp).clip(RoundedCornerShape(LocalRadii.current.small)), description = "", contentScale = ContentScale.Crop)
        }
        FavoriteButton(FavoriteKeys.session(session.id))
    }
}

/** The month headings and rows of an agenda, as entries of a lazy list (`ScheduleList`). */
fun agendaEntries(months: List<AgendaMonth>, monthLabel: (YearMonth) -> String, tba: String): List<ScheduleEntry> = buildList {
    months.forEachIndexed { p, m ->
        val key = m.month?.toString() ?: "tba"
        add(ScheduleEntry.Heading("month:$key", m.month?.let(monthLabel) ?: tba, part = p))
        var row = 0
        m.days.forEach { d ->
            d.sessions.forEachIndexed { j, s ->
                add(ScheduleEntry.Row("agenda:${s.id}", s, showPlace = true, first = row == 0, part = p, row = row, date = if (j == 0 && m.month != null) d.day else null, agenda = m.month != null))
                row++
            }
        }
    }
}

/** The agenda inside a page: a heading per month over its rows. */
@Composable
fun AgendaList(sessions: List<SessionUpsert>, formats: Formats) {
    val tba = stringResource(R.string.app_schedule_timeTba)
    val months = remember(sessions, formats) { ScheduleDates.months(sessions) { formats.sessionDay(it.startsAt, it.day) } }
    Column(verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.item)) {
        months.forEach { m ->
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                GroupHeading(m.month?.let(formats::monthLabel) ?: tba)
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    m.days.forEach { d ->
                        d.sessions.forEachIndexed { j, s ->
                            androidx.compose.runtime.key(s.id) { AgendaRow(s, if (j == 0 && m.month != null) d.day else null, showsDate = m.month != null) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * A month's grid: the weekdays over the weeks, each day with sessions marked with up to three of
 * its categories' colours, today ringed and [selected] filled. With [allDays] a day without
 * sessions can be picked; else it is dimmed and inert.
 */
@Composable
fun MonthGrid(
    month: YearMonth,
    byDay: Map<LocalDate, List<SessionUpsert>>,
    selected: LocalDate?,
    today: LocalDate,
    formats: Formats,
    allDays: Boolean,
    onPick: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
) {
    val env = LocalBlockEnv.current
    val scheme = MaterialTheme.colorScheme
    val first = ScheduleDates.firstWeekday(formats.locale)
    val nothing = stringResource(R.string.app_schedule_nothingOn)
    Column(modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(Modifier.fillMaxWidth().clearAndSetSemantics {}) {
            repeat(7) { i ->
                Text(formats.narrowWeekday(first.plus(i.toLong())), style = MaterialTheme.typography.labelMedium, color = scheme.onSurfaceVariant, modifier = Modifier.weight(1f), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
            }
        }
        ScheduleDates.grid(month, first).forEach { week ->
            Row(Modifier.fillMaxWidth()) {
                week.forEach { day ->
                    Box(Modifier.weight(1f).heightIn(min = 48.dp), contentAlignment = Alignment.Center) {
                        if (day != null) {
                            val sessions = byDay[day].orEmpty()
                            val on = day == selected
                            val enabled = allDays || sessions.isNotEmpty()
                            val colors = sessions.map { s -> s.categoryId?.let { env.lookups.categories[it]?.color }?.let { ThemeEngine.parseColor(it, LocalBrand.current.primaryIcon) } ?: LocalBrand.current.primaryIcon }.distinct().take(3)
                            val count = if (sessions.isEmpty()) nothing else pluralStringResource(R.plurals.app_schedule_sessions, sessions.size, sessions.size)
                            Column(
                                Modifier
                                    .clip(RoundedCornerShape(LocalRadii.current.small))
                                    .testTag("schedule.calendar.$day")
                                    .then(if (enabled) Modifier.clickable(role = Role.Button) { onPick(day) } else Modifier)
                                    .padding(vertical = 4.dp)
                                    .fillMaxWidth()
                                    .alpha(if (enabled) 1f else 0.45f)
                                    .clearAndSetSemantics {
                                        contentDescription = formats.dayLabel(day)
                                        stateDescription = count
                                        this.selected = on
                                        if (enabled) role = Role.Button
                                    },
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                Box(
                                    Modifier
                                        .size(34.dp)
                                        .clip(CircleShape)
                                        .background(if (on) scheme.primary else Color.Transparent)
                                        .then(if (day == today && !on) Modifier.border(1.5.dp, LocalBrand.current.primaryText, CircleShape) else Modifier),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        formats.dayNumber(day),
                                        style = MaterialTheme.typography.bodyLarge,
                                        fontWeight = if (sessions.isEmpty()) FontWeight.Normal else FontWeight.SemiBold,
                                        color = when {
                                            on -> scheme.onPrimary
                                            day == today -> LocalBrand.current.primaryText
                                            sessions.isEmpty() -> scheme.onSurfaceVariant
                                            else -> scheme.onSurface
                                        },
                                        maxLines = 1,
                                    )
                                }
                                Row(Modifier.padding(top = 3.dp).height(5.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                    colors.forEach { Box(Modifier.size(5.dp).clip(CircleShape).background(it)) }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * The calendar: the month's grid under its name, "Today" and the previous and next month (only
 * those with sessions), a swipe across the grid to change months, and the picked day's sessions
 * under it.
 */
@Composable
fun ScheduleCalendar(data: ScheduleData, filters: ScheduleFilters, formats: Formats) {
    val haptics = LocalHapticFeedback.current
    val dayOf = { s: SessionUpsert -> formats.sessionDay(s.startsAt, s.day) }
    val byDay = remember(data.shown, formats) { ScheduleDates.byDay(data.shown, dayOf) }
    val days = byDay.keys.sorted()
    val months = days.map(YearMonth::from).distinct()
    val opening = ScheduleDates.openingMonth(days, data.today) ?: return
    val month = filters.month?.let { runCatching { YearMonth.parse(it) }.getOrNull() }?.takeIf { it in months } ?: opening
    val index = months.indexOf(month)
    val previous = months.getOrNull(index - 1)
    val next = months.getOrNull(index + 1)
    val asked = filters.day?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    val selected = ScheduleDates.selectedDay(month, days.filter { YearMonth.from(it) == month }, data.today, asked)
    fun go(to: YearMonth?) {
        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        filters.month = to?.toString()
        filters.day = null
    }
    val previousLabel = stringResource(R.string.app_schedule_previousMonth)
    val nextLabel = stringResource(R.string.app_schedule_nextMonth)
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    var drag by remember { mutableFloatStateOf(0f) }
    Column(
        Modifier.semantics {
            customActions = listOfNotNull(
                previous?.let { CustomAccessibilityAction(previousLabel) { go(it); true } },
                next?.let { CustomAccessibilityAction(nextLabel) { go(it); true } },
            )
        },
        verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.item),
    ) {
        Row(Modifier.fillMaxWidth().padding(end = (gutter() - 12.dp).coerceAtLeast(0.dp)), verticalAlignment = Alignment.CenterVertically) {
            GroupHeading(formats.monthLabel(month), Modifier.weight(1f))
            TextButton(onClick = { go(null) }, modifier = Modifier.testTag("schedule.calendar.today"), colors = BrandDefaults.textButtonColors()) { Text(stringResource(R.string.app_schedule_today)) }
            IconButton(onClick = { go(previous) }, enabled = previous != null) { Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, previousLabel) }
            IconButton(onClick = { go(next) }, enabled = next != null) { Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, nextLabel) }
        }
        MonthGrid(
            month, byDay, selected, data.today, formats, allDays = true,
            onPick = {
                filters.month = month.toString()
                filters.day = it.toString()
            },
            modifier = Modifier.draggable(
                rememberDraggableState { drag += it },
                Orientation.Horizontal,
                onDragStarted = { drag = 0f },
                onDragStopped = {
                    // Towards the reading direction's end: the next month.
                    if (kotlin.math.abs(drag) > 120f) go(if ((drag < 0) != rtl) next else previous)
                },
            ),
        )
        if (selected != null) {
            GroupHeading(formats.dayLabel(selected))
            val listed = byDay[selected].orEmpty()
            if (listed.isEmpty()) {
                Text(stringResource(R.string.app_schedule_nothingOn), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = gutter()))
            } else {
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    listed.forEach { androidx.compose.runtime.key(it.id) { AgendaRow(it, null, showsDate = false) } }
                }
            }
        }
    }
}

/**
 * The day picker of a programme of more than [ScheduleDates.DAY_CHIPS_MAX] days: the previous and
 * next day around the picked one, which opens a sheet of the months' grids to pick a day that has
 * sessions.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CompactDayPicker(
    days: List<LocalDate>,
    selected: LocalDate,
    today: LocalDate,
    byDay: Map<LocalDate, List<SessionUpsert>>,
    formats: Formats,
    onPick: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptics = LocalHapticFeedback.current
    val scheme = MaterialTheme.colorScheme
    var picking by remember { mutableStateOf(false) }
    val index = days.indexOf(selected)
    val previous = days.getOrNull(index - 1)
    val next = days.getOrNull(index + 1)
    fun pick(day: LocalDate) {
        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        onPick(day)
    }
    val label = if (selected == today) stringResource(R.string.app_schedule_today) else formats.dayLabel(selected)
    val pickDay = stringResource(R.string.app_schedule_pickDay)
    Row(modifier.padding(start = (gutter() - 12.dp).coerceAtLeast(0.dp)), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { previous?.let(::pick) }, enabled = previous != null) {
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, stringResource(R.string.app_schedule_previousDay))
        }
        Row(
            Modifier
                .weight(1f)
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(LocalRadii.current.small))
                .testTag("schedule.pickDay")
                .clickable(role = Role.Button) { picking = true }
                .semantics { contentDescription = "$pickDay, ${formats.dayLabel(selected)}" },
            horizontalArrangement = Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(label, style = MaterialTheme.typography.titleMedium, color = scheme.onSurface, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            Icon(Icons.Rounded.KeyboardArrowDown, null, tint = scheme.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp).size(20.dp))
        }
        IconButton(onClick = { next?.let(::pick) }, enabled = next != null) {
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, stringResource(R.string.app_schedule_nextDay))
        }
    }
    if (picking) {
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = false)
        val months = remember(days) { days.map(YearMonth::from).distinct() }
        val list = rememberLazyListState()
        LaunchedEffect(Unit) { list.scrollToItem(months.indexOf(YearMonth.from(selected)).coerceAtLeast(0) + 1) }
        ModalBottomSheet(onDismissRequest = { picking = false }, sheetState = sheet, modifier = Modifier.elementIds()) {
            LazyColumn(state = list, verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.blockGap)) {
                item(key = "title") {
                    Text(pickDay, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = gutter()).semantics { heading() })
                }
                months.forEach { m ->
                    item(key = m.toString()) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            GroupHeading(formats.monthLabel(m))
                            MonthGrid(m, byDay, selected, today, formats, allDays = false, onPick = { pick(it); picking = false })
                        }
                    }
                }
                item(key = "bottom") { Spacer(Modifier.height(32.dp)) }
            }
        }
    }
}
