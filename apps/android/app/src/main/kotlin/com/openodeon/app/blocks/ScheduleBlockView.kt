package com.openodeon.app.blocks

import android.content.Context
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.openodeon.app.R
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.navigation.Destination
import com.openodeon.app.promos.ListLayout
import com.openodeon.app.promos.ListPromo
import com.openodeon.app.promos.PlacedPromos
import com.openodeon.app.promos.listPromos
import com.openodeon.core.PromoListSlot
import com.openodeon.app.theme.LocalMotion
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.ui.OnTabAgain
import com.openodeon.app.ui.toTop
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.generated.ScheduleBlock
import com.openodeon.generated.ScheduleGroupBy
import com.openodeon.generated.SessionAvailability
import com.openodeon.generated.SessionUpsert
import java.time.LocalDate
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand

/** A group of a schedule: a festival day or a place, in the order of the resolved items. */
data class SessionGroup(val key: String, val label: String?, val sessions: List<SessionUpsert>)

/** One entry of a schedule read as a list, keyed for a lazy list. */
sealed interface ScheduleEntry {
    val key: String

    /** The heading of part [part] of the list ([ScheduleModel.layout]). */
    data class Heading(override val key: String, val label: String, val part: Int = 0) : ScheduleEntry

    /**
     * [first]: the first row under its heading (or of the list), spaced like a new group. Row [row]
     * of part [part]. [agenda]: an agenda's row, with the day's number and weekday when [date].
     */
    data class Row(
        override val key: String,
        val session: SessionUpsert,
        val showPlace: Boolean,
        val first: Boolean,
        val part: Int = 0,
        val row: Int = 0,
        val date: LocalDate? = null,
        val agenda: Boolean = false,
    ) : ScheduleEntry

    /** A promo before the entry that follows it. */
    data class Promo(override val key: String, val promo: ListPromo) : ScheduleEntry
}

object ScheduleModel {
    /**
     * Groups in the order of the resolved items: by festival day (a set at 00:30 belongs to the
     * evening before, `dayStartsAt`), by place, or one group without a heading.
     */
    fun group(sessions: List<SessionUpsert>, by: ScheduleGroupBy?, formats: Formats, placeName: (String) -> String?, noPlace: String): List<SessionGroup> {
        if (by == null || by is ScheduleGroupBy.Unknown) return listOf(SessionGroup("", null, sessions))
        val out = LinkedHashMap<String, MutableList<SessionUpsert>>()
        val labels = HashMap<String, String?>()
        for (s in sessions) {
            val key: String
            val label: String?
            if (by == ScheduleGroupBy.Place) {
                key = s.placeId.orEmpty()
                label = s.placeId?.let(placeName) ?: noPlace
            } else {
                val day = formats.sessionDay(s.startsAt, s.day)
                key = day?.toString().orEmpty()
                label = day?.let(formats::dayLabel)
            }
            out.getOrPut(key) { mutableListOf() }.add(s)
            labels.putIfAbsent(key, label)
        }
        return out.map { (k, v) -> SessionGroup(k, labels[k], v) }
    }

    /**
     * The rows [ScheduleBody] draws for a list (not a timetable's grid), as entries with stable
     * keys: one day's timed sessions, then those without a time under [tba]; or each group's
     * heading and sessions.
     */
    fun entries(
        block: ScheduleBlock,
        data: ScheduleData,
        formats: Formats,
        placeName: (String) -> String?,
        noPlace: String,
        tba: String,
    ): List<ScheduleEntry> {
        val out = mutableListOf<ScheduleEntry>()
        fun rows(part: Int, group: String, sessions: List<SessionUpsert>, showPlace: Boolean) =
            sessions.forEachIndexed { i, s -> out += ScheduleEntry.Row("$group/${s.id}", s, showPlace, first = i == 0, part = part, row = i) }
        if (data.scoped) {
            val (timed, untimed) = data.shown.partition { formats.parse(it.startsAt) != null }
            rows(0, "timed", timed, showPlace = true)
            if (untimed.isNotEmpty()) {
                out += ScheduleEntry.Heading("heading:tba", tba, part = 1)
                rows(1, "tba", untimed, showPlace = true)
            }
        } else {
            group(data.shown, block.props.groupBy, formats, placeName, noPlace).forEachIndexed { p, g ->
                g.label?.let { out += ScheduleEntry.Heading("heading:${g.key}", it, part = p) }
                rows(p, "group:${g.key}", g.sessions, showPlace = block.props.groupBy != ScheduleGroupBy.Place)
            }
        }
        return out
    }

