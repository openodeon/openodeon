package com.openodeon.app.blocks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openodeon.app.R
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.navigation.Destination
import com.openodeon.app.promos.ListLayout
import com.openodeon.app.promos.ListPromo
import com.openodeon.app.promos.listPromos
import com.openodeon.core.PromoListSlot
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.generated.DataQuery
import com.openodeon.generated.LineupBlock
import com.openodeon.generated.ParticipantUpsert
import com.openodeon.generated.QuerySort
import com.openodeon.generated.QuerySource
import com.openodeon.generated.SessionUpsert
import java.text.Normalizer
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import androidx.compose.material3.OutlinedTextFieldDefaults
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.branded

object LineupModel {
    /** The day chips: a chip per day, or past [ScheduleDates.DAY_CHIPS_MAX] days a chip per month (`YYYY-MM`). */
    fun dayOptions(days: List<LocalDate>, formats: Formats): List<FilterOption> =
        if (days.size > ScheduleDates.DAY_CHIPS_MAX) {
            days.map(YearMonth::from).distinct().map { FilterOption(it.toString(), formats.monthLabel(it)) }
        } else {
            days.map { FilterOption(it.toString(), formats.shortDay(it)) }
        }

    /** The keys of the filters of `lineup@1`: by its tag kind, by day. */
    const val TAG = "tag"
    const val DAY = "day"

    /**
     * The block's filters: its tag kind's (named `filterLabel`, else the kind's slug as words), then
     * the days ([days]: each participant's festival days) with `filterByDay`.
     */
    fun filters(
        props: com.openodeon.generated.LineupProps,
        people: List<ParticipantUpsert>,
        days: Map<String, List<LocalDate>>,
        formats: Formats,
        dayName: String,
        tagOptions: (String) -> List<FilterOption>,
    ): List<VisitorFilter> = buildList {
        props.filterByTagKind?.let { kind ->
            add(VisitorFilter(TAG, props.filterLabel?.takeIf { it.isNotBlank() } ?: VisitorFilters.tagKindLabel(kind), tagOptions(kind)))
        }
        if (props.filterByDay == true) {
            val held = people.flatMap { days[it.id].orEmpty() }.distinct().sorted()
            add(VisitorFilter(DAY, dayName, dayOptions(held, formats)))
        }
    }

    /** What each of [people] holds for [filters], read once ([FilterIndex]). */
    fun index(people: List<ParticipantUpsert>, days: Map<String, List<LocalDate>>, filters: List<VisitorFilter>): FilterIndex<ParticipantUpsert> =
        FilterIndex(people, filters) { person ->
            val theirs = days[person.id].orEmpty()
            mapOf(TAG to person.tagIds.orEmpty(), DAY to theirs.map { it.toString() } + theirs.map { YearMonth.from(it).toString() }.distinct())
        }

    /** The people of [index] whose name holds [search] (without case or accents) that [picks] keep, with each option's count. */
    fun filter(index: FilterIndex<ParticipantUpsert>, picks: Map<String, List<String>>, search: String = ""): VisitorFilters.Applied<ParticipantUpsert> {
        val folded = fold(search.trim())
        return index.apply(picks, if (folded.isEmpty()) null else { person -> fold(person.name).contains(folded) })
    }

    /** [filter] of an index made for the call. */
    fun filter(
        people: List<ParticipantUpsert>,
        days: Map<String, List<LocalDate>>,
        filters: List<VisitorFilter>,
        picks: Map<String, List<String>>,
        search: String = "",
    ): VisitorFilters.Applied<ParticipantUpsert> = filter(index(people, days, filters), picks, search)

    /** Without case or accents: "etoiles" finds "Les Étoiles". */
    fun fold(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFD).replace(marks, "").lowercase()

    private val marks = Regex("\\p{M}+")

    /** Groups under the first tag of [kind] each participant holds, in the tags' order; "Other" last. */
    fun groups(people: List<ParticipantUpsert>, kind: String?, env: BlockEnv, other: String): List<Pair<String?, List<ParticipantUpsert>>> {
        if (kind == null) return listOf(null to people)
        val tags = env.lookups.tags.values.filter { it.kind == kind }.sortedBy { it.position }
        val byTag = people.groupBy { p -> tags.firstOrNull { it.id in p.tagIds.orEmpty() }?.id }
        return tags.mapNotNull { t -> byTag[t.id]?.let { t.name to it } } + listOfNotNull(byTag[null]?.let { other to it })
    }

