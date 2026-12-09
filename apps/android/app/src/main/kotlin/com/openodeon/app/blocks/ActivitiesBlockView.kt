package com.openodeon.app.blocks

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.gestures.snapping.SnapLayoutInfoProvider
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.LocalActivity
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.openodeon.app.R
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.Lookups
import com.openodeon.app.navigation.Destination
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.app.theme.brandTint
import com.openodeon.app.theme.branded
import com.openodeon.generated.ActivitiesBlock
import com.openodeon.generated.ActivityUpsert
import com.openodeon.generated.DataQuery
import com.openodeon.generated.QuerySort
import com.openodeon.generated.QuerySource
import com.openodeon.generated.QueryWhen
import com.openodeon.generated.SessionUpsert
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.round

/** What `activities@1` shows of its activities, besides drawing them. Pure: the tests call it without a composition. */
object ActivitiesModel {
    /** The edition's sessions, by start: what each activity's when line, days and places are read from. */
    val SESSIONS = DataQuery(source = QuerySource.Sessions, sort = QuerySort.Start)

    /** A preview (a few on the home screen): the query has a `limit`, or a `filter.when` of now or next. */
    fun isPreview(query: DataQuery): Boolean =
        query.limit != null || query.filter?.`when`.let { it == QueryWhen.Now || it == QueryWhen.Next }

    /** The sessions of [sessions] that name each activity, in their order. */
    fun byActivity(sessions: List<SessionUpsert>): Map<String, List<SessionUpsert>> {
        val out = HashMap<String, MutableList<SessionUpsert>>()
        sessions.forEach { s -> s.activityIds.orEmpty().distinct().forEach { out.getOrPut(it) { mutableListOf() }.add(s) } }
        return out
    }

    /** The interface strings of a when line: "Now", and a span of days ("Sat 16 – Sat 23"). */
    class Words(val now: String, val days: (String, String) -> String)

    /**
     * When an activity is on, from [theirs] (its sessions, by start): its next session that is
     * neither cancelled, postponed nor over ("Now · Main stage" while it runs, else "Fri 9 · 21:00 ·
     * Main stage", the place last so a short line cuts it first); without one (the edition is over
     * for it), its one day's last session, or its first and last days. Null without a session on a day.
     */
    fun whenLine(theirs: List<SessionUpsert>, now: Instant, formats: Formats, words: Words, placeName: (String) -> String?): String? {
        val today = formats.festivalDay(now)
        val next = theirs.firstOrNull { s ->
            if (s.cancelled || s.postponed) return@firstOrNull false
            val end = formats.parse(s.endsAt) ?: formats.parse(s.startsAt)
            if (end != null) !end.isBefore(now) else s.day?.let { runCatching { LocalDate.parse(it) }.getOrNull() }?.let { !it.isBefore(today) } ?: false
        }
        val place = { s: SessionUpsert -> s.placeId?.let(placeName)?.takeIf { it.isNotBlank() } }
        val text = { s: SessionUpsert ->
            listOfNotNull(
                formats.sessionDay(s.startsAt, s.day)?.let(formats::weekdayDay),
                formats.parse(s.startsAt)?.let(formats::time),
                place(s),
            ).joinToString(" · ")
        }
        if (next != null) {
            return if (formats.isOn(next.startsAt, next.endsAt, now)) listOfNotNull(words.now, place(next)).joinToString(" · ") else text(next)
        }
        val dated = theirs.mapNotNull { s -> formats.sessionDay(s.startsAt, s.day)?.let { s to it } }
        if (dated.isEmpty()) return null
        val days = dated.map { it.second }.distinct().sorted()
        return if (days.size == 1) text(dated.last().first) else words.days(formats.weekdayDay(days.first()), formats.weekdayDay(days.last()))
    }

    /** What a card or row says of an activity, and what the day and place chips match it on. */
    data class Facts(val whenLine: String?, val times: Int, val days: List<LocalDate>, val places: List<String>)

    /** [Facts] of each of [activities], from their sessions ([byActivity]): read once per block, not per row. */
    fun facts(
        activities: List<ActivityUpsert>,
        byActivity: Map<String, List<SessionUpsert>>,
        now: Instant,
        formats: Formats,
        words: Words,
        placeName: (String) -> String?,
    ): Map<String, Facts> = activities.associate { a ->
        val theirs = byActivity[a.id].orEmpty()
        a.id to Facts(
            whenLine = whenLine(theirs, now, formats, words, placeName),
            times = theirs.size,
            days = theirs.mapNotNull { formats.sessionDay(it.startsAt, it.day) }.distinct().sorted(),
            places = theirs.mapNotNull { it.placeId }.distinct(),
        )
    }