    /**
     * The schedule's list as promos are placed in it ([ListLayout]), in the parts [entries] and
     * [ScheduleBody] number: one day's timed sessions as rows, then those without a time as a
     * group under its heading; or each day's or place's group; or rows without a grouping. A
     * timetable's grid takes no promo ([grid]): banners in the grid are not built.
     */
    fun layout(block: ScheduleBlock, data: ScheduleData, formats: Formats, grid: Boolean): ListLayout {
        // Promos in the agenda and the calendar are not built.
        if (grid || data.shown.isEmpty() || data.dated) return ListLayout.rows(0)
        if (data.scoped) {
            val timed = data.shown.count { formats.parse(it.startsAt) != null }
            return ListLayout(listOf(ListLayout.Run(timed), ListLayout.Group(data.shown.size - timed)))
        }
        val by = block.props.groupBy
        if (by == null || by is ScheduleGroupBy.Unknown) return ListLayout.rows(data.shown.size)
        // Only the sizes count: the labels do not change them.
        return ListLayout.groups(group(data.shown, by, formats, { null }, "").map { it.sessions.size })
    }

    /** [entries] with the promos [placed] puts in them: before a group's first entry, or before a row of rows. */
    fun withPromos(entries: List<ScheduleEntry>, layout: ListLayout, placed: PlacedPromos): List<ScheduleEntry> {
        if (placed.isEmpty) return entries
        val out = mutableListOf<ScheduleEntry>()
        val started = mutableSetOf<Int>()
        for (e in entries) {
            val (part, row) = when (e) {
                is ScheduleEntry.Heading -> e.part to 0
                is ScheduleEntry.Row -> e.part to e.row
                is ScheduleEntry.Promo -> null to 0
            }
            if (part != null) {
                val run = layout.parts.getOrNull(part) is ListLayout.Run
                val promo = if (run && e is ScheduleEntry.Row) placed.at(part, row) else if (!run && started.add(part)) placed.at(part, 0) else null
                promo?.let { out += ScheduleEntry.Promo("promo:$part:$row", it) }
            }
            out += e
        }
        return out
    }

    /** What a schedule shows under its filters. Pure: the tests call it without a composition. */
    fun data(block: ScheduleBlock, fillsScreen: Boolean, all: List<SessionUpsert>, filters: ScheduleFilters, env: BlockEnv, formats: Formats): ScheduleData =
        data(block, fillsScreen, all, filters.day, filters.tags, filters.favoritesOnly, filters.mode, env, formats, filters.season)

    fun data(
        block: ScheduleBlock,
        fillsScreen: Boolean,
        all: List<SessionUpsert>,
        pickedDay: String?,
        pickedTags: List<String>,
        favoritesOnly: Boolean,
        mode: ScheduleMode,
        env: BlockEnv,
        formats: Formats,
        pickedSeason: String? = null,
    ): ScheduleData {
        val dayOf = all.mapNotNull { s -> formats.sessionDay(s.startsAt, s.day)?.let { s.id to it } }.toMap()
        val seasons = ScheduleDates.seasons(all, block.props.filterBySeason == true, env.event?.seasons.orEmpty(), pickedSeason) { dayOf[it.id] }
        val pool = seasons.sessions
        val days = pool.mapNotNull { dayOf[it.id] }.distinct().sorted()
        val today = formats.festivalDay(env.now())
        val variant = block.variant ?: "list"
        val timetable = variant == "timetable" && days.isNotEmpty()
        val dated = variant == "agenda" || variant == "calendar"
        val scoped = timetable || (!dated && fillsScreen && block.props.groupBy == ScheduleGroupBy.Day && days.size > 1)
        val day = pickedDay?.let { runCatching { LocalDate.parse(it) }.getOrNull() }?.takeIf { it in days } ?: days.firstOrNull { it >= today } ?: days.firstOrNull()
        val kind = block.props.filterByTagKind
        val tagFilter = VisitorFilter(TAG, block.props.filterLabel?.takeIf { it.isNotBlank() } ?: kind?.let(VisitorFilters::tagKindLabel).orEmpty(), tagOptions(pool.map { it.tagIds }, kind, env))
        val counts = all.filter { env.isFavorite(FavoriteKeys.session(it.id)) }.mapNotNull { dayOf[it.id] }.groupingBy { it }.eachCount()
        var listed = pool
        if (favoritesOnly) listed = listed.filter { env.isFavorite(FavoriteKeys.session(it.id)) }
        // A session without a day is on none of them: it shows under every day, after the others.
        if (scoped) listed = listed.filter { dayOf[it.id] == null || dayOf[it.id] == day }
        // The tag filter narrows what the season, the favorites and the day leave, and counts over it.
        val picks = mapOf(TAG to pickedTags)
        val applied = VisitorFilters.apply(listed, listOf(tagFilter), picks) { mapOf(TAG to it.tagIds.orEmpty()) }
        val tagPick = VisitorFilters.effective(picks, listOf(tagFilter))[TAG].orEmpty()
        return ScheduleData(
            all, tagFilter.options, days, today, timetable, scoped, timetable && mode == ScheduleMode.Grid, day, applied.kept, counts, favoritesOnly, variant,
            seasons.options, seasons.picked, tagFilter, tagPick, applied.counts[TAG].orEmpty(),
        )
    }

