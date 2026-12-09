package com.openodeon.app.blocks

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowDropDown
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.FilterAltOff
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.SelectableChipColors
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.ui.elementIds
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.brandTint
import com.openodeon.app.theme.branded
import com.openodeon.core.FilterLayout

/**
 * The filters of a list (CONTRACT.md, "Visitor filters"), drawn by [VisitorFilters.layout]: one
 * filter of a few options as a row of toggle chips ([FilterToggleChips]), any other as one row of
 * controls ([FilterBar]) that each open their options in a [FilterSheet]. Then, while a pick or
 * the search narrows the list ([narrowed]) and something is kept, how many items are kept
 * ([kept]) with "Clear all" ([FilterStatus]); with nothing kept the list's [FilterEmptyState]
 * says so instead. [counts] are the core's by filter and option; without [dimEmpty]
 * (a timetable, whose counts are the day shown's while a pick holds for every day) an option
 * that would keep none stays as the others. Nothing without a filter offered or a narrowed list.
 */
@Composable
fun ListFilters(filters: List<VisitorFilter>, picks: FilterPicks, counts: Map<String, Map<String, Int>>, kept: Int, narrowed: Boolean) =
    ListFilters(filters, picks.picks, counts, kept, narrowed, picks::toggle, picks::clear, rememberClearAll(picks))

/** Drops every pick and the search, and the search field's focus, so the keyboard goes with the text. */
@Composable
fun rememberClearAll(picks: FilterPicks): () -> Unit {
    val focus = LocalFocusManager.current
    return remember(picks, focus) {
        {
            picks.clearAll()
            focus.clearFocus()
        }
    }
}

/** Whether [ListFilters] draws anything: a filter to offer, or the line that says how many items the picks keep. */
fun listFiltersShow(filters: List<VisitorFilter>, kept: Int, narrowed: Boolean): Boolean =
    VisitorFilters.layout(VisitorFilters.offered(filters).map { it.options.size }) != null || (narrowed && kept > 0)

/** [ListFilters] over picks held elsewhere: [onToggle] adds an option to a filter's pick or takes it out. */
@Composable
fun ListFilters(
    filters: List<VisitorFilter>,
    picks: Map<String, List<String>>,
    counts: Map<String, Map<String, Int>>,
    kept: Int,
    narrowed: Boolean,
    onToggle: (key: String, value: String) -> Unit,
    onClear: (key: String) -> Unit,
    onClearAll: () -> Unit,
    dimEmpty: Boolean = true,
) {
    val offered = VisitorFilters.offered(filters)
    val layout = VisitorFilters.layout(offered.map { it.options.size })
    val status = narrowed && kept > 0
    if (layout == null && !status) return
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        when (layout) {
            FilterLayout.CHIPS -> offered.single().let { f -> FilterToggleChips(f, picks[f.key].orEmpty()) { onToggle(f.key, it) } }
            FilterLayout.BAR -> {
                var open by rememberSaveable { mutableStateOf<String?>(null) }
                FilterBar(offered, picks, open) { open = it }
                offered.firstOrNull { it.key == open }?.let { f ->
                    FilterSheet(
                        f,
                        picks[f.key].orEmpty(),
                        counts[f.key].orEmpty(),
                        kept,
                        onToggle = { onToggle(f.key, it) },
                        onClear = { onClear(f.key) },
                        onDismiss = { open = null },
                        dimEmpty = dimEmpty,
                    )
                }
            }
            null -> {}
        }
        if (status) FilterStatus(kept, onClearAll)
    }
}

/** The chips' colours: a pick filled with the primary's container, as the app's other chips. */
@Composable
private fun chipColors(): SelectableChipColors = FilterChipDefaults.filterChipColors(
    selectedContainerColor = MaterialTheme.colorScheme.primaryContainer,
    selectedLabelColor = MaterialTheme.colorScheme.onPrimaryContainer,
    selectedLeadingIconColor = MaterialTheme.colorScheme.onPrimaryContainer,
    selectedTrailingIconColor = MaterialTheme.colorScheme.onPrimaryContainer,
)