    /**
     * The columns of a grid [width] wide: as many 170 dp cards as fit, at least two, one fewer at
     * the largest font sizes.
     */
    fun columns(width: Dp, gap: Dp, fontScale: Float): Int {
        val fit = ((width + gap) / (170.dp + gap)).toInt().coerceAtLeast(2)
        return if (fontScale >= 1.8f) fit - 1 else fit
    }

    /** A line of a grid: one headliner across the width ([large]), or up to [columns] cards. */
    data class GridRow(val people: List<ParticipantUpsert>, val large: Boolean, val columns: Int)

    /** The lines of a grid: headliners (rank 1) first, one per line, unless everyone is one; then the others by [columns]. */
    fun gridRows(people: List<ParticipantUpsert>, columns: Int): List<GridRow> {
        val top = people.filter { it.rank == 1 }
        val stand = columns > 1 && top.size < people.size
        val headliners = if (stand) top else emptyList()
        val rest = if (stand) people.filter { it.rank != 1 } else people
        return headliners.map { GridRow(listOf(it), large = true, columns) } + rest.chunked(columns).map { GridRow(it, large = false, columns) }
    }

    /**
     * The lineup's list as promos are placed in it ([ListLayout]), counting participants: a
     * grid's lines (a headliner one of its own) or a directory's rows; under a tag's heading a
     * group; a poster wall is a group, never cut by a promo.
     */
    fun layout(groups: List<Pair<String?, List<ParticipantUpsert>>>, variant: String?, grids: List<List<GridRow>>?): ListLayout =
        ListLayout(
            groups.mapIndexed { i, (heading, members) ->
                val lines = grids?.get(i)
                when {
                    variant == "list" || heading != null -> ListLayout.Group(members.size)
                    lines != null -> ListLayout.Lines(lines.map { it.people.size })
                    else -> ListLayout.Run(members.size)
                }
            },
        )

    /**
     * When and where a participant plays, from [theirs] (their sessions, by start): the next
     * performance not over at [now], else the last, as "Sun 15 · 9:15 PM · Vino Stage", the stage
     * last so a short row cuts it first. Null without a timed session. Cancelled sessions do not
     * count.
     */
    fun performanceLabel(theirs: List<SessionUpsert>, now: Instant, formats: Formats, placeName: (String) -> String?): String? {
        val timed = theirs.filter { !it.cancelled }.mapNotNull { s -> formats.parse(s.startsAt)?.let { s to it } }
        val (s, _) = timed.firstOrNull { (s, start) -> (formats.parse(s.endsAt) ?: start).isAfter(now) } ?: timed.lastOrNull() ?: return null
        return listOfNotNull(formats.sessionDay(s.startsAt, s.day)?.let(formats::weekdayDay), formats.time(s.startsAt), s.placeId?.let(placeName)).joinToString(" · ")
    }
}

/**
 * `lineup@1`: the participants of the block's query, in its order. `grid`: square pictures with the
 * name under them, headliners (rank 1) first across the width; `list`: names as a poster wall sized by rank;
 * `directory`: compact rows with a thumbnail. `groupByTagKind` puts them under a heading per tag,
 * `showDays` adds the festival days each plays (a directory row: their next performance's day,
 * start and stage, else those days). Filters ([ListFilters]): `filterByTagKind` (named
 * `filterLabel`) and `filterByDay` (months past [ScheduleDates.DAY_CHIPS_MAX] days); `search` a
 * box that matches names without case or accents.
 */
@Composable
fun LineupBlockView(block: LineupBlock) {
    BoxWithConstraints { lineupParts(block, maxWidth)?.let { BlockParts(it) } }
}

/**
 * The lineup as parts, for a list [width] wide: the heading, the search box, the filters, then
 * under each group's heading a part per line of cards (`grid`), per row (`directory`), or the
 * poster wall whole (`list`). Null while the query has no answer or when it has no participant.
 */