    /**
     * The place a row names under a session's title: none when the session is named after it ("Wine
     * Fair" at "Wine Fair"), compared without case or accents.
     */
    fun placeLine(title: String, place: String?): String? = place?.takeIf { LineupModel.fold(it.trim()) != LineupModel.fold(title.trim()) }

    /** The key of a schedule's only filter, by its tag kind. */
    const val TAG = "tag"

    /** The options of a block's tag filter: the tags of [kind] its items hold, in the tags' order. */
    fun tagOptions(tagIds: List<List<String>?>, kind: String?, env: BlockEnv): List<FilterOption> {
        kind ?: return emptyList()
        val held = tagIds.flatMap { it.orEmpty() }.toSet()
        return env.lookups.tags.values.filter { it.kind == kind && it.id in held }.sortedBy { it.position }.map { FilterOption(it.id, it.name) }
    }
}

/** How a timetable shows: its grid, or a list of the day. */
enum class ScheduleMode { Grid, List }

/** What the person picked in a schedule. */
@Stable
class ScheduleFilters(day: String?, tags: List<String>, favoritesOnly: Boolean, mode: ScheduleMode, season: String? = null, month: String? = null) {
    var day by mutableStateOf(day)
    /** The tags picked in the tag filter, any of which keeps a session. */
    var tags by mutableStateOf(tags)
    var season by mutableStateOf(season)
    /** The calendar's month (`YYYY-MM`); null: the month it opens on. */
    var month by mutableStateOf(month)
    var favoritesOnly by mutableStateOf(favoritesOnly)
    var mode by mutableStateOf(mode)
}

private const val PREFS = "odeon.schedule"
private const val KEY_MODE = "mode"

/** The picks survive a rotation; how a timetable shows is kept for the next launch. */
@Composable
fun rememberScheduleFilters(blockId: String): ScheduleFilters {
    val prefs = LocalContext.current.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val filters = rememberSaveable(
        blockId,
        saver = listSaver(
            save = { listOf(it.day, it.tags.joinToString(","), it.favoritesOnly, it.season, it.month) },
            restore = {
                val tags = (it[1] as String).split(',').filter(String::isNotEmpty)
                ScheduleFilters(it[0] as String?, tags, it[2] as Boolean, storedMode(prefs.getString(KEY_MODE, null)), it[3] as String?, it[4] as String?)
            },
        ),
    ) { ScheduleFilters(null, emptyList(), false, storedMode(prefs.getString(KEY_MODE, null))) }
    LaunchedEffect(filters.mode) { prefs.edit().putString(KEY_MODE, filters.mode.name).apply() }
    return filters
}

private fun storedMode(name: String?): ScheduleMode = ScheduleMode.entries.firstOrNull { it.name == name } ?: ScheduleMode.Grid

/** A schedule's sessions as its filters show them. */
data class ScheduleData(
    /** Every session of the query. */
    val all: List<SessionUpsert>,
    val tagOptions: List<FilterOption>,
    /** The festival days the sessions are on, in order. */
    val days: List<LocalDate>,
    val today: LocalDate,
    /** The variant is `timetable` and at least one session has a day. */
    val timetable: Boolean,
    /** One day shows at a time: a timetable, or a screen's list grouped by day over several days. */
    val scoped: Boolean,
    val isGrid: Boolean,
    /** The day shown when [scoped]. */
    val day: LocalDate?,
    /** The sessions the tag filter, the favorites filter and the day leave, in the query's order. */
    val shown: List<SessionUpsert>,
    /** Favorite sessions per day. */
    val favoriteCounts: Map<LocalDate, Int>,
    val favoritesOnly: Boolean,
    /** `list`, `timetable`, `agenda` or `calendar`. */
    val variant: String = "list",
    /** The event's seasons that hold a session, when picking one leaves something out. */
    val seasonOptions: List<FilterOption> = emptyList(),
    val season: String? = null,
    /** The tag filter (`filterByTagKind`, named `filterLabel`); offered with two options or more. */
    val tagFilter: VisitorFilter = VisitorFilter(ScheduleModel.TAG, "", tagOptions),
    /** The tags picked that the filter offers. */
    val tagPick: List<String> = emptyList(),
    /** How many of the sessions the day and the favorites leave each tag would keep. */
    val tagCounts: Map<String, Int> = emptyMap(),
) {
    /** An agenda or a calendar: by date, never one day at a time. */
    val dated: Boolean get() = variant == "agenda" || variant == "calendar"
}

/**
 * `schedule@1`: the sessions of the block's query. `list` groups them by festival day or by
 * place; `timetable` shows one festival day at a time, one band of rows per place, each session
 * drawn from its start for its length, and the person can read the day as a list instead. What is
 * on now is marked, what is over on the current day is dimmed, and a timetable draws a line at the
 * current minute. `filterByTagKind` adds a tag filter ([ListFilters]), named `filterLabel`. A query that resolves to nothing renders
 * nothing, the heading included.
 *
 * A screen whose only block is a schedule is drawn by [ScheduleScreen] instead: the same pieces
 * with the day picker pinned under the bar.
 */
