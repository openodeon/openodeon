package com.openodeon.app.content

import com.openodeon.app.sync.Feeds
import com.openodeon.generated.Block
import com.openodeon.generated.SnapshotEdition
import com.openodeon.generated.SnapshotEvent

/**
 * The other editions an app shows something of. A snapshot is of one edition, `event.editionId`,
 * and lists in `event.editions` the others a block's query names (`DataQuery.edition`): last year's
 * lineup, a past programme. The store holds their feeds as `<feed>@<edition id>` and resolves a
 * query that names one over them, in that edition's time zone.
 *
 * - A block whose query names a listed edition is rendered in it (`BlockEnv.inEdition`): its
 *   items, what they refer to, its time zone and its festival days. A block that names an edition
 *   the snapshot does not list renders nothing.
 * - An item's screen is found in the snapshot's edition, else in the listed ones, the latest first
 *   ([ContentSource.locate]), and is rendered in the edition it is found in.
 */
object Editions {
    /**
     * The editions a snapshot lists, the latest first: by first day, those without one last, then
     * by id. The order of the store's `editions`.
     */
    fun listed(event: SnapshotEvent): List<Pair<String, SnapshotEdition>> =
        event.editions.orEmpty().toList().sortedWith(
            compareByDescending<Pair<String, SnapshotEdition>> { it.second.startsOn.orEmpty() }.thenBy { it.first },
        )

    /** The snapshot's `event` as a listed edition has it: its zone, its days, its dates and its name. */
    fun eventOf(shown: SnapshotEvent, id: String, edition: SnapshotEdition): SnapshotEvent = shown.copy(
        editionId = id,
        timeZone = edition.timeZone,
        dayStartsAt = edition.dayStartsAt,
        startsOn = edition.startsOn,
        endsOn = edition.endsOn,
        editionName = edition.name,
    )

    /** The edition a block's query names when it is another than [shown], the snapshot's. */
    fun of(block: Block, shown: String?): String? = Feeds.queryOf(block)?.edition?.takeIf { it != shown }
}

/** Where an item is held: [edition] is null for the snapshot's edition, else a listed one's id. */
data class Located(val edition: String?)
