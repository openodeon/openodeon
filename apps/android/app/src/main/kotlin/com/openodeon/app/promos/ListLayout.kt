package com.openodeon.app.promos

import com.openodeon.core.PromoListSlot
import com.openodeon.core.PromoRequest

/**
 * A list as the core's draw reads it, from the parts it shows in order: a [Group] is rows under a
 * heading (or a piece that is never cut, a poster wall), which a promo only goes before; a [Run]
 * is rows without one, which a promo may go between; [Lines] are the lines of a grid, each line
 * as many rows as it has cards, which a promo may go between. Rows are what the list shows after
 * its filters. A grid counts its cards, not its lines: it takes the promos of a list of as many
 * rows when its columns divide 12, and otherwise as many as fit between lines 12 cards apart.
 *
 * The core's entries are each group, each row of a run and each line, in order:
 *
 * - Every entry one row: a list of rows (`Rows`), `before` an entry.
 * - Otherwise a grouped list (`Groups`), each entry with its rows, so a promo goes before an
 *   entry and never inside one.
 */
class ListLayout(val parts: List<Part>) {
    sealed interface Part {
        val rows: Int
    }

    data class Group(override val rows: Int) : Part

    data class Run(override val rows: Int) : Part

    /** A grid's lines in order, by the cards each holds. */
    data class Lines(val cards: List<Int>) : Part {
        override val rows: Int get() = cards.sumOf { it.coerceAtLeast(0) }
    }

    /** Before row [row] of part [part]: a row of a run, a line of [Lines], 0 for a group (above its heading). */
    data class Anchor(val part: Int, val row: Int)

    /** The core's entries in order with their rows. */
    private val entries: List<Pair<Anchor, Int>> = parts.flatMapIndexed { p, part ->
        when (part) {
            is Group -> if (part.rows > 0) listOf(Anchor(p, 0) to part.rows) else emptyList()
            is Run -> (0 until part.rows.coerceAtLeast(0)).map { Anchor(p, it) to 1 }
            is Lines -> part.cards.mapIndexedNotNull { i, n -> if (n > 0) Anchor(p, i) to n else null }
        }
    }

    val rows: Int get() = parts.sumOf { it.rows.coerceAtLeast(0) }

    /** A list that shows no row asks for `Rows(0)`: its slot keeps its place in the screen's call. */
    fun request(slot: PromoListSlot): PromoRequest =
        if (entries.all { it.second == 1 }) PromoRequest.Rows(slot, entries.size.toUInt()) else PromoRequest.Groups(slot, entries.map { it.second.toUInt() })

    /** Where a promo the core puts before entry [before] goes; null past the end. */
    fun anchor(before: Int): Anchor? = entries.getOrNull(before)?.first

    override fun equals(other: Any?) = other is ListLayout && other.parts == parts

    override fun hashCode() = parts.hashCode()

    companion object {
        /** Rows without a heading. */
        fun rows(n: Int) = ListLayout(listOf(Run(n)))

        /** Groups of these rows, each under a heading or never cut. */
        fun groups(rows: List<Int>) = ListLayout(rows.map(::Group))
    }
}