@Composable
fun ScheduleBlockView(block: ScheduleBlock) {
    val env = LocalBlockEnv.current
    val all = rememberQuery(block.props.query, ItemTypes.sessions) ?: return
    if (all.isEmpty()) return
    val formats = remember(env) { Formats.of(env) }
    val filters = rememberScheduleFilters(block.id)
    val data = rememberScheduleData(block, fillsScreen = false, all, filters, env, formats)
    Column(verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.item)) {
        BlockHeading(block.props.heading, gap = false)
        ScheduleHeader(data, filters, formats, controls = data.timetable)
        ScheduleBody(block, data, filters, formats)
    }
}

/**
 * [ScheduleModel.data] of a schedule, worked out again when its sessions, its filters, the
 * environment (the favorites among it) or the minute change: it asks the core for every session's
 * festival day, which a composition for anything else leaves alone.
 */
@Composable
private fun rememberScheduleData(block: ScheduleBlock, fillsScreen: Boolean, all: List<SessionUpsert>, filters: ScheduleFilters, env: BlockEnv, formats: Formats): ScheduleData {
    val day = filters.day
    val tags = filters.tags
    val favoritesOnly = filters.favoritesOnly
    val mode = filters.mode
    val season = filters.season
    val minute = env.now().epochSecond / 60
    val favorites = env.favorites
    return remember(block, fillsScreen, all, day, tags, favoritesOnly, mode, season, env, favorites, formats, minute) {
        ScheduleModel.data(block, fillsScreen, all, day, tags, favoritesOnly, mode, env, formats, season)
    }
}

/**
 * A screen that is one schedule: the bar above it holds the favorites filter and the
 * timetable/list switch ([filters] are the screen's), the day picker and the season and tag chips
 * stay under the bar, a timetable's ruler stays under them while the lanes
 * scroll, and the current day opens on what is on or next. A list is a lazy list keyed by session:
 * only the rows on screen are composed.
 */
@Composable
fun ScheduleScreen(block: ScheduleBlock, bottom: PaddingValues, filters: ScheduleFilters) {
    val env = LocalBlockEnv.current
    val all = rememberQuery(block.props.query, ItemTypes.sessions) ?: return
    if (all.isEmpty()) return
    val formats = remember(env) { Formats.of(env) }
    val data = rememberScheduleData(block, fillsScreen = true, all, filters, env, formats)
    // The first session that is not over on the current day, unless it is the first one shown; an
    // agenda opens on today's or the next one.
    val next = if (data.variant == "agenda") {
        data.shown.firstOrNull { (formats.sessionDay(it.startsAt, it.day) ?: LocalDate.MAX) >= data.today }?.takeIf { it.id != data.shown.firstOrNull()?.id }
    } else if (data.scoped && !data.isGrid && data.day == data.today) {
        data.shown.firstOrNull { !formats.isOverToday(it.startsAt, it.endsAt, it.day, env.now()) }?.takeIf { it.id != data.shown.firstOrNull()?.id }
    } else null
    val grid = data.isGrid && data.shown.any { formats.parse(it.startsAt) != null }
    Column(Modifier.fillMaxSize()) {
        ScheduleHeader(data, filters, formats, controls = false, modifier = Modifier.padding(bottom = 8.dp))
        Box(Modifier.fillMaxSize()) {
            if (grid || data.variant == "calendar") {
                ScheduleGridScroll(block, data, filters, formats, bottom)
            } else {
                ScheduleList(block, data, filters, formats, bottom, next?.id)
            }
        }
    }
}

/** A timetable's day in one scroll, its ruler pinned at the top while the lanes scroll under it. */
@Composable
private fun ScheduleGridScroll(block: ScheduleBlock, data: ScheduleData, filters: ScheduleFilters, formats: Formats, bottom: PaddingValues) {
    val scroll = rememberScrollState()
    val pin = remember(scroll) { TimetablePin(scroll) }
    val motion = LocalMotion.current
    OnTabAgain { scroll.toTop(motion) }
    CompositionLocalProvider(LocalTimetablePin provides pin) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(scroll)
                .onPlaced { pin.content = it },
            verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.item),
        ) {
            BlockHeading(block.props.heading, gap = false)
            ScheduleBody(block, data, filters, formats)
            Spacer(Modifier.height(bottom.calculateBottomPadding() + 32.dp))
        }
    }
}

