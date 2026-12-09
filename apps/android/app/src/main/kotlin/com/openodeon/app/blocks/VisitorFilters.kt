package com.openodeon.app.blocks

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.openodeon.core.FilterLayout
import com.openodeon.core.FilterSet
import com.openodeon.core.filterLayout
import com.openodeon.core.filterLimits

/** One filter of a list: its key, its name and its options, in their order. */
data class VisitorFilter(val key: String, val name: String, val options: List<FilterOption>)

/**
 * Visitor filters of a list (CONTRACT.md, "Visitor filters"). The rules are the Rust core's
 * (`filterLayout`, `FilterSet`, `tagKindLabel`, `filterLimits`), the ones the website and iOS
 * follow: within a filter an item is kept when it holds one of the options picked (or); across
 * filters when every filter with a pick keeps it (and); no pick keeps every item. Here is what
 * the app adds: which filters are offered and which picks still hold.
 */
object VisitorFilters {
    /** A filter's options get a search field of their own past this many. */
    val OPTION_SEARCH_MIN: Int = filterLimits().optionSearchMin.toInt()

    /**
     * How a block draws filters with these numbers of options: [FilterLayout.CHIPS] for one filter
     * of few options, [FilterLayout.BAR] (one control per filter, each opening its options in a
     * sheet) for any other; null for none.
     */
    fun layout(optionCounts: List<Int>): FilterLayout? = filterLayout(optionCounts.map { it.toUInt() })

    /** A tag kind's name where the block gives the filter none: `artist-category` as "Artist category". */
    fun tagKindLabel(kind: String): String = com.openodeon.core.tagKindLabel(kind)

    /** The items [picks] keep, and [counts] of [filters] over [items] (those the search keeps). */
    data class Applied<T>(val kept: List<T>, val counts: Map<String, Map<String, Int>>)

    /**
     * [items] (those the search keeps) that the [effective] picks keep, and the [counts] of the
     * filters offered; [values] is what an item holds for each filter, by key. For a list filtered
     * once; one filtered at every pick and keystroke keeps a [FilterIndex].
     */
    fun <T> apply(items: List<T>, filters: List<VisitorFilter>, picks: Map<String, List<String>>, values: (T) -> Map<String, List<String>>): Applied<T> =
        FilterIndex(items, filters, values).apply(picks)

    /** [filters] that offer two options or more. */
    fun offered(filters: List<VisitorFilter>): List<VisitorFilter> = filters.filter { it.options.size > 1 }

    /** [picks] kept to the options [filters] offer, in their order; a filter without a pick left out. */
    fun effective(picks: Map<String, List<String>>, filters: List<VisitorFilter>): Map<String, List<String>> =
        offered(filters).mapNotNull { f ->
            val values = f.options.map { it.value }
            val set = picks[f.key].orEmpty().toSet()
            values.filter { it in set }.takeIf { it.isNotEmpty() }?.let { f.key to it }
        }.toMap()
}

/**
 * The [filters] of [items], read once: what every item holds ([values], by filter key) is handed
 * to the core when the index is made, which costs far more than filtering does. A block keeps one
 * while its items and filters stay the same, and asks it at every pick and keystroke.
 */
class FilterIndex<T>(val items: List<T>, val filters: List<VisitorFilter>, values: (T) -> Map<String, List<String>>) {
    private val set = FilterSet(VisitorFilters.offered(filters).associate { f -> f.key to f.options.map { it.value } }, items.map(values))

    /**
     * The items [search] keeps (all without one) that the effective [picks] keep, in their order,
     * and the counts of the filters offered over the items the search keeps.
     */
    fun apply(picks: Map<String, List<String>>, search: ((T) -> Boolean)? = null): VisitorFilters.Applied<T> {
        val among = search?.let { keep -> items.indices.filter { keep(items[it]) }.map { it.toUInt() } }
        val outcome = set.apply(VisitorFilters.effective(picks, filters), among)
        val kept = items.filterIndexed { i, _ -> outcome.kept[i] }
        return VisitorFilters.Applied(kept, outcome.counts.mapValues { (_, byOption) -> byOption.mapValues { it.value.toInt() } })
    }
}

/**
 * What the visitor picked in a block's filters, by filter key, and the search: kept while the
 * visitor opens an item and comes back, and through process death ([rememberFilterPicks]).
 */
@Stable
class FilterPicks(picks: Map<String, List<String>> = emptyMap(), search: String = "") {
    var picks by mutableStateOf(picks)
    var search by mutableStateOf(search)

    /** Adds [value] to the pick of [key], or takes it out. */
    fun toggle(key: String, value: String) {
        val now = picks[key].orEmpty()
        val next = if (value in now) now - value else now + value
        picks = if (next.isEmpty()) picks - key else picks + (key to next)
    }

    fun clear(key: String) {
        picks = picks - key
    }

    /** Every pick and the search. */
    fun clearAll() {
        picks = emptyMap()
        search = ""
    }

    companion object {
        /** Saved as the search, then each filter's key and its pick as written (`a,b`). */
        val Saver = listSaver<FilterPicks, String>(
            save = { s -> listOf(s.search) + s.picks.flatMap { (k, v) -> listOf(k, v.joinToString(",")) } },
            restore = { saved ->
                val picks = saved.drop(1).chunked(2).filter { it.size == 2 && it[1].isNotEmpty() }.associate { (k, v) -> k to v.split(',') }
                FilterPicks(picks, saved.firstOrNull().orEmpty())
            },
        )
    }
}

/** The picks and search of the block [blockId]. */
@Composable
fun rememberFilterPicks(blockId: String): FilterPicks = rememberSaveable(blockId, saver = FilterPicks.Saver) { FilterPicks() }
