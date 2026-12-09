package com.openodeon.app.blocks

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ViewList
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.ViewWeek
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.openodeon.app.R
import com.openodeon.app.theme.LocalRadii
import java.time.LocalDate
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.onForeground

/**
 * The days of a schedule, side by side: the weekday over the date ("Today" on the current day), a
 * line under the picked one, and the number of favorites on each day.
 */
@Composable
fun ScheduleDayPicker(
    days: List<LocalDate>,
    selected: LocalDate,
    today: LocalDate,
    favoriteCounts: Map<LocalDate, Int>,
    formats: Formats,
    onPick: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    val haptics = LocalHapticFeedback.current
    val scroll = rememberScrollState()
    val density = LocalDensity.current
    // The picked day stays in sight when the days are wider than the screen.
    LaunchedEffect(selected, scroll.maxValue) {
        val index = days.indexOf(selected)
        if (index >= 0 && scroll.maxValue > 0) {
            val center = with(density) { (62.dp * index + 31.dp).toPx() }
            scroll.animateScrollTo((center - scroll.viewportSize / 2).toInt().coerceIn(0, scroll.maxValue))
        }
    }
    Row(
        modifier.horizontalScroll(scroll).padding(horizontal = (gutter() - 6.dp).coerceAtLeast(0.dp)).padding(top = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        days.forEach { day ->
            val on = day == selected
            val count = favoriteCounts[day] ?: 0
            val color = if (on) scheme.onBackground else scheme.onSurfaceVariant
            val weight = if (on) FontWeight.SemiBold else FontWeight.Normal
            val spoken = listOfNotNull(
                formats.dayLabel(day),
                if (count > 0) pluralStringResource(R.plurals.app_schedule_favorites_count, count, count) else null,
            ).joinToString(", ")
            Box {
                Column(
                    Modifier
                        .clip(RoundedCornerShape(LocalRadii.current.small))
                        .testTag("schedule.day.$day")
                        .selectable(selected = on, role = Role.Tab) {
                            if (!on) {
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                onPick(day)
                            }
                        }
                        .widthIn(min = 56.dp)
                        .heightIn(min = 50.dp)
                        .padding(horizontal = 6.dp)
                        .width(IntrinsicSize.Max)
                        .clearAndSetSemantics { contentDescription = spoken },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text(formats.weekday(day), style = MaterialTheme.typography.titleMedium, fontWeight = weight, color = color, maxLines = 1)
                    Text(
                        if (day == today) stringResource(R.string.app_schedule_today) else formats.monthDay(day),
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = weight,
                        color = color,
                        maxLines = 1,
                    )
                    Box(Modifier.padding(top = 3.dp).fillMaxWidth().height(2.dp).clip(CircleShape).background(if (on) LocalBrand.current.primaryIcon else androidx.compose.ui.graphics.Color.Transparent))
                }
                if (count > 0) FavoriteCountBadge(count, 18.dp, Modifier.align(Alignment.TopEnd).offset(x = 7.dp, y = (-4).dp))
            }
        }
    }
}

/** A heart with a number in it: the favorites on a day or in a place. */
@Composable
fun FavoriteCountBadge(count: Int, size: Dp = 20.dp, modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    Box(modifier.size(size).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        Icon(Icons.Rounded.Favorite, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(size))
        Text(
            if (count > 9) "9+" else count.toString(),
            // Sized with the heart, not with the text setting: it has to fit inside it.
            fontSize = with(LocalDensity.current) { (size * if (count > 9) 0.36f else 0.44f).toSp() },
            fontWeight = FontWeight.Black,
            color = onForeground(LocalBrand.current.primaryIcon),
            maxLines = 1,
            // One line as tall as its digits: the body text's line is taller than the heart, and would sit low in it.
            lineHeight = 1.em,
            modifier = Modifier.offset(y = -size * 0.04f),
        )
    }
}

/** Shows only the favorites. */
@Composable
fun FavoritesOnlyButton(filters: ScheduleFilters) {
    val scheme = MaterialTheme.colorScheme
    val haptics = LocalHapticFeedback.current
    val on = filters.favoritesOnly
    IconToggleButton(checked = on, modifier = Modifier.testTag("schedule.favoritesOnly"), onCheckedChange = {
        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        filters.favoritesOnly = it
    }) {
        Icon(
            if (on) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
            contentDescription = stringResource(R.string.app_schedule_favorites_only),
            tint = if (on) LocalBrand.current.primaryIcon else scheme.onSurfaceVariant,
        )
    }
}

/** Switches a timetable between its grid and a list of the day. Shows the one a tap leads to. */
@Composable
fun ScheduleModeButton(filters: ScheduleFilters) {
    val next = if (filters.mode == ScheduleMode.Grid) ScheduleMode.List else ScheduleMode.Grid
    IconButton(onClick = { filters.mode = next }, modifier = Modifier.testTag("schedule.mode")) {
        Icon(
            if (next == ScheduleMode.Grid) Icons.Rounded.ViewWeek else Icons.AutoMirrored.Rounded.ViewList,
            contentDescription = stringResource(if (next == ScheduleMode.Grid) R.string.app_schedule_view_grid else R.string.app_schedule_view_list),
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