@Composable
fun lineupParts(block: LineupBlock, width: Dp): List<BlockPart>? {
    val env = LocalBlockEnv.current
    val p = block.props
    val all = rememberQuery(p.query, ItemTypes.participants) ?: return null
    if (all.isEmpty()) return null
    val formats = remember(env) { Formats.of(env) }
    val needsDays = p.showDays == true || p.filterByDay == true
    val sessions = if (needsDays) rememberQuery(DataQuery(source = QuerySource.Sessions, sort = QuerySort.Start), ItemTypes.sessions).orEmpty() else emptyList()
    // Each participant's sessions, by start, theirs and their activities': read once, not per row.
    val theirs: Map<String, List<SessionUpsert>> = remember(sessions, env.lookups) { SessionModel.byParticipant(sessions, env.lookups.activities) }
    val days: Map<String, List<LocalDate>> = remember(theirs, formats) {
        theirs.mapValues { (_, list) -> list.mapNotNull { formats.sessionDay(it.startsAt, it.day) }.distinct().sorted() }.filterValues { it.isNotEmpty() }
    }
    val dayName = stringResource(R.string.app_filter_day)
    val filters = remember(p, all, days, formats, env.lookups, dayName) {
        LineupModel.filters(p, all, days, formats, dayName) { kind -> ScheduleModel.tagOptions(all.map { it.tagIds }, kind, env) }
    }
    val state = rememberFilterPicks(block.id)
    val search = if (p.search == true) state.search else ""
    val picks = VisitorFilters.effective(state.picks, filters)
    val index = remember(all, days, filters) { LineupModel.index(all, days, filters) }
    val applied = remember(index, picks, search) { LineupModel.filter(index, picks, search) }
    val people = applied.kept
    val other = stringResource(R.string.app_lineup_other)
    val spacing = LocalSpacing.current
    val item = spacing.item
    val parts = mutableListOf<BlockPart>()
    if (!p.heading.isNullOrBlank()) parts += BlockPart("heading", "heading") { BlockHeading(p.heading, gap = false) }
    if (p.search == true) {
        parts += BlockPart("search", "search", item) {
            OutlinedTextField(
                value = state.search,
                onValueChange = { state.search = it },
                placeholder = { Text(stringResource(R.string.app_lineup_search)) },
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
    if (listFiltersShow(filters, people.size, narrowed)) {
        parts += BlockPart("filters", "filters", item) { ListFilters(filters, state, applied.counts, people.size, narrowed) }
    }
    if (people.isEmpty()) {
        // Filtered to nothing: no promo alone in an empty list.
        listPromos(block.id, PromoListSlot.LINEUP, ListLayout.rows(0))
        parts += BlockPart("empty", "empty", item) { FilterEmptyState(rememberClearAll(state)) }
        return parts
    }
    val dayLabel = { id: String -> if (p.showDays == true) days[id]?.joinToString(" · ") { formats.weekday(it) } else null }
    val groups = remember(people, p.groupByTagKind, env.lookups, other) { LineupModel.groups(people, p.groupByTagKind, env, other) }
    val fontScale = LocalDensity.current.fontScale
    val gutter = gutter()
    val grids = if (block.variant != "list" && block.variant != "directory") {
        remember(groups, width, gutter, item, fontScale) {
            val columns = LineupModel.columns(width - gutter * 2, item, fontScale)
            groups.map { LineupModel.gridRows(it.second, columns) }
        }
    } else {
        null
    }
    val layout = remember(groups, block.variant, grids) { LineupModel.layout(groups, block.variant, grids) }
    val placed = listPromos(block.id, PromoListSlot.LINEUP, layout)
    // What a directory row says under each name: worked out once for the list, not per row drawn.
    val subtitles: Map<String, String?> = if (block.variant == "directory" && p.showDays == true) {
        val minute = env.now().epochSecond / 60
        remember(people, theirs, formats, env.lookups, days, minute) {
            people.associate { person ->
                person.id to (LineupModel.performanceLabel(theirs[person.id].orEmpty(), env.now(), formats) { env.lookups.places[it]?.name } ?: dayLabel(person.id))
            }
        }
    } else {
        emptyMap()
    }
    groups.forEachIndexed { g, (heading, members) ->
        val run = layout.parts[g] !is ListLayout.Group
        if (!run) placed.at(g, 0)?.let { promo -> parts += BlockPart("promo:$g", "promo", item) { PromoRow(promo) } }
        heading?.let { parts += BlockPart("group:$g", "group", item) { GroupHeading(it) } }
        val promoAt = { r: Int -> if (run) placed.at(g, r) else null }
        when {
            block.variant == "list" -> parts += BlockPart("wall:$g", "wall", item) { PosterWall(members) }
            block.variant == "directory" -> members.forEachIndexed { index, person ->
                val promo = promoAt(index)
                parts += BlockPart("$g:${person.id}", "row", if (index == 0) item else 0.dp) { PersonRow(person, index, promo, subtitles[person.id]) }
            }
            grids != null -> grids[g].forEachIndexed { r, row ->
                val promo = promoAt(r)
                parts += BlockPart("$g:${row.people.firstOrNull()?.id ?: r}", if (row.large) "headliners" else "cards", if (r == 0) item else item + 4.dp) {
                    PeopleGridRow(row, dayLabel, promo)
                }
            }
        }
    }
    return parts
}

/**
 * A line of a grid of cards ([LineupModel.columns] across): the picture square, so a poster keeps
 * its own lettering, the name and the days under it, the favorite on the picture. Headliners
 * (rank 1) each take a line across the whole width ([LineupModel.gridRows]). A [promo] goes above
 * the line.
 */
@Composable
private fun PeopleGridRow(row: LineupModel.GridRow, days: (String) -> String?, promo: ListPromo?) {
    val spacing = LocalSpacing.current
    Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(spacing.item + 4.dp)) {
        promo?.let { key("promo") { PromoView(it.item, it.slot) } }
        if (row.large) {
            row.people.forEach { PersonCard(it, days(it.id), large = true, Modifier.fillMaxWidth()) }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(spacing.item), verticalAlignment = Alignment.Top) {
                row.people.forEach { PersonCard(it, days(it.id), large = false, Modifier.weight(1f)) }
                repeat(row.columns - row.people.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** A participant's picture with the name (and [subtitle]) under it; [large] for a headliner. */
@Composable
private fun PersonCard(person: ParticipantUpsert, subtitle: String?, large: Boolean, modifier: Modifier) {
    val env = LocalBlockEnv.current
    val shape = RoundedCornerShape(LocalRadii.current.large)
    val lines = if (LocalDensity.current.fontScale >= 1.5f) 3 else 2
    Column(
        modifier
            .clip(pictureCardShape())
            .testTag("participant.${person.id}").clickable(role = Role.Button) { env.onOpen(Destination.Participant(person.id)) },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.fillMaxWidth().aspectRatio(if (large) 1.6f else 1f).clip(shape)) {
            MediaImage(person.imageId, Modifier.fillMaxSize(), description = "", placeholderIcon = if (person.imageId == null) Icons.Rounded.Person else null)
            FavoriteButton(FavoriteKeys.participant(person.id), Modifier.align(Alignment.TopEnd).padding(2.dp), onImage = true)
        }
        Column(Modifier.padding(horizontal = 2.dp).padding(bottom = 2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                person.name,
                style = if (large) MaterialTheme.typography.titleLarge else MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
                maxLines = lines,
                overflow = TextOverflow.Ellipsis,
            )
            subtitle?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** Names as a poster: headliners largest, each rank a step smaller, separated by dots. */
@Composable
private fun PosterWall(people: List<ParticipantUpsert>) {
    val env = LocalBlockEnv.current
    Layout(
        content = {
            people.forEachIndexed { i, person ->
                // A dot before every name but the first; the layout leaves out the one a line starts with.
                if (i > 0) Text("·", style = MaterialTheme.typography.titleLarge.copy(fontSize = 19.sp), color = MaterialTheme.colorScheme.outline)
                val size = when (person.rank) {
                    1 -> 30.sp
                    2 -> 23.sp
                    3 -> 19.sp
                    else -> 16.sp
                }
                // The first two ranks are titles; the others are text, in the theme's text font.
                val family = if (person.rank == 1 || person.rank == 2) MaterialTheme.typography.titleLarge.fontFamily else MaterialTheme.typography.titleMedium.fontFamily
                Text(
                    person.name,
                    style = MaterialTheme.typography.titleLarge.copy(fontFamily = family, fontSize = size, lineHeight = size * 1.2f),
                    color = if (person.rank == 1) LocalBrand.current.primaryText else MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier.clip(RoundedCornerShape(4.dp)).testTag("participant.${person.id}").clickable(role = Role.Button) { env.onOpen(Destination.Participant(person.id)) },
                )
            }
        },
        modifier = Modifier.padding(horizontal = gutter()).fillMaxWidth(),
    ) { measurables, constraints ->
        val placeables = measurables.map { it.measure(constraints.copy(minWidth = 0, minHeight = 0)) }
        val gap = 8.dp.roundToPx()
        val lineGap = 6.dp.roundToPx()
        // Name n is at 2n, the dot before it at 2n - 1. A line is the indices it places.
        val lines = mutableListOf(mutableListOf<Int>())
        var width = 0
        for (n in people.indices) {
            val name = placeables[2 * n]
            val dot = placeables.getOrNull(2 * n - 1)
            val joined = if (dot == null) name.width else width + gap + dot.width + gap + name.width
            if (lines.last().isNotEmpty() && joined > constraints.maxWidth) {
                lines += mutableListOf(2 * n)
                width = name.width
            } else {
                if (lines.last().isNotEmpty()) lines.last() += 2 * n - 1
                lines.last() += 2 * n
                width = joined
            }
        }
        val heights = lines.map { line -> line.maxOfOrNull { placeables[it].height } ?: 0 }
        layout(constraints.maxWidth, heights.sum() + lineGap * (lines.size - 1).coerceAtLeast(0)) {
            var y = 0
            lines.forEachIndexed { l, line ->
                var x = (constraints.maxWidth - (line.sumOf { placeables[it].width } + gap * (line.size - 1))) / 2
                line.forEach {
                    placeables[it].placeRelative(x.coerceAtLeast(0), y + (heights[l] - placeables[it].height) / 2)
                    x += placeables[it].width + gap
                }
                y += heights[l] + lineGap
            }
        }
    }
}

/** Rows with a round thumbnail, a promo before a row where [promoAt] names one; shared with detail screens and favorites. */
@Composable
fun PeopleList(people: List<ParticipantUpsert>, promoAt: (Int) -> ListPromo? = { null }, subtitle: (String) -> String? = { null }) {
    Column {
        people.forEachIndexed { index, person -> PersonRow(person, index, promoAt(index), subtitle(person.id)) }
    }
}

/**
 * The row at [index] of a list of people: a [promo] before it, else a divider above every row but
 * the first, then the thumbnail, the name, [subtitle] (else the start of the bio) and the favorite.
 */
@Composable
private fun PersonRow(person: ParticipantUpsert, index: Int, promo: ListPromo?, subtitle: String?) {
    val env = LocalBlockEnv.current
    Column {
        if (promo != null) key("promo") { PromoRow(promo, Modifier.padding(vertical = 8.dp)) }
        if (index > 0 && promo == null) HorizontalDivider(Modifier.padding(start = gutter() + 64.dp, end = gutter()), color = MaterialTheme.colorScheme.outlineVariant)
        Row(
            Modifier
                .fillMaxWidth()
                .testTag("participant.${person.id}").clickable(role = Role.Button) { env.onOpen(Destination.Participant(person.id)) }
                .padding(start = gutter(), end = gutter() - 8.dp, top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MediaImage(person.imageId, Modifier.size(48.dp).clip(CircleShape), description = "", placeholderIcon = if (person.imageId == null) Icons.Rounded.Person else null)
            Column(Modifier.weight(1f).padding(horizontal = 16.dp)) {
                Text(person.name, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val sub = subtitle ?: remember(person.bio) { person.bio?.let { MarkdownParser.excerpt(it, 120) } }
                if (!sub.isNullOrBlank()) {
                    Text(sub, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            FavoriteButton(FavoriteKeys.participant(person.id))
        }
    }
}