    /** The types [activities] hold, by their position. */
    fun typeOptions(activities: List<ActivityUpsert>, lookups: Lookups): List<FilterOption> {
        val held = activities.mapNotNull { it.activityTypeId }.toSet()
        return lookups.activityTypes.values.filter { it.id in held }.sortedBy { it.position }.map { FilterOption(it.id, it.name) }
    }

    /** The places of their sessions, by the places' position. */
    fun placeOptions(facts: Collection<Facts>, lookups: Lookups): List<FilterOption> {
        val held = facts.flatMap { it.places }.toSet()
        return lookups.places.values.filter { it.id in held }.sortedBy { it.position }.map { FilterOption(it.id, it.name) }
    }

    /** The festival days of their sessions, a chip each (or a month each, as the lineup). */
    fun dayOptions(facts: Collection<Facts>, formats: Formats): List<FilterOption> =
        LineupModel.dayOptions(facts.flatMap { it.days }.distinct().sorted(), formats)

    /** The keys of the filters of `activities@1`: by type, by a tag kind ([tagKey]), by day and by place. */
    const val TYPE = "type"
    const val DAY = "day"
    const val PLACE = "place"

    /** The key of the tag filter [id] of `filterByTagKinds`. */
    fun tagKey(id: String) = "tag.$id"

    /**
     * The block's filters, in their order: type, each tag filter of `filterByTagKinds` (named by
     * its label, else its kind's slug as words), day, place. Those with fewer than two options are
     * not offered ([VisitorFilters.offered]).
     */
    fun filters(
        props: com.openodeon.generated.ActivitiesProps,
        activities: List<ActivityUpsert>,
        facts: Map<String, Facts>,
        lookups: Lookups,
        tagOptions: (String) -> List<FilterOption>,
        formats: Formats,
        names: Names,
    ): List<VisitorFilter> = buildList {
        if (props.filterByType == true) add(VisitorFilter(TYPE, names.type, typeOptions(activities, lookups)))
        props.filterByTagKinds.orEmpty().distinctBy { it.id }.forEach { f ->
            add(VisitorFilter(tagKey(f.id), f.label?.takeIf { it.isNotBlank() } ?: VisitorFilters.tagKindLabel(f.tagKind), tagOptions(f.tagKind)))
        }
        if (props.filterByDay == true) add(VisitorFilter(DAY, names.day, dayOptions(facts.values, formats)))
        if (props.filterByPlace == true) add(VisitorFilter(PLACE, names.place, placeOptions(facts.values, lookups)))
    }

    /** The names of the filters that are not a tag kind's, in the visitor's language. */
    class Names(val type: String, val day: String, val place: String)

    /** What [a] holds for each filter: its type, its tags (for every tag filter), its days and their months, its places. */
    fun values(a: ActivityUpsert, facts: Facts?, filters: List<VisitorFilter>): Map<String, List<String>> {
        val days = facts?.days.orEmpty()
        return filters.associate { f ->
            f.key to when (f.key) {
                TYPE -> listOfNotNull(a.activityTypeId)
                DAY -> days.map { it.toString() } + days.map { YearMonth.from(it).toString() }.distinct()
                PLACE -> facts?.places.orEmpty()
                else -> a.tagIds.orEmpty()
            }
        }
    }

    /** What each of [activities] holds for [filters], read once ([FilterIndex]). */
    fun index(activities: List<ActivityUpsert>, facts: Map<String, Facts>, filters: List<VisitorFilter>): FilterIndex<ActivityUpsert> =
        FilterIndex(activities, filters) { values(it, facts[it.id], filters) }

    /** The activities of [index] the search and [picks] keep, in their order, with each option's count. */
    fun filter(index: FilterIndex<ActivityUpsert>, picks: Map<String, List<String>>, search: String = ""): VisitorFilters.Applied<ActivityUpsert> {
        val folded = LineupModel.fold(search.trim())
        return index.apply(picks, if (folded.isEmpty()) null else { activity -> LineupModel.fold(activity.title).contains(folded) })
    }

    /** [filter] of an index made for the call. */
    fun filter(
        activities: List<ActivityUpsert>,
        facts: Map<String, Facts>,
        filters: List<VisitorFilter>,
        picks: Map<String, List<String>>,
        search: String = "",
    ): VisitorFilters.Applied<ActivityUpsert> = filter(index(activities, facts, filters), picks, search)