/** A block's only filter of a few options: a toggle chip per option, picked ones filled and checked; no "All". */
@Composable
fun FilterToggleChips(filter: VisitorFilter, pick: List<String>, onToggle: (String) -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = gutter()).semantics { contentDescription = filter.name },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        filter.options.forEach { o ->
            val on = o.value in pick
            FilterChip(
                selected = on,
                onClick = { onToggle(o.value) },
                modifier = Modifier.testTag("filter.${filter.key}.${o.value}"),
                label = { Text(o.label, maxLines = 1) },
                leadingIcon = if (on) ({ Icon(Icons.Rounded.Check, null, Modifier.size(FilterChipDefaults.IconSize)) }) else null,
                shape = LocalRadii.current.pill,
                colors = chipColors(),
            )
        }
    }
}

/**
 * One row of controls, a filter each, scrolling sideways: the filter's name, the option picked, or
 * the name and how many are picked; highlighted with a pick. A tap opens the filter ([onOpen]).
 * [open] is the key of the filter whose options are open.
 */
@Composable
fun FilterBar(filters: List<VisitorFilter>, picks: Map<String, List<String>>, open: String?, onOpen: (String) -> Unit) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = gutter()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        items(filters, key = { it.key }) { f -> FilterControl(f, picks[f.key].orEmpty(), expanded = open == f.key) { onOpen(f.key) } }
    }
}

/** A filter's control in the [FilterBar], a button TalkBack reads as "Genre, Drama" or "Genre, 2 selected". */
@Composable
private fun FilterControl(filter: VisitorFilter, pick: List<String>, expanded: Boolean, onClick: () -> Unit) {
    val picked = pick.singleOrNull()?.let { v -> filter.options.firstOrNull { it.value == v }?.label }
    val selected = if (pick.size > 1) pluralStringResource(R.plurals.app_filter_selected, pick.size, pick.size) else null
    val spoken = listOfNotNull(filter.name, picked ?: selected).joinToString(", ")
    FilterChip(
        selected = pick.isNotEmpty(),
        onClick = onClick,
        label = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(picked ?: filter.name, maxLines = 1)
                if (pick.size > 1) CountBadge(pick.size)
            }
        },
        trailingIcon = { Icon(Icons.Rounded.ArrowDropDown, null, Modifier.size(FilterChipDefaults.IconSize + 2.dp)) },
        shape = LocalRadii.current.pill,
        colors = chipColors(),
        modifier = Modifier.testTag("filter.${filter.key}").clearAndSetSemantics {
            role = Role.Button
            contentDescription = spoken
            this.selected = pick.isNotEmpty()
            onClick { onClick(); true }
            if (expanded) collapse { false } else expand { onClick(); true }
        },
    )
}

/** How many options of a filter are picked, on the control. */
@Composable
private fun CountBadge(count: Int) {
    Box(
        Modifier.defaultMinSize(minWidth = 18.dp, minHeight = 18.dp).clip(CircleShape).background(LocalBrand.current.primaryIcon).padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(count.toString(), style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold), color = MaterialTheme.colorScheme.surface, maxLines = 1)
    }
}

/**
 * A filter's options in a Material 3 modal bottom sheet: [FilterSheetContent]. "Show N results"
 * closes it, as a drag down or Back does.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FilterSheet(
    filter: VisitorFilter,
    pick: List<String>,
    counts: Map<String, Int>,
    kept: Int,
    onToggle: (String) -> Unit,
    onClear: () -> Unit,
    onDismiss: () -> Unit,
    dimEmpty: Boolean = true,
) {
    // As tall as its options, so "Show N results" is always in sight.
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = state,
        modifier = Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(top = 8.dp).elementIds(),
        contentWindowInsets = { WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal) },
    ) {
        FilterSheetContent(filter, pick, counts, kept, onToggle, onClear, onShow = {
            scope.launch { state.hide() }.invokeOnCompletion { onDismiss() }
        }, dimEmpty = dimEmpty)
    }
}

/**
 * The sheet's content: the filter's name with "Clear" (with a pick), a search over the options past
 * [VisitorFilters.OPTION_SEARCH_MIN], a checkbox row per option with how many items it would keep
 * ([counts]; none and not picked: dimmed, off, unless not [dimEmpty]), and "Show N results" ([kept]).
 */
