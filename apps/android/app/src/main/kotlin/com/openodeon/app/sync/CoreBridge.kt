package com.openodeon.app.sync

import kotlinx.serialization.Serializable
import com.openodeon.generated.DataQuery
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.SnapshotEvent
import java.time.Instant
import kotlinx.serialization.serializer

/** The Rust core (UniFFI). Structured data crosses as JSON strings. */
object CoreBridge {
    /**
     * The context a query resolves in: `today`, `day`, `from`, `to` and `when` in the edition's
     * time zone, and `seasonId` with the event's seasons.
     */
    fun queryContext(event: SnapshotEvent, now: Instant): String =
        OpenodeonJson.encodeToString(
            serializer<ResolveContext>(),
            ResolveContext(now.toEpochMilli(), event.timeZone, event.dayStartsAt, event.seasons?.mapValues { (_, s) -> SeasonDays(s.startsOn, s.endsOn) }),
        )

    fun queryJson(query: DataQuery): String = OpenodeonJson.encodeToString(DataQuery.serializer(), query)

    /**
     * Where the edition stands at [now] (`Open` for a venue), and when that changes next (null:
     * never again).
     */
    data class MomentAt(val moment: Moment, val nextTransition: Instant?)

    /**
     * `moment(event, now)` of the core (vectors in `lifecycle.json`). An event the core
     * cannot read counts as before, its answer without a window.
     */
    fun moment(event: SnapshotEvent, now: Instant): MomentAt {
        val input = MomentInput(event.perpetual, event.timeZone, event.dayStartsAt, event.startsOn, event.endsOn)
        return runCatching {
            val out = com.openodeon.core.moment(OpenodeonJson.encodeToString(serializer<MomentInput>(), input), now.toString())
            val parsed = OpenodeonJson.decodeFromString(serializer<MomentOutput>(), out)
            MomentAt(Moment.fromWire(parsed.moment), parsed.nextTransition?.let(Instant::parse))
        }.getOrDefault(MomentAt(Moment.Before, null))
    }

    @Serializable
    private data class ResolveContext(val now: Long, val timeZone: String, val dayStartsAt: String? = null, val seasons: Map<String, SeasonDays>? = null)

    @Serializable
    private data class SeasonDays(val startsOn: String, val endsOn: String)

    @Serializable
    private data class MomentInput(val perpetual: Boolean, val timeZone: String, val dayStartsAt: String?, val startsOn: String?, val endsOn: String?)

    @Serializable
    private data class MomentOutput(val moment: String, val nextTransition: String? = null)
}
