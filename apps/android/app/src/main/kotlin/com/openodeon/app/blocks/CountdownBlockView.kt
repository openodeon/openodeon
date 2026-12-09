package com.openodeon.app.blocks

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import com.openodeon.app.R
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.generated.CountdownBlock
import com.openodeon.generated.CountdownTarget
import com.openodeon.generated.SnapshotEvent
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.brandTint

/** Time left, split into units. */
data class Remaining(val days: Long, val hours: Long, val minutes: Long, val seconds: Long) {
    companion object {
        fun between(now: Instant, target: Instant): Remaining {
            val s = (target.epochSecond - now.epochSecond).coerceAtLeast(0)
            return Remaining(s / 86_400, (s % 86_400) / 3_600, (s % 3_600) / 60, s % 60)
        }

        /**
         * The instant counted down to: the first instant of the edition's `startsOn` in the
         * edition's time zone, or the block's `at`. Null without one, as for a venue, whose
         * edition has no dates.
         */
        fun target(block: CountdownBlock, event: SnapshotEvent?): Instant? = when (block.props.to) {
            CountdownTarget.Custom -> block.props.at?.let { at ->
                runCatching { Instant.parse(at) }.getOrNull()
                    ?: runCatching { java.time.LocalDateTime.parse(at).atZone(zone(event)).toInstant() }.getOrNull()
            }
            else -> event?.startsOn?.let { d -> runCatching { LocalDate.parse(d).atStartOfDay(zone(event)).toInstant() }.getOrNull() }
        }

        /**
         * The unit of a counted phrase ("13 days" to "days"): the phrase without its number as the
         * resources formatted it. A translation that writes the number another way keeps it whole.
         */
        fun unitOf(phrase: String, value: Long, locale: java.util.Locale): String {
            val number = String.format(locale, "%d", value)
            return if (phrase.contains(number)) phrase.replaceFirst(number, "").trim() else phrase
        }

        private fun zone(event: SnapshotEvent?): ZoneId = event?.let { runCatching { ZoneId.of(it.timeZone) }.getOrNull() } ?: ZoneId.of("UTC")
    }
}

/**
 * `countdown@1`: the time left until the edition starts or until `at`. `blocks` stacks large
 * digits under the heading, `inline` sets everything on one row. Renders nothing once the target
 * has passed, and without a target.
 */
@Composable
fun CountdownBlockView(block: CountdownBlock) {
    val env = LocalBlockEnv.current
    val target = remember(block, env.event) { Remaining.target(block, env.event) } ?: return
    var now by remember { mutableStateOf(env.now()) }
    if (env.live) {
        LaunchedEffect(target) {
            while (now < target) {
                delay(1000 - System.currentTimeMillis() % 1000)
                now = env.now()
            }
        }
    }
    if (!now.isBefore(target)) return
    val r = Remaining.between(now, target)
    val p = block.props
    val scheme = MaterialTheme.colorScheme
    val radii = LocalRadii.current
    // Each plural holds its number ("13 days", "13 jours"): the grammar stays the translation's.
    val units = listOf(
        r.days to pluralStringResource(R.plurals.app_countdown_days, r.days.toInt(), r.days.toInt()),
        r.hours to pluralStringResource(R.plurals.app_countdown_hours, r.hours.toInt(), r.hours.toInt()),
        r.minutes to pluralStringResource(R.plurals.app_countdown_minutes, r.minutes.toInt(), r.minutes.toInt()),
        r.seconds to pluralStringResource(R.plurals.app_countdown_seconds, r.seconds.toInt(), r.seconds.toInt()),
    )
    val resourceLocale = LocalConfiguration.current.locales[0]
    val spoken = listOfNotNull(p.heading, units.joinToString(", ") { it.second }, p.text).joinToString(". ")
    if (block.variant == "inline") {
        Row(
            Modifier
                .padding(horizontal = gutter())
                .fillMaxWidth()
                .clip(radii.pill)
                .background(brandTint(LocalBrand.current.primaryText))
                .padding(horizontal = 18.dp, vertical = 12.dp)
                .testTag("countdown.${block.id}")
                .clearAndSetSemantics { contentDescription = spoken },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Rounded.Schedule, null, tint = LocalBrand.current.primaryText, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                p.heading?.takeIf { it.isNotBlank() }?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant)
                }
                Text(
                    units.filterIndexed { i, (v, _) -> v > 0 || i >= 2 }.joinToString(" ") { it.second },
                    style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
                    color = LocalBrand.current.primaryText,
                )
            }
        }
        return
    }
    Column(
        Modifier
            .padding(horizontal = gutter())
            .fillMaxWidth()
            .clip(RoundedCornerShape(radii.large))
            .background(scheme.surfaceContainer)
            .padding(LocalSpacing.current.card)
            .testTag("countdown.${block.id}")
            .clearAndSetSemantics { contentDescription = spoken },
    ) {
        p.heading?.takeIf { it.isNotBlank() }?.let {
            Text(it, style = MaterialTheme.typography.titleMedium, color = scheme.onSurface, modifier = Modifier.padding(bottom = 12.dp, start = 2.dp))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            units.forEach { (value, phrase) ->
                // The big digits stand apart: the cell shows the phrase without its number.
                val label = Remaining.unitOf(phrase, value, resourceLocale)
                Column(
                    Modifier.weight(1f).clip(RoundedCornerShape(radii.medium)).background(scheme.surfaceContainerLowest).padding(vertical = 14.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        if (value < 100) "%02d".format(env.locale, value) else value.toString(),
                        style = MaterialTheme.typography.headlineMedium.copy(fontFeatureSettings = "tnum"),
                        color = LocalBrand.current.primaryText,
                        textAlign = TextAlign.Center,
                    )
                    Text(
                        label,
                        style = MaterialTheme.typography.labelMedium,
                        color = scheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
            }
        }
        p.text?.takeIf { it.isNotBlank() }?.let {
            Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, modifier = Modifier.padding(top = 12.dp, start = 2.dp))
        }
    }
}