    /**
     * Under a heading per type (its plural name), types by position and those without a type last
     * under [other], when [activities] hold two types or more and the type filter has not exactly
     * one pick ([typePicked]); else one group
     * without a heading. Each group keeps their order.
     */
    fun groups(activities: List<ActivityUpsert>, lookups: Lookups, typePicked: Boolean, other: String): List<Pair<String?, List<ActivityUpsert>>> {
        val byType = activities.groupBy { a -> a.activityTypeId?.takeIf { it in lookups.activityTypes } }
        val types = byType.keys.mapNotNull { it?.let(lookups.activityTypes::get) }.sortedBy { it.position }
        if (typePicked || types.size < 2) return listOf(null to activities)
        return types.map { t -> t.namePlural.ifBlank { t.name } to byType.getValue(t.id) } + listOfNotNull(byType[null]?.let { other to it })
    }
}

/**
 * `activities@1`: the activities of the block's query, in its order, each opening its screen.
 *
 * A preview (a query with a limit, [ActivitiesModel.isPreview]) is a heading with "See all" (the
 * block's link) and one row of cards that scrolls sideways (`grid`) or a few rows (`list`). The
 * full list adds a search box and the visitor filters ([ListFilters]: type, each tag kind of
 * `filterByTagKinds`, day, place), and puts the activities under a heading per type; `grid` draws them as cards in columns, `list` as rows.
 * A card: the picture (4:3), the favorite on it, the type, the title on up to two lines, the when line
 * ([ActivitiesModel.whenLine]) and how many times it is on.
 */
@Composable
fun ActivitiesBlockView(block: ActivitiesBlock) {
    BoxWithConstraints { activitiesParts(block, maxWidth)?.let { BlockParts(it) } }
}

/**
 * The activities as parts, for a list [width] wide: the heading, the search box, the filters, then
 * under each type's heading a part per line of cards (`grid`) or per row (`list`); a preview's
 * carousel is one part. Null while the query has no answer or when it has no activity.
 */
@Composable
fun activitiesParts(block: ActivitiesBlock, width: Dp): List<BlockPart>? {
    val env = LocalBlockEnv.current
    val p = block.props
    val all = rememberQuery(p.query, ItemTypes.activities) ?: return null
    if (all.isEmpty()) return null
    val formats = remember(env) { Formats.of(env) }
    val sessions = rememberQuery(ActivitiesModel.SESSIONS, ItemTypes.sessions).orEmpty()
    val byActivity = remember(sessions) { ActivitiesModel.byActivity(sessions) }
    val res = LocalContext.current.resources
    val words = remember(res) {
        ActivitiesModel.Words(now = res.getString(R.string.app_activities_now), days = { a, b -> res.getString(R.string.app_activities_days, a, b) })
    }
    val facts = remember(all, byActivity, formats, env.lookups, words) {
        ActivitiesModel.facts(all, byActivity, env.now(), formats, words) { env.lookups.places[it]?.name }
    }
    val link = rememberLink(p.link)
    val seeAll = link?.let { p.link?.label?.takeIf { l -> l.isNotBlank() } ?: stringResource(R.string.app_activities_seeAll) }
    val spacing = LocalSpacing.current
    val item = spacing.item
    val list = block.variant == "list"
    val parts = mutableListOf<BlockPart>()
    if (!p.heading.isNullOrBlank() || seeAll != null) {
        parts += BlockPart("heading", "heading") { HeadingRow(p.heading, seeAll) { link?.let { env.onOpen(it.destination) } } }
    }
    fun rows(group: Int, members: List<ActivityUpsert>, showType: Boolean) {
        members.forEachIndexed { index, a ->
            parts += BlockPart("$group:${a.id}", "row", if (index == 0) item else 0.dp) { ActivityRow(a, index, facts[a.id], showType) }
        }
    }

    if (ActivitiesModel.isPreview(p.query)) {
        if (list) rows(0, all, showType = true) else parts += BlockPart("carousel", "carousel", item) { ActivityCarousel(all, facts) }
        return parts
    }

    val names = ActivitiesModel.Names(
        type = stringResource(R.string.app_filter_type),
        day = stringResource(R.string.app_filter_day),
        place = stringResource(R.string.app_filter_place),
    )
    val filters = remember(p, all, facts, env.lookups, formats, names.type, names.day, names.place) {
        ActivitiesModel.filters(p, all, facts, env.lookups, { kind -> ScheduleModel.tagOptions(all.map { it.tagIds }, kind, env) }, formats, names)
    }
    val state = rememberFilterPicks(block.id)
    val search = if (p.search == true) state.search else ""
    val picks = VisitorFilters.effective(state.picks, filters)
    val index = remember(all, facts, filters) { ActivitiesModel.index(all, facts, filters) }
    val applied = remember(index, picks, search) { ActivitiesModel.filter(index, picks, search) }
    val shown = applied.kept
    // With exactly one type picked, no heading says the type and no card repeats it.
    val onePicked = picks[ActivitiesModel.TYPE]?.size == 1
    val other = stringResource(R.string.app_activities_other)
    val groups = remember(shown, env.lookups, onePicked, other) { ActivitiesModel.groups(shown, env.lookups, onePicked, other) }

    if (p.search == true) {
        parts += BlockPart("search", "search", item) {
            OutlinedTextField(
                value = state.search,
                onValueChange = { state.search = it },
                placeholder = { Text(stringResource(R.string.app_activities_search)) },
                leadingIcon = { Icon(Icons.Rounded.Search, null) },
                trailingIcon = { SearchClearButton(state.search) { state.search = "" } },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                shape = LocalRadii.current.pill,
                colors = OutlinedTextFieldDefaults.colors().branded(),
                modifier = Modifier.padding(horizontal = gutter()).fillMaxWidth(),
            )
        }
    }
    val narrowed = picks.isNotEmpty() || search.isNotBlank()
    if (listFiltersShow(filters, shown.size, narrowed)) {
        parts += BlockPart("filters", "filters", item) { ListFilters(filters, state, applied.counts, shown.size, narrowed) }
    }
    if (shown.isEmpty()) {
        parts += BlockPart("empty", "empty", item) { FilterEmptyState(rememberClearAll(state)) }
        return parts
    }
    // Cards in columns, as many as the lineup's grid ([LineupModel.columns]).
    val columns = LineupModel.columns(width - gutter() * 2, item, LocalDensity.current.fontScale).coerceAtLeast(2)
    groups.forEachIndexed { g, (heading, members) ->
        heading?.let { parts += BlockPart("group:$g", "group", item) { GroupHeading(it) } }
        // The type is said once: by the group's heading, or by the type filter's one pick.
        val showType = heading == null && !onePicked
        if (list) {
            rows(g, members, showType)
        } else {
            members.chunked(columns).forEachIndexed { r, row ->
                parts += BlockPart("$g:${row.first().id}", "cards", if (r == 0) item else item + 4.dp) { ActivityGridRow(row, columns, facts, showType) }
            }
        }
    }
    return parts
}

