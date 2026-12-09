package com.openodeon.app.reminders

import kotlinx.serialization.Serializable
import com.openodeon.generated.SessionUpsert
import java.time.Duration
import java.time.Instant

/** A reminder of a favorite session, due at [fireAt], [leadMinutes] before [startsAt]. */
@Serializable
data class Reminder(
    val sessionId: String,
    val title: String,
    val startsAt: Long,
    val fireAt: Long,
    /** The notification's text, written when the reminder is planned (in the content language). */
    val body: String = "",
)

/**
 * Which reminders should be set, and how that differs from the ones that are (pure; tested).
 *
 * - One per favorite session with a start time that is not cancelled or postponed, at
 *   `start - lead`. A session cancelled or postponed after its reminder was set loses it (the diff
 *   cancels it).
 * - None for a session whose reminder time has passed, so opening the app late never fires a burst
 *   of stale reminders, and none when reminders are off (the setting).
 * - A reminder whose session moved or was renamed is replaced; one whose session is no longer a
 *   favorite (or no longer there) is cancelled.
 */
object ReminderPlan {
    /** The lead times the settings offer, in minutes. */
    val LEAD_CHOICES = listOf(5, 10, 15, 30, 60)
    const val DEFAULT_LEAD = 15

    fun plan(sessions: List<SessionUpsert>, favoriteSessionIds: Set<String>, now: Instant, leadMinutes: Int?, body: (SessionUpsert, Instant) -> String = { _, _ -> "" }): List<Reminder> {
        val lead = leadMinutes ?: return emptyList()
        return sessions.filter { it.id in favoriteSessionIds && it.cancelledAt == null && it.postponedAt == null }.mapNotNull { s ->
            val start = s.startsAt?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return@mapNotNull null
            val fire = start.minus(Duration.ofMinutes(lead.toLong()))
            if (!fire.isAfter(now)) return@mapNotNull null
            Reminder(s.id, s.title, start.toEpochMilli(), fire.toEpochMilli(), body(s, start))
        }.sortedBy { it.fireAt }
    }

    /** What to cancel (session ids) and what to set, going from [current] to [wanted]. */
    fun diff(current: List<Reminder>, wanted: List<Reminder>): Pair<List<String>, List<Reminder>> {
        val now = current.associateBy { it.sessionId }
        val next = wanted.associateBy { it.sessionId }
        val cancel = now.keys.filter { it !in next }
        val set = wanted.filter { now[it.sessionId] != it }
        return cancel to set
    }
}