/** A schedule read as a list: [ScheduleModel.entries] in a lazy list, opened on [nextId]. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ScheduleList(block: ScheduleBlock, data: ScheduleData, filters: ScheduleFilters, formats: Formats, bottom: PaddingValues, nextId: String?) {
    val env = LocalBlockEnv.current
    val open = { s: SessionUpsert -> env.openSession(s) }
    val noPlace = stringResource(R.string.app_schedule_noPlace)
    val tba = stringResource(R.string.app_schedule_timeTba)
    val listed = remember(data.shown, data.scoped, data.variant, block.props.groupBy, formats, env.lookups, noPlace, tba) {
        if (data.variant == "agenda") {
            agendaEntries(ScheduleDates.months(data.shown) { formats.sessionDay(it.startsAt, it.day) }, formats::monthLabel, tba)
        } else {
            ScheduleModel.entries(block, data, formats, { env.lookups.places[it]?.name }, noPlace, tba)
        }
    }
    val layout = remember(data.shown, data.scoped, block.props.groupBy, formats) { ScheduleModel.layout(block, data, formats, grid = false) }
    val placed = listPromos(block.id, PromoListSlot.SCHEDULE, layout)
    val entries = remember(listed, layout, placed) { ScheduleModel.withPromos(listed, layout, placed) }
    val list = rememberLazyListState()
    val heading = !block.props.heading.isNullOrBlank()
    // Before the rows: the block's heading, when it has one.
    val lead = if (heading) 1 else 0
    LaunchedEffect(data.day, nextId) {
        val index = entries.indexOfFirst { it is ScheduleEntry.Row && it.session.id == nextId }
        if (nextId != null && index >= 0) list.scrollToItem(index + lead)
    }
    // A promo drawn after the list appeared goes above its first row, where the list, anchored on
    // that row, would leave it out of sight: a list still at its top shows it.
    val motion = LocalMotion.current
    OnTabAgain { list.toTop(motion) }
    val topPromo = (entries.firstOrNull() as? ScheduleEntry.Promo)?.key
    LaunchedEffect(topPromo) {
        if (topPromo != null && list.firstVisibleItemIndex == lead + 1 && list.firstVisibleItemScrollOffset == 0) list.scrollToItem(lead)
    }
    val gap = LocalSpacing.current.item
    LazyColumn(Modifier.fillMaxSize(), state = list) {
        if (heading) item(key = "block-heading") { BlockHeading(block.props.heading, gap = false) }
        if (data.shown.isEmpty()) {
            item(key = "empty") {
                Box(Modifier.padding(top = if (heading) gap else 0.dp)) {
                    if (data.favoritesOnly) NoFavorites { filters.favoritesOnly = false } else FilterEmptyState({ filters.tags = emptyList() })
                }
            }
        }
        entries.forEachIndexed { i, e ->
            val top = when {
                i == 0 && !heading -> 0.dp
                e is ScheduleEntry.Row && !e.first && entries.getOrNull(i - 1) !is ScheduleEntry.Promo -> 8.dp
                else -> gap
            }
            // An agenda's month stays at the top while its days scroll under it.
            if (e is ScheduleEntry.Heading && data.variant == "agenda") {
                stickyHeader(key = e.key, contentType = "month") {
                    GroupHeading(e.label, Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background).padding(top = top, bottom = 4.dp))
                }
            } else {
                item(key = e.key, contentType = e::class) {
                    when (e) {
                        is ScheduleEntry.Heading -> GroupHeading(e.label, Modifier.padding(top = top))
                        is ScheduleEntry.Row -> Box(Modifier.padding(top = top).padding(horizontal = gutter())) {
                            if (e.agenda) AgendaRow(e.session, e.date) else SessionRow(e.session, open, showPlace = e.showPlace)
                        }
                        is ScheduleEntry.Promo -> PromoRow(e.promo, Modifier.padding(top = top))
                    }
                }
            }
        }
        item(key = "bottom") { Spacer(Modifier.height(gap + bottom.calculateBottomPadding() + 32.dp)) }
    }
}

/**
 * The day picker (or the day's name when there is one day) and the season and tag chips. [controls]
 * puts the favorites filter and the timetable/list switch beside the day picker: for a schedule
 * inside a page, as a schedule that is its screen has them in the bar.
 */