/**
 * The block's heading, and "See all" ([seeAll], null: none) trailing it: with it the whole row is
 * one button that opens the link, the heading as much as "See all". Nothing without either.
 */
@Composable
private fun HeadingRow(heading: String?, seeAll: String?, onSeeAll: () -> Unit) {
    if (heading.isNullOrBlank() && seeAll == null) return
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (seeAll != null) Modifier.testTag("activities.seeAll").clickable(role = Role.Button, onClick = onSeeAll).heightIn(min = 48.dp) else Modifier)
            .padding(start = gutter(), end = if (seeAll != null) gutter() - 4.dp else gutter()),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f)) {
            if (!heading.isNullOrBlank()) {
                Text(heading, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onBackground, modifier = Modifier.semantics { heading() })
            }
        }
        if (seeAll != null) {
            Text(seeAll, style = MaterialTheme.typography.labelLarge, color = LocalBrand.current.primaryText, modifier = Modifier.padding(start = 12.dp))
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = LocalBrand.current.primaryText, modifier = Modifier.size(20.dp))
        }
    }
}

/**
 * One row of cards that scrolls sideways from the gutter, card by card. A preview holds a few
 * cards, all laid out: the row is as tall as its tallest card whichever cards are in sight.
 */
@Composable
private fun ActivityCarousel(activities: List<ActivityUpsert>, facts: Map<String, ActivitiesModel.Facts>) {
    val scroll = rememberScrollState()
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val width = minOf(264.dp, maxWidth * 0.8f)
        val step = with(density) { (width + 12.dp).toPx() }
        // A fling ends with a card at the gutter: the next one the way it goes, else the nearest.
        val snap = remember(scroll, step) {
            object : SnapLayoutInfoProvider {
                override fun calculateSnapOffset(velocity: Float): Float {
                    val at = scroll.value / step
                    val card = when {
                        velocity > 0f -> ceil(at)
                        velocity < 0f -> floor(at)
                        else -> round(at)
                    }
                    return (card * step).coerceIn(0f, scroll.maxValue.toFloat()) - scroll.value
                }
            }
        }
        Row(
            Modifier.horizontalScroll(scroll, flingBehavior = rememberSnapFlingBehavior(snap)).padding(horizontal = gutter()),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.Top,
        ) {
            activities.forEach { a -> key(a.id) { ActivityCard(a, facts[a.id], showType = true, Modifier.width(width)) } }
        }
    }
}

