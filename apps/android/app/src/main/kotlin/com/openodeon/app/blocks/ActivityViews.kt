package com.openodeon.app.blocks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.LocalActivity
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openodeon.app.R
import com.openodeon.app.content.Lookups
import com.openodeon.app.navigation.Destination
import com.openodeon.app.theme.LocalRadii
import kotlinx.serialization.json.JsonObject
import com.openodeon.core.CollectionField
import com.openodeon.core.presentActivityFields
import com.openodeon.generated.ActivityTypeUpsert
import com.openodeon.generated.ActivityUpsert
import com.openodeon.generated.SessionUpsert

/** Opens the screen [s]'s row leads to ([Destination.opening]); nothing for a session that names only its label. */
fun BlockEnv.openSession(s: SessionUpsert) {
    Destination.opening(s)?.let(onOpen)
}

/** The interface strings of a session's line ([SessionModel.line]) in the content locale. */
@Composable
fun sessionWords(formats: Formats): SessionModel.Words {
    val res = LocalContext.current.resources
    return remember(res, formats) {
        SessionModel.Words(
            list = formats::list,
            with = { res.getString(R.string.app_session_withNames, it) },
            presentedWith = { res.getString(R.string.app_session_presentedWith, it) },
            times = { res.getQuantityString(R.plurals.app_session_times, it, it) },
        )
    }
}

/** [SessionModel.line] for a row of [session] whose place shows as [place] (null: none). */
@Composable
fun sessionLine(session: SessionUpsert, place: String?, formats: Formats, about: String? = null, countTimes: Boolean = true): String? {
    val env = LocalBlockEnv.current
    val words = sessionWords(formats)
    return remember(session, place, env.lookups, words, about, countTimes) { SessionModel.line(session, place, env.lookups, words, about, countTimes) }
}

/** What the event calls its activities ("Films"), else the app's word. */
@Composable
fun activitiesName(): String = LocalBlockEnv.current.event?.activityNamePlural?.takeIf { it.isNotBlank() } ?: stringResource(R.string.app_activity_plural)

/** An activity as the app describes it besides its title and text. Pure: the tests call it without a composition. */
object ActivityModel {
    /**
     * Its facts, in order: its length, its minimum age ([age] writes "13+"; null leaves it out),
     * then the names of its tags the lookups hold, in the tags' order.
     */
    fun facts(a: ActivityUpsert, lookups: Lookups, formats: Formats, age: ((Int) -> String)?): List<String> = buildList {
        a.durationMinutes?.takeIf { it > 0 }?.let { add(formats.duration(it.toLong())) }
        if (age != null) a.minimumAge?.let { add(age(it)) }
        addAll(a.tagIds.orEmpty().mapNotNull { lookups.tags[it] }.sortedBy { it.position }.map { it.name }.filter { it.isNotBlank() })
    }

    /**
     * Its type's fields with a value, in the type's order, as the core presents them
     * (`presentActivityFields`): none without a type, a schema or data.
     */
    fun fields(a: ActivityUpsert, type: ActivityTypeUpsert?): List<CollectionField> {
        val schema = type?.jsonSchema ?: return emptyList()
        val data = a.data ?: return emptyList()
        return runCatching { presentActivityFields(JsonObject(schema).toString(), JsonObject(data).toString()) }.getOrDefault(emptyList())
    }

    /** What a row under its title says: its type's name and its length. */
    fun summary(a: ActivityUpsert, type: ActivityTypeUpsert?, formats: Formats): String? =
        listOfNotNull(type?.name?.takeIf { it.isNotBlank() }, a.durationMinutes?.takeIf { it > 0 }?.let { formats.duration(it.toLong()) })
            .joinToString(" · ").ifEmpty { null }

    /** The label of a participant's [role] in an activity of [type]: its type's label, else none. */
    fun roleLabel(role: String?, type: ActivityTypeUpsert?): String? =
        role?.let { r -> type?.roles.orEmpty().firstOrNull { it.key == r }?.label?.takeIf { it.isNotBlank() } }

    /**
     * Its participants the lookups hold, under one heading per role: each role's label, in its
     * type's order, with the participants in the order first listed; then those without a role
     * its type still has, under null. A participant with two roles is under both.
     */
    fun participantGroups(a: ActivityUpsert, lookups: Lookups): List<Pair<String?, List<String>>> {
        val type = SessionModel.type(a, lookups)
        val held = a.participants.orEmpty().filter { it.participantId in lookups.participants }
        val roles = type?.roles.orEmpty().filter { it.label.isNotBlank() }
        val byRole = roles.mapNotNull { r ->
            held.filter { it.role == r.key }.map { it.participantId }.distinct().takeIf { it.isNotEmpty() }?.let { r.label to it }
        }
        val placed = byRole.flatMap { it.second }.toSet()
        val rest = held.map { it.participantId }.distinct().filter { it !in placed }
        return byRole + listOfNotNull(rest.takeIf { it.isNotEmpty() }?.let { null to it })
    }

    /** The activities of the edition [participantId] takes part in, in their order, with the labels of their roles. */
    fun of(participantId: String, lookups: Lookups): List<Pair<ActivityUpsert, List<String>>> =
        lookups.activities.values.sortedWith(compareBy({ it.position }, { it.id })).mapNotNull { a ->
            val theirs = a.participants.orEmpty().filter { it.participantId == participantId }
            if (theirs.isEmpty()) return@mapNotNull null
            val type = SessionModel.type(a, lookups)
            a to theirs.mapNotNull { roleLabel(it.role, type) }.distinct()
        }
}

/**
 * Activities as rows: the picture (the type's glyph without one), the title, [subtitle] (else the
 * type and the length) and the favorite heart; a tap opens the activity's screen.
 */
@Composable
fun ActivityList(activities: List<ActivityUpsert>, subtitle: (ActivityUpsert) -> String? = { null }) {
    val env = LocalBlockEnv.current
    val formats = remember(env) { Formats.of(env) }
    Column {
        activities.forEachIndexed { index, a ->
            if (index > 0) HorizontalDivider(Modifier.padding(start = gutter() + 64.dp, end = gutter()), color = MaterialTheme.colorScheme.outlineVariant)
            Row(
                Modifier
                    .fillMaxWidth()
                    .testTag("activity.${a.id}").clickable(role = Role.Button) { env.onOpen(Destination.Activity(a.id)) }
                    .padding(start = gutter(), end = gutter() - 8.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val image = a.imageId?.takeIf { env.lookups.media.containsKey(it) }
                if (image != null) {
                    MediaImage(image, Modifier.size(48.dp).clip(RoundedCornerShape(LocalRadii.current.small)), description = "")
                } else {
                    IconDisc(Icons.Rounded.LocalActivity, size = 48.dp)
                }
                Column(Modifier.weight(1f).padding(horizontal = 16.dp)) {
                    Text(a.title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    val sub = subtitle(a) ?: ActivityModel.summary(a, SessionModel.type(a, env.lookups), formats)
                    if (!sub.isNullOrBlank()) {
                        Text(sub, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                FavoriteButton(FavoriteKeys.activity(a.id))
            }
        }
    }
}