@Composable
fun ScheduleHeader(data: ScheduleData, filters: ScheduleFilters, formats: Formats, controls: Boolean, modifier: Modifier = Modifier) {
    // Nothing to show: no node, so a column that spaces its children leaves no gap for it.
    if (!data.scoped && !controls && data.tagOptions.size < 2 && data.seasonOptions.isEmpty()) return
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (data.scoped || controls) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                val day = data.day
                when {
                    data.scoped && day != null && data.days.size > ScheduleDates.DAY_CHIPS_MAX -> {
                        val byDay = remember(data.all, formats) { ScheduleDates.byDay(data.all) { formats.sessionDay(it.startsAt, it.day) } }
                        CompactDayPicker(data.days, day, data.today, byDay, formats, { filters.day = it.toString() }, Modifier.weight(1f))
                    }
                    data.scoped && day != null && data.days.size > 1 ->
                        ScheduleDayPicker(data.days, day, data.today, data.favoriteCounts, formats, { filters.day = it.toString() }, Modifier.weight(1f))
                    data.scoped && day != null -> GroupHeading(formats.dayLabel(day), Modifier.weight(1f))
                    else -> Spacer(Modifier.weight(1f))
                }
                if (controls) {
                    FavoritesOnlyButton(filters)
                    if (data.timetable) ScheduleModeButton(filters)
                    Spacer(Modifier.width((gutter() - 12.dp).coerceAtLeast(0.dp)))
                }
            }
        }
        FilterChips(
            data.seasonOptions,
            filters.season,
            {
                filters.season = it
                filters.month = null
                filters.day = null
            },
            allLabel = stringResource(R.string.app_schedule_allSeasons),
            one = true,
        )
        ListFilters(
            listOf(data.tagFilter),
            picks = mapOf(ScheduleModel.TAG to data.tagPick),
            counts = mapOf(ScheduleModel.TAG to data.tagCounts),
            kept = data.shown.size,
            narrowed = data.tagPick.isNotEmpty(),
            onToggle = { _, v -> filters.tags = if (v in data.tagPick) data.tagPick - v else data.tagPick + v },
            onClear = { filters.tags = emptyList() },
            onClearAll = { filters.tags = emptyList() },
            // A timetable counts the day shown, while a pick holds for every day: no option is off.
            dimEmpty = !data.timetable,
        )
    }
}

/** The sessions: the timetable, one day's list, or every group's list. */
@Composable
fun ScheduleBody(
    block: ScheduleBlock,
    data: ScheduleData,
    filters: ScheduleFilters,
    formats: Formats,
) {
    val env = LocalBlockEnv.current
    val open = { s: SessionUpsert -> env.openSession(s) }
    // The grid is drawn once a session has a time; until then the day is a list.
    val grid = data.isGrid && data.shown.any { formats.parse(it.startsAt) != null }
    val layout = remember(data.shown, data.scoped, grid, block.props.groupBy, formats) { ScheduleModel.layout(block, data, formats, grid) }
    val placed = listPromos(block.id, PromoListSlot.SCHEDULE, layout)

    /** The rows of part [part], a promo before a row when the part is rows ([groupPromo] puts a group's above it). */
    @Composable
    fun rows(part: Int, sessions: List<SessionUpsert>, showPlace: Boolean) {
        val run = layout.parts.getOrNull(part) is ListLayout.Run
        Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            sessions.forEachIndexed { r, s ->
                if (run) placed.at(part, r)?.let { key("promo", part, r) { PromoView(it.item, it.slot, Modifier.padding(vertical = 4.dp)) } }
                key(s.id) { SessionRow(s, open, showPlace = showPlace) }
            }
        }
    }

    @Composable
    fun groupPromo(part: Int) {
        if (layout.parts.getOrNull(part) is ListLayout.Group) placed.at(part, 0)?.let { key("promo", part) { PromoRow(it) } }
    }

    when {
        data.shown.isEmpty() -> if (data.favoritesOnly) NoFavorites { filters.favoritesOnly = false } else FilterEmptyState({ filters.tags = emptyList() })
        data.variant == "agenda" -> AgendaList(data.shown, formats)
        data.variant == "calendar" -> ScheduleCalendar(data, filters, formats)
        data.scoped -> {
            val timed = data.shown.filter { formats.parse(it.startsAt) != null }
            // Without a time, or without a day at all.
            val untimed = data.shown.filter { formats.parse(it.startsAt) == null }
            if (timed.isNotEmpty()) {
                if (data.isGrid) {
                    key(data.day) { TimetableGrid(timed.sortedBy { formats.parse(it.startsAt) }, formats, isToday = data.day == data.today, open = open) }
                } else {
                    rows(0, timed, showPlace = true)
                }
            }
            if (untimed.isNotEmpty()) {
                groupPromo(1)
                GroupHeading(stringResource(R.string.app_schedule_timeTba))
                rows(1, untimed, showPlace = true)
            }
        }
        else -> {
            val noPlace = stringResource(R.string.app_schedule_noPlace)
            val groups = remember(data.shown, block.props.groupBy, formats, env.lookups) {
                ScheduleModel.group(data.shown, block.props.groupBy, formats, { env.lookups.places[it]?.name }, noPlace)
            }
            groups.forEachIndexed { p, g ->
                groupPromo(p)
                g.label?.let { GroupHeading(it) }
                rows(p, g.sessions, showPlace = block.props.groupBy != ScheduleGroupBy.Place)
            }
        }
    }
}

/** The favorites filter left nothing: says so, and leads back to every session. */
@Composable
private fun NoFavorites(showAll: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().padding(horizontal = gutter() + 8.dp, vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(Icons.Rounded.FavoriteBorder, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(28.dp))
        Text(stringResource(R.string.app_schedule_favorites_empty), style = MaterialTheme.typography.titleMedium, color = scheme.onSurface, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 8.dp))
        Text(stringResource(R.string.app_schedule_favorites_hint), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 4.dp))
        TextButton(onClick = showAll, modifier = Modifier.padding(top = 4.dp).testTag("schedule.showAll"), colors = BrandDefaults.textButtonColors()) { Text(stringResource(R.string.app_schedule_favorites_showAll)) }
    }
}