/** A line of a grid of cards, [columns] across; a line that is short keeps the columns' width. */
@Composable
private fun ActivityGridRow(row: List<ActivityUpsert>, columns: Int, facts: Map<String, ActivitiesModel.Facts>, showType: Boolean) {
    Row(Modifier.padding(horizontal = gutter()), horizontalArrangement = Arrangement.spacedBy(LocalSpacing.current.item), verticalAlignment = Alignment.Top) {
        row.forEach { a -> ActivityCard(a, facts[a.id], showType, Modifier.weight(1f)) }
        repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
    }
}

/** An activity's picture (4:3, the favorite on it), its type ([showType]: not under its type's heading), its title on up to two lines, its when line and its count of times. */
@Composable
private fun ActivityCard(a: ActivityUpsert, facts: ActivitiesModel.Facts?, showType: Boolean, modifier: Modifier) {
    val env = LocalBlockEnv.current
    val shape = RoundedCornerShape(LocalRadii.current.large)
    val image = a.imageId?.takeIf { env.lookups.media.containsKey(it) }
    Column(
        modifier.clip(pictureCardShape()).testTag("activity.${a.id}").clickable(role = Role.Button) { env.onOpen(Destination.Activity(a.id)) },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.fillMaxWidth().aspectRatio(4f / 3f).clip(shape)) {
            MediaImage(image, Modifier.fillMaxSize(), description = "", placeholderIcon = if (image == null) Icons.Rounded.LocalActivity else null)
            FavoriteButton(FavoriteKeys.activity(a.id), Modifier.align(Alignment.TopEnd).padding(2.dp), onImage = true)
        }
        Column(Modifier.padding(horizontal = 2.dp).padding(bottom = 2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (showType) typeName(a)?.let {
                Text(it, style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold), color = LocalBrand.current.accentText, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            // As tall as its own title: the when line follows it, whatever the card beside it holds.
            Text(a.title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground, maxLines = 2, overflow = TextOverflow.Ellipsis)
            facts?.whenLine?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            times(facts)?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
        }
    }
}

/**
 * The row at [index] of a list of activities, a divider above every one but the first: a square
 * thumbnail (the activity glyph on a tile without a picture), the type ([showType]), the title, the
 * when line with its count of times, and the favorite.
 */
@Composable
private fun ActivityRow(a: ActivityUpsert, index: Int, f: ActivitiesModel.Facts?, showType: Boolean) {
    val env = LocalBlockEnv.current
    val small = RoundedCornerShape(LocalRadii.current.small)
    Column {
        if (index > 0) HorizontalDivider(Modifier.padding(start = gutter() + 72.dp, end = gutter()), color = MaterialTheme.colorScheme.outlineVariant)
        Row(
            Modifier
                .fillMaxWidth()
                .testTag("activity.${a.id}").clickable(role = Role.Button) { env.onOpen(Destination.Activity(a.id)) }
                .padding(start = gutter(), end = gutter() - 8.dp, top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val image = a.imageId?.takeIf { env.lookups.media.containsKey(it) }
            if (image != null) {
                MediaImage(image, Modifier.size(56.dp).clip(small), description = "")
            } else {
                // The glyph on a tile of the pictures' shape, so a list with and without pictures stays even.
                val mark = LocalBrand.current.primaryIcon
                Box(Modifier.size(56.dp).clip(small).background(brandTint(mark)), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.LocalActivity, null, tint = mark, modifier = Modifier.size(28.dp))
                }
            }
            Column(Modifier.weight(1f).padding(horizontal = 16.dp)) {
                if (showType) {
                    typeName(a)?.let {
                        Text(it, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold), color = LocalBrand.current.accentText, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                Text(a.title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
                val line = listOfNotNull(f?.whenLine, times(f)).joinToString(" · ")
                if (line.isNotEmpty()) {
                    Text(line, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            FavoriteButton(FavoriteKeys.activity(a.id))
        }
    }
}

/** The name of [a]'s type, when the lookups hold it. */
@Composable
private fun typeName(a: ActivityUpsert): String? = SessionModel.type(a, LocalBlockEnv.current.lookups)?.name?.takeIf { it.isNotBlank() }

/** "3 times", when it is on twice or more. */
@Composable
private fun times(facts: ActivitiesModel.Facts?): String? {
    val n = facts?.times ?: return null
    if (n < 2) return null
    return pluralStringResource(R.plurals.app_session_times, n, n)
}
