package com.openodeon.app.blocks

import com.openodeon.app.content.Lookups
import com.openodeon.generated.ActivityTypeUpsert
import com.openodeon.generated.ActivityUpsert
import com.openodeon.generated.SessionBilling
import com.openodeon.generated.SessionUpsert

/**
 * What a session is beyond its feed item's own fields, read through the lookups: what is on
 * (its activities, its headliners and support), its minimum age, and the line a row shows under
 * its title. Pure: the tests call it without a composition.
 */
object SessionModel {
    /** Its participants billed `headliner`, in order; when none is, every participant. */
    fun headliners(s: SessionUpsert): List<String> {
        val all = s.participants.orEmpty()
        val billed = all.filter { it.billing == SessionBilling.Headliner }
        return (billed.ifEmpty { all }).map { it.participantId }
    }

    /** Its participants billed `support`, in order, when some others are headliners; else none. */
    fun support(s: SessionUpsert): List<String> {
        val all = s.participants.orEmpty()
        if (all.none { it.billing == SessionBilling.Headliner }) return emptyList()
        return all.filter { it.billing != SessionBilling.Headliner }.map { it.participantId }
    }

    /**
     * Who is on: its participants, then those of its activities ([activities] by id), each once.
     * A participant is on a session that names them and on every session of an activity they take
     * part in: their screen lists both, and a lineup's days count both.
     */
    fun participantIds(s: SessionUpsert, activities: Map<String, ActivityUpsert>): List<String> =
        (s.participants.orEmpty().map { it.participantId } +
            s.activityIds.orEmpty().flatMap { id -> activities[id]?.participants.orEmpty().map { it.participantId } }).distinct()

    /** Each participant's sessions of [sessions], in their order ([participantIds]). */
    fun byParticipant(sessions: List<SessionUpsert>, activities: Map<String, ActivityUpsert>): Map<String, List<SessionUpsert>> {
        val out = HashMap<String, MutableList<SessionUpsert>>()
        sessions.forEach { s -> participantIds(s, activities).forEach { out.getOrPut(it) { mutableListOf() }.add(s) } }
        return out
    }

    /** Its activities the lookups hold, in the order they are on. */
    fun activities(s: SessionUpsert, lookups: Lookups): List<ActivityUpsert> =
        s.activityIds.orEmpty().mapNotNull { lookups.activities[it] }

    /** The type of [activity], when the lookups hold it. */
    fun type(activity: ActivityUpsert, lookups: Lookups): ActivityTypeUpsert? =
        activity.activityTypeId?.let { lookups.activityTypes[it] }

    /** The session's own minimum age, else the highest of its activities'; null for all ages. */
    fun minimumAge(s: SessionUpsert, lookups: Lookups): Int? =
        s.minimumAge ?: activities(s, lookups).mapNotNull { it.minimumAge }.maxOrNull()

    /**
     * Who and what is on besides what titles the session: the activities after the first, then
     * the participants its title does not name (the support when its headliners title it, else
     * every one). Never its label, which the row shows on its own. Names the lookups do not hold
     * are left out.
     */
    fun others(s: SessionUpsert, lookups: Lookups): List<String> {
        val acts = s.activityIds.orEmpty().drop(1).mapNotNull { lookups.activities[it]?.title }
        val namedByHeadliners = s.activityIds.isNullOrEmpty()
        val people = (if (namedByHeadliners) support(s) else s.participants.orEmpty().map { it.participantId })
            .mapNotNull { lookups.participants[it]?.name }
        return (acts + people).filter { it.isNotBlank() }.distinct()
    }

    /** The other activities [s] presents beside [activityId], in order. */
    fun presentedWith(s: SessionUpsert, activityId: String, lookups: Lookups): List<String> =
        s.activityIds.orEmpty().filter { it != activityId }.mapNotNull { lookups.activities[it]?.title }.filter { it.isNotBlank() }

    /** How many sessions of the edition name its first activity, when more than one do. */
    fun times(s: SessionUpsert, lookups: Lookups): Int? =
        s.activityIds?.firstOrNull()?.let { lookups.sessionCounts[it] }?.takeIf { it > 1 }

    /** How a row's line is written: the locale's list, and the interface strings around it. */
    class Words(
        val list: (List<String>) -> String,
        /** "with A and B" */
        val with: (String) -> String,
        /** "Presented with A and B" */
        val presentedWith: (String) -> String,
        /** "4 times" */
        val times: (Int) -> String,
    )

    /**
     * The line under a session's title, its parts joined by " · ": [place] (the row's, null for
     * none), its label when the title is not it, "with …" ([others]) or, among the sessions of
     * the activity [about], "Presented with …" ([presentedWith], but the one titling the row), and "N times" ([times]) when
     * [countTimes]. Null when there is nothing to say.
     */
    fun line(s: SessionUpsert, place: String?, lookups: Lookups, words: Words, about: String? = null, countTimes: Boolean = true): String? {
        val parts = mutableListOf<String>()
        place?.takeIf { it.isNotBlank() }?.let(parts::add)
        s.label?.trim()?.takeIf { it.isNotEmpty() && LineupModel.fold(it) != LineupModel.fold(s.title.trim()) }?.let(parts::add)
        if (about != null) {
            // Not the activity the row is titled by.
            presentedWith(s, about, lookups).filter { it != s.title }.takeIf { it.isNotEmpty() }?.let { parts += words.presentedWith(words.list(it)) }
        } else {
            others(s, lookups).takeIf { it.isNotEmpty() }?.let { parts += words.with(words.list(it)) }
        }
        if (countTimes) times(s, lookups)?.let { parts += words.times(it) }
        return parts.joinToString(" · ").ifEmpty { null }
    }
}