@Composable
fun FilterSheetContent(
    filter: VisitorFilter,
    pick: List<String>,
    counts: Map<String, Int>,
    kept: Int,
    onToggle: (String) -> Unit,
    onClear: () -> Unit,
    onShow: () -> Unit,
    modifier: Modifier = Modifier,
    dimEmpty: Boolean = true,
) {
    var query by rememberSaveable(filter.key) { mutableStateOf("") }
    val searchable = filter.options.size > VisitorFilters.OPTION_SEARCH_MIN
    val folded = LineupModel.fold(query.trim())
    val options = if (searchable && folded.isNotEmpty()) filter.options.filter { LineupModel.fold(it.label).contains(folded) } else filter.options
    Column(modifier.fillMaxWidth().testTag("filter.sheet.${filter.key}")) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 24.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                filter.name,
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            TextButton(onClick = onClear, enabled = pick.isNotEmpty(), modifier = Modifier.testTag("filter.clear"), colors = BrandDefaults.textButtonColors()) {
                Text(stringResource(R.string.app_filter_clear), style = MaterialTheme.typography.labelLarge)
            }
        }
        if (searchable) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text(stringResource(R.string.app_filter_search)) },
                leadingIcon = { Icon(Icons.Rounded.Search, null) },
                trailingIcon = { SearchClearButton(query) { query = "" } },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                shape = LocalRadii.current.pill,
                colors = OutlinedTextFieldDefaults.colors().branded(),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(top = 4.dp, bottom = 8.dp),
            )
        }
        LazyColumn(Modifier.weight(1f, fill = false), contentPadding = PaddingValues(bottom = 8.dp)) {
            items(options, key = { it.value }) { o -> OptionRow(o.value, o.label, checked = o.value in pick, count = counts[o.value] ?: 0, dimEmpty) { onToggle(o.value) } }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Button(
            onClick = onShow,
            shape = LocalRadii.current.pill,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp).heightIn(min = 52.dp).testTag("filter.show"),
        ) {
            Text(pluralStringResource(R.plurals.app_filter_show, kept, kept), style = MaterialTheme.typography.labelLarge)
        }
    }
}

/** An option: a checkbox, its label (wrapping) and how many items it would keep; dimmed and off at none unless picked. */
@Composable
private fun OptionRow(value: String, label: String, checked: Boolean, count: Int, dimEmpty: Boolean, onToggle: () -> Unit) {
    val enabled = checked || count > 0 || !dimEmpty
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .testTag("filter.option.$value")
            .toggleable(value = checked, enabled = enabled, role = Role.Checkbox, onValueChange = { onToggle() })
            .padding(start = 12.dp, end = 24.dp, top = 2.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked = checked, onCheckedChange = null, enabled = enabled, colors = BrandDefaults.checkboxColors(), modifier = Modifier.padding(12.dp))
        Text(
            label,
            style = MaterialTheme.typography.bodyLarge,
            color = if (enabled) scheme.onSurface else scheme.onSurface.copy(alpha = 0.38f),
            modifier = Modifier.weight(1f).padding(end = 12.dp),
        )
        Text(
            count.toString(),
            style = MaterialTheme.typography.bodyMedium,
            color = if (enabled) scheme.onSurfaceVariant else scheme.onSurfaceVariant.copy(alpha = 0.38f),
        )
    }
}

/** How many items the picks and the search keep, and "Clear all", which drops them; announced as it changes. */
@Composable
fun FilterStatus(kept: Int, onClearAll: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = gutter(), end = (gutter() - 12.dp).coerceAtLeast(0.dp)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            pluralStringResource(R.plurals.app_filter_results, kept, kept),
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
        )
        TextButton(onClick = onClearAll, modifier = Modifier.testTag("filter.clearAll"), colors = BrandDefaults.textButtonColors()) {
            Text(stringResource(R.string.app_filter_clearAll), style = MaterialTheme.typography.labelLarge)
        }
    }
}

/** In place of a list the picks and the search leave empty: says so (announced, as the count line it replaces), with "Clear all". */
@Composable
fun FilterEmptyState(onClearAll: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxWidth().padding(horizontal = gutter()).padding(vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val mark = LocalBrand.current.primaryIcon
        Box(Modifier.size(48.dp).clip(CircleShape).background(brandTint(mark)), contentAlignment = Alignment.Center) {
            Icon(Icons.Rounded.FilterAltOff, null, tint = mark, modifier = Modifier.size(24.dp))
        }
        Text(
            stringResource(R.string.app_filter_empty),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
        OutlinedButton(onClick = onClearAll, modifier = Modifier.testTag("filter.empty.clearAll"), shape = LocalRadii.current.pill, colors = ButtonDefaults.outlinedButtonColors(contentColor = LocalBrand.current.primaryText)) {
            Text(stringResource(R.string.app_filter_clearAll))
        }
    }
}