@Composable
fun GroupHeading(label: String, modifier: Modifier = Modifier) {
    Text(
        label,
        style = MaterialTheme.typography.titleMedium,
        color = LocalBrand.current.primaryText,
        modifier = modifier.padding(horizontal = gutter()).padding(top = 6.dp, bottom = 2.dp).semantics { heading() },
    )
}

/** A cancelled session stays in the programme, marked as cancelled, and is never "on now". */
val SessionUpsert.cancelled: Boolean get() = cancelledAt != null

/** A label and nothing else, no activity and no participant: it opens nothing and is drawn lighter. */
val SessionUpsert.isLabelOnly: Boolean get() = activityIds.isNullOrEmpty() && participants.isNullOrEmpty()

/** A postponed session stays in the programme, marked as postponed, and is never "on now". */
val SessionUpsert.postponed: Boolean get() = postponedAt != null

/** The state a session is labelled with, by the string that names it. */
enum class SessionStatus(val label: Int) {
    Cancelled(R.string.app_session_cancelled),
    Postponed(R.string.app_session_postponed),
    SoldOut(R.string.app_tickets_soldOut),
    FewLeft(R.string.app_session_fewLeft),
}

/** Cancelled, else postponed, else sold out, else few tickets left; null for none. */
val SessionUpsert.sessionStatus: SessionStatus?
    get() = when {
        cancelled -> SessionStatus.Cancelled
        postponed -> SessionStatus.Postponed
        availability == SessionAvailability.SoldOut -> SessionStatus.SoldOut
        availability == SessionAvailability.FewLeft -> SessionStatus.FewLeft
        else -> null
    }

/** The label of a session's state: cancelled and postponed in the error colours, the rest in the primary's. */
@Composable
fun StatusPill(status: SessionStatus, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    val halted = status == SessionStatus.Cancelled || status == SessionStatus.Postponed
    Pill(
        stringResource(status.label),
        container = if (halted) scheme.errorContainer else scheme.primaryContainer,
        content = if (halted) scheme.onErrorContainer else scheme.onPrimaryContainer,
        modifier = modifier,
    )
}

/**
 * One session as a card: times, the category's colour, title, its line ([SessionModel.line]: place,
 * label, who and what else is on, how many times its activity is on), "on now", favorite. Dimmed
 * once it is over on the current festival day, and when it is cancelled (labelled, its title struck
 * through); labelled when postponed, sold out or nearly. Shared with detail screens. Without
 * [open], and for a session that names nothing but its label, the row leads nowhere. Such a session
 * is drawn lighter: an outline in place of the fill, its title and start in a regular weight, and
 * no category colour. On the screen
 * of the activity [about] the line says what the session presents it with, and a session titled by
 * that activity is headed by its place; without [countTimes]
 * it does not say how many times its activity is on.
 */
@Composable
fun SessionRow(
    session: SessionUpsert,
    open: ((SessionUpsert) -> Unit)?,
    showPlace: Boolean = true,
    showDay: Boolean = false,
    about: String? = null,
    countTimes: Boolean = true,
) {
    val env = LocalBlockEnv.current
    val scheme = MaterialTheme.colorScheme
    val formats = remember(env) { Formats.of(env) }
    val category = session.categoryId?.let { env.lookups.categories[it] }
    val accent = category?.color?.let { ThemeEngine.parseColor(it, LocalBrand.current.primaryIcon) } ?: LocalBrand.current.primaryIcon
    val cancelled = session.cancelled
    val marker = session.isLabelOnly
    val shape = RoundedCornerShape(LocalRadii.current.medium)
    val on = !cancelled && !session.postponed && formats.isOn(session.startsAt, session.endsAt, env.now())
    val over = formats.isOverToday(session.startsAt, session.endsAt, session.day, env.now())
    // From 1.5× text the time column would wrap: the times move above the title.
    val stacked = LocalDensity.current.fontScale >= 1.5f
    val start = formats.time(session.startsAt)
    val end = formats.time(session.endsAt)
    val day = if (showDay) formats.sessionDay(session.startsAt, session.day)?.let(formats::shortDay) else null
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .clip(shape)
            .then(
                when {
                    on -> Modifier.background(scheme.primaryContainer)
                    marker -> Modifier.border(1.dp, scheme.outlineVariant, shape)
                    else -> Modifier.background(scheme.surfaceContainerLow)
                },
            )
            .testTag("session.${session.id}")
            .then(if (open != null && Destination.opening(session) != null) Modifier.clickable(role = Role.Button) { open(session) } else Modifier)
            .alpha(if (over || cancelled) 0.5f else 1f)
            .padding(start = if (stacked) 4.dp else 14.dp, top = 12.dp, bottom = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!stacked) {
            Column(Modifier.width(timeColumnWidth(env.use24h, withDay = day != null))) {
                if (day != null) Text(day, style = MaterialTheme.typography.labelSmall, color = scheme.onSurfaceVariant, maxLines = 1)
                if (start.isNotEmpty()) {
                    Text(start, style = if (marker) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.titleSmall, color = scheme.onSurface, maxLines = 1)
                    if (end.isNotEmpty()) Text(end, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant, maxLines = 1)
                } else {
                    Text("–", style = MaterialTheme.typography.titleSmall, color = scheme.onSurfaceVariant)
                }
            }
        }
        Box(Modifier.padding(horizontal = 10.dp).width(3.dp).fillMaxHeight().clip(CircleShape).background(if (marker) Color.Transparent else accent))
        Column(Modifier.weight(1f).padding(start = 4.dp)) {
            if (stacked) {
                val times = listOfNotNull(day, formats.range(session.startsAt, session.endsAt).ifEmpty { null }).joinToString(" · ")
                if (times.isNotEmpty()) Text(times, style = MaterialTheme.typography.titleSmall, color = scheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 2.dp))
            }
            if (on) Pill(stringResource(R.string.app_schedule_live), container = scheme.primary, content = scheme.onPrimary, modifier = Modifier.padding(bottom = 4.dp))
            session.sessionStatus?.let { StatusPill(it, Modifier.padding(bottom = 4.dp)) }
            // On its activity's screen a session titled by the activity is headed by its place instead.
            val placeName = session.placeId?.let { env.lookups.places[it]?.name }?.takeIf { it.isNotBlank() }
            val titledByAbout = about != null && env.lookups.activities[about]?.title?.let { LineupModel.fold(it.trim()) == LineupModel.fold(session.title.trim()) } == true
            val headline = if (showPlace && titledByAbout && placeName != null) placeName else session.title
            Text(headline, style = if (marker) MaterialTheme.typography.bodyLarge else MaterialTheme.typography.titleMedium, color = scheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis, textDecoration = if (cancelled) TextDecoration.LineThrough else null)
            if (start.isEmpty()) Text(stringResource(R.string.app_schedule_timeTba), style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant)
            val place = if (showPlace && headline == session.title) ScheduleModel.placeLine(session.title, placeName) else null
            // The place and the length first, then what else the line says ([SessionModel.line]).
            val rest = sessionLine(session, null, formats, about, countTimes)
            val minutes = formats.minutes(session.startsAt, session.endsAt)
            val line = listOfNotNull(place, minutes?.let(formats::duration), rest).joinToString(" · ").ifEmpty { null }
            if (line != null) {
                val spoken = listOfNotNull(place, minutes?.let(formats::spokenDuration), rest).joinToString(", ")
                Row(modifier = Modifier.padding(top = 2.dp)) {
                    if (place != null) {
                        Icon(Icons.Rounded.Place, null, tint = scheme.onSurfaceVariant, modifier = Modifier.padding(top = 3.dp).size(14.dp))
                        Spacer(Modifier.width(4.dp))
                    }
                    Text(
                        line,
                        style = MaterialTheme.typography.bodyMedium,
                        color = scheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.semantics { contentDescription = spoken },
                    )
                }
            }
        }
        FavoriteButton(FavoriteKeys.session(session.id))
    }
}

/** The widths measured by [timeColumnWidth]: with a day it lays out some ninety texts, and every row asks. */
private val timeColumns = java.util.concurrent.ConcurrentHashMap<List<Any>, Int>()

/**
 * Wide enough for the widest time in the current font and text size, and [withDay], for the widest
 * day above it ("Wed, Sep 30"): every row of a list has the same column.
 */
@Composable
internal fun timeColumnWidth(use24h: Boolean, withDay: Boolean = false): Dp {
    val measurer = rememberTextMeasurer()
    val style = MaterialTheme.typography.titleSmall
    val dayStyle = MaterialTheme.typography.labelSmall
    val density = LocalDensity.current
    val formats = Formats.of(LocalBlockEnv.current)
    val key = listOf(use24h, withDay, style, dayStyle, density, formats.locale)
    val widest = remember(key) {
        timeColumns[key]?.let { return@remember it }
        val times = listOf("2026-01-01T10:00:00Z", "2026-01-01T22:00:00Z", "2026-01-01T12:59:00Z").map { formats.time(it) }
        val width = times.maxOf { measurer.measure(it, style, softWrap = false, maxLines = 1).size.width }
        if (!withDay) return@remember width.also { timeColumns[key] = it }
        // Each month on a day of two digits, and each weekday among them.
        val days = (1..12).flatMap { m -> (22..28).map { java.time.LocalDate.of(2026, m, it) } }.map(formats::shortDay).distinct()
        maxOf(width, days.maxOf { measurer.measure(it, dayStyle, softWrap = false, maxLines = 1).size.width }).also { timeColumns[key] = it }
    }
    return maxOf(52.dp, with(density) { widest.toDp() } + 4.dp)
}

