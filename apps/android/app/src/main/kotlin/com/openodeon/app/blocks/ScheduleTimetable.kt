package com.openodeon.app.blocks

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.FlingBehavior
import androidx.compose.foundation.gestures.ScrollableDefaults
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.scrollBy
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.generated.SessionUpsert
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlin.math.abs
import kotlin.math.roundToInt
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.brandTint
import com.openodeon.core.TimetableSession
import com.openodeon.core.timetable

private val HourWidth = 240.dp
private val LaneSpacing = 10.dp

private class Lane(val id: String?, val name: String, val y: Dp, val favorites: Int)

private class Card(val session: SessionUpsert, val x: Dp, val y: Dp, val width: Dp)

/** Every position of the day, computed once per set of sessions. */
private class Plan(val start: Instant, val hours: Int, val width: Dp, val height: Dp, val lanes: List<Lane>, val cards: List<Card>)

/**
 * One festival day's timetable as every client draws it (CONTRACT.md, "Timetables"): the Rust
 * core's `timetable`, which decides the lanes, their order, each session's lane, row and drawn length,
 * the ruler and where the timetable opens.
 */
object TimetableModel {
    /** A session in its lane: its start, its length as drawn, in minutes, and the row it is drawn in, 0 the first. */
    class Slot(val session: SessionUpsert, val start: Instant, val drawnMinutes: Long, val row: Int)

    /** A lane: a place's id (null for sessions at no place of the order given), its sessions in the order given, and its number of rows. */
    class Lane(val id: String?, val slots: List<Slot>, val rows: Int)

    /**
     * A day: its lanes in order; the ruler from [start] to [end], on whole hours; and the instant
     * at the leading edge when it opens.
     */
    class Day(val lanes: List<Lane>, val start: Instant, val end: Instant, val opensAt: Instant)

    private fun parse(iso: String?): Instant? = iso?.let { runCatching { Instant.parse(it) }.getOrNull() }

    /**
     * The day of [sessions], those without a start left out; null without one. [now]: the current
     * instant when the day shown is the current festival day, else null. A zone the core does not
     * know is read as UTC, which moves the ruler's hours at most.
     */
    fun day(sessions: List<SessionUpsert>, placeOrder: List<String>, zone: ZoneId, now: Instant?): Day? {
        val timed = sessions.mapNotNull { s -> parse(s.startsAt)?.let { s to it } }
        val given = timed.map { (s, start) -> TimetableSession(start.toEpochMilli(), parse(s.endsAt)?.toEpochMilli(), s.placeId) }
        val nowMs = now?.toEpochMilli()
        val plan = runCatching { timetable(given, placeOrder, zone.id, nowMs) }
            .getOrElse { runCatching { timetable(given, placeOrder, "UTC", nowMs) }.getOrNull() } ?: return null
        val lanes = plan.lanes.mapIndexed { lane, id ->
            val slots = timed.indices.filter { plan.laneOf[it].toInt() == lane }
                .map { Slot(timed[it].first, timed[it].second, plan.drawnMinutes[it].toLong(), plan.rowOf[it].toInt()) }
            Lane(id, slots, plan.laneRows[lane].toInt())
        }
        return Day(lanes, Instant.ofEpochMilli(plan.axisStartMs), Instant.ofEpochMilli(plan.axisEndMs), Instant.ofEpochMilli(plan.opensAtMs))
    }
}

/** The vertical scroll a timetable's ruler stays at the top of: a screen that is one schedule. */
@Stable
class TimetablePin(val scroll: ScrollState) {
    /** The scrolled content, which the grid measures its own top in. */
    var content: LayoutCoordinates? = null
}

/** Set by [ScheduleScreen]; without it the ruler scrolls away with the grid. */
val LocalTimetablePin = staticCompositionLocalOf<TimetablePin?> { null }

/**
 * The timetable of one festival day: time runs sideways under an hour ruler, one band of rows per
 * place that has a session that day and one for sessions without a place, in [TimetableModel.Day.lanes]'
 * order, so the lane at the top has a session where the grid opens. A session is drawn from
 * its start for its length (at least 20 minutes, 45 without an end), in the first row free at its
 * start. Quiet hour and half-hour lines run down the grid, a place's name stays at the leading edge
 * while the grid scrolls sideways, and on a schedule screen the ruler stays at the top while the
 * lanes scroll under it. On the current day a line in the primary colour marks the minute, over the
 * cards and the places' names, its time in a pill in the ruler (an hour label it would cover is left out), with a button back to it once
 * it is out of sight. One drag moves the grid both ways at once: sideways through the day and, with
 * the scroll it is in, up and down the lanes ([panSideways]). A tap opens a session; pressing and
 * holding makes it a favorite.
 */
@Composable
internal fun TimetableGrid(timed: List<SessionUpsert>, formats: Formats, isToday: Boolean, open: (SessionUpsert) -> Unit) {
    val env = LocalBlockEnv.current
    val scheme = MaterialTheme.colorScheme
    val density = LocalDensity.current
    val noPlace = stringResource(R.string.app_schedule_noPlace)
    val pin = LocalTimetablePin.current
    // Rows grow with the text setting, so two lines of text always fit a card.
    val scale = density.fontScale.coerceAtLeast(1f)
    val ruler = 28.dp * scale
    val header = 30.dp * scale
    val row = 62.dp * scale
    val leading = gutter() + 14.dp
    val trailing = gutter() + 14.dp

    val now = env.now()
    val placeOrder = remember(env.lookups) { env.lookups.places.values.sortedBy { it.position }.map { it.id } }
    // The order is read at the minute, so the lanes move when a session ends and not at every frame.
    val minute = if (isToday) now.truncatedTo(ChronoUnit.MINUTES) else null
    // No ruler without a timed session: nothing to draw.
    val day = remember(timed, placeOrder, formats, minute) { TimetableModel.day(timed, placeOrder, formats.zone, minute) } ?: return
    val plan = remember(day, env.lookups, env.favorites, scale, leading) {
        val hours = (Duration.between(day.start, day.end).seconds / 3600).toInt()
        val lanes = mutableListOf<Lane>()
        val cards = mutableListOf<Card>()
        var y = ruler + 6.dp
        for (lane in day.lanes) {
            val favorites = lane.slots.count { env.isFavorite(FavoriteKeys.session(it.session.id)) }
            lanes += Lane(lane.id, lane.id?.let { env.lookups.places[it]?.name } ?: noPlace, y, favorites)
            y += header
            for (slot in lane.slots) {
                val from = Duration.between(day.start, slot.start).toMinutes()
                cards += Card(slot.session, leading + HourWidth * (from / 60f), y + row * slot.row + 4.dp, (HourWidth * (slot.drawnMinutes / 60f) - 4.dp).coerceAtLeast(40.dp))
            }
            y += row * lane.rows + LaneSpacing
        }
        Plan(day.start, hours, leading + HourWidth * hours + trailing, y - LaneSpacing, lanes, cards)
    }

    fun xOf(at: Instant): Dp = leading + HourWidth * (Duration.between(plan.start, at).toMinutes() / 60f)
    val nowX: Dp? = if (isToday && !now.isBefore(plan.start) && !now.isAfter(plan.start.plusSeconds(plan.hours * 3600L))) xOf(now) else null
    val nowPx = nowX?.let { with(density) { it.toPx() } }
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    // The current minute a quarter of the way in, so what is on and what comes next are both in view.
    fun leadingNow(px: Float) = (px - scroll.viewportSize / 4).toInt().coerceIn(0, scroll.maxValue)
    // How far the grid's top is down the screen's scroll; set once the grid is placed.
    var top by remember { mutableFloatStateOf(0f) }
    // It opens where the day's opensAt says, once the grid knows its width: on the current
    // minute, else at the ruler's start (scroll 0), which is the day's first session; the top lane
    // has the session there. On a schedule screen the grid's top is brought into view.
    LaunchedEffect(scroll.maxValue > 0) {
        if (scroll.maxValue == 0) return@LaunchedEffect
        val opens = day.opensAt
        scroll.scrollTo(if (opens == plan.start) 0 else leadingNow(with(density) { xOf(opens).toPx() }))
        pin?.scroll?.let { if (it.value > top) it.scrollTo(top.toInt()) }
    }
    // Where the current minute is: 0 in sight, -1 before what shows, 1 after it.
    val nowSide by remember(nowPx) {
        derivedStateOf {
            val margin = with(density) { 24.dp.toPx() }
            when {
                nowPx == null || scroll.viewportSize == 0 -> 0
                nowPx < scroll.value - margin -> -1
                nowPx > scroll.value + scroll.viewportSize + margin -> 1
                else -> 0
            }
        }
    }

    // How far the ruler is drawn down to stay at the top of the screen's scroll: as far as the grid's
    // top has gone above it, until it reaches the last row. Read while placing and drawing, so a
    // scroll moves it in the same frame without recomposing.
    val rulerPx = with(density) { ruler.toPx() }
    val heightPx = with(density) { plan.height.toPx() }
    fun pinned(): Float = pin?.let { (it.scroll.value - top).coerceIn(0f, (heightPx - rulerPx).coerceAtLeast(0f)) } ?: 0f

    val line = scheme.outlineVariant
    val nowColor = LocalBrand.current.primaryIcon
    // The hour labels the time pill would cover.
    val measurer = rememberTextMeasurer()
    val hourStyle = MaterialTheme.typography.labelMedium
    val pillStyle = MaterialTheme.typography.labelSmall
    val nowText = formats.time(now)
    val covered: Set<Int> = if (nowX == null) emptySet() else {
        val pill = with(density) { measurer.measure(nowText, pillStyle, maxLines = 1).size.width.toDp() } + 12.dp
        (0..plan.hours).filter { h ->
            val label = with(density) { measurer.measure(formats.hour(plan.start.plusSeconds(h * 3600L)), hourStyle, maxLines = 1).size.width.toDp() }
            abs((leading + HourWidth * h - nowX).value) < ((pill + label) / 2 + 4.dp).value
        }.toSet()
    }

    Box(
        Modifier
            .fillMaxWidth()
            .onGloballyPositioned { coords ->
                val content = pin?.content?.takeIf { it.isAttached } ?: return@onGloballyPositioned
                top = content.localPositionOf(coords, Offset.Zero).y
            },
    ) {
        // The grid's own drag is off: [panSideways] moves it, with the vertical scroll around it.
        Box(
            Modifier
                .panSideways(scroll, ScrollableDefaults.flingBehavior(), rtl, scope)
                .semantics {
                    scrollBy { x, _ ->
                        scope.launch { scroll.scrollBy(x) }
                        true
                    }
                }
                .horizontalScroll(scroll, enabled = false),
        ) {
            Box(
                Modifier
                    .size(plan.width, plan.height)
                    .drawBehind {
                        // A quiet line down every hour and a fainter dashed one at the half hours.
                        val from = ruler.toPx()
                        val dash = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 5.dp.toPx()))
                        for (h in 0..plan.hours) {
                            val at = (leading + HourWidth * h).toPx()
                            drawLine(line.copy(alpha = line.alpha * 0.6f), Offset(at, from), Offset(at, size.height), 1.dp.toPx())
                            if (h < plan.hours) {
                                val half = (leading + HourWidth * (h + 0.5f)).toPx()
                                drawLine(line.copy(alpha = line.alpha * 0.35f), Offset(half, from), Offset(half, size.height), 1.dp.toPx(), pathEffect = dash)
                            }
                        }
                    },
            ) {
                plan.cards.forEach { card ->
                    TimetableCard(card, row - 10.dp, scroll, formats, now, open)
                }
                // The ruler: the hours, each centered on its line, and the current minute's pill, on the
                // screen's background over the cards that scroll under it.
                Box(
                    Modifier
                        .offset { IntOffset(0, pinned().roundToInt()) }
                        .size(plan.width, ruler)
                        .background(scheme.background)
                        // Taps on the ruler stop there, not at a card under it.
                        .pointerInput(Unit) {}
                        .clearAndSetSemantics {},
                ) {
                    for (h in 0..plan.hours) {
                        if (h in covered) continue
                        Box(Modifier.offset(x = leading + HourWidth * h - 40.dp).size(80.dp, ruler), contentAlignment = Alignment.Center) {
                            Text(formats.hour(plan.start.plusSeconds(h * 3600L)), style = hourStyle, color = scheme.onSurfaceVariant, maxLines = 1, softWrap = false)
                        }
                    }
                    if (nowX != null) {
                        Box(Modifier.offset(x = nowX - 50.dp).size(100.dp, ruler), contentAlignment = Alignment.Center) {
                            Text(
                                nowText,
                                style = pillStyle,
                                color = scheme.onPrimary,
                                maxLines = 1,
                                softWrap = false,
                                modifier = Modifier.clip(CircleShape).background(scheme.primary).padding(horizontal = 6.dp, vertical = 2.dp),
                            )
                        }
                    }
                }
            }
        }
        // Each place's name over its rows. They are outside the scrolling content, so they stay put;
        // where the ruler is held at the top they pass under it.
        Box(Modifier.matchParentSize().drawWithContent { clipRect(top = pinned() + rulerPx) { this@drawWithContent.drawContent() } }) {
            plan.lanes.forEach { lane ->
                Row(
                    Modifier.offset(y = lane.y).fillMaxWidth().height(header).padding(horizontal = gutter()),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    // The grid's lines stop at the name instead of running through it.
                    Row(
                        Modifier.fillMaxHeight().background(scheme.background).padding(end = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(lane.name, style = MaterialTheme.typography.titleSmall, color = scheme.onBackground, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
                        if (lane.favorites > 0) FavoriteCountBadge(lane.favorites)
                    }
                    HorizontalDivider(Modifier.weight(1f), color = line.copy(alpha = line.alpha * 0.6f))
                }
            }
        }
        // The current minute's line, over the cards and the places' names, from under the ruler down.
        if (nowPx != null) {
            Box(
                Modifier.matchParentSize().drawBehind {
                    val x = (nowPx - scroll.value).let { if (rtl) size.width - it else it }
                    if (x in 0f..size.width) drawLine(nowColor, Offset(x, pinned() + rulerPx), Offset(x, size.height), 2.dp.toPx())
                },
            )
        }
        // In the ruler, at the side the current minute went out of sight.
        if (nowSide != 0 && nowPx != null) {
            Surface(
                shape = CircleShape,
                color = scheme.surfaceContainerHigh,
                shadowElevation = 3.dp,
                modifier = Modifier
                    .align(if (nowSide < 0) Alignment.TopStart else Alignment.TopEnd)
                    .offset { IntOffset(0, pinned().roundToInt()) }
                    .padding(horizontal = gutter())
                    .clip(CircleShape)
                    .testTag("schedule.now")
                    .clickable(role = Role.Button) { scope.launch { scroll.animateScrollTo(leadingNow(nowPx)) } },
            ) {
                Row(Modifier.padding(horizontal = 10.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (nowSide < 0) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, null, tint = scheme.onSurface, modifier = Modifier.size(16.dp))
                    Box(Modifier.size(8.dp).clip(CircleShape).background(LocalBrand.current.primaryIcon))
                    Text(stringResource(R.string.app_schedule_now), style = MaterialTheme.typography.labelLarge, color = scheme.onSurface)
                    if (nowSide > 0) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = scheme.onSurface, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

/**
 * Moves [scroll] by the sideways part of every drag, and flings it on release, while the vertical
 * scroll around the grid takes the vertical part of the same drag: the two never lock each other
 * out, as a horizontal scroll inside a vertical one would. It reads the drag in the final pass,
 * after that scroll has had it, and uses it up there for what is under the finger, so a drag
 * sideways is neither a tap nor a press on a card. A touch that stops a fling is not a tap either.
 */
private fun Modifier.panSideways(scroll: ScrollState, fling: FlingBehavior, rtl: Boolean, scope: CoroutineScope): Modifier =
    pointerInput(scroll, fling, rtl) {
        var flinging: Job? = null
        // A finger going to the start shows what comes later.
        val sign = if (rtl) 1f else -1f
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            if (flinging?.isActive == true) {
                flinging?.cancel()
                down.consume()
            }
            val tracker = VelocityTracker()
            var moved = 0f
            var panning = false
            while (true) {
                val change = awaitPointerEvent(PointerEventPass.Final).changes.firstOrNull { it.id == down.id } ?: break
                tracker.addPointerInputChange(change)
                if (!change.pressed) break
                val dx = change.position.x - change.previousPosition.x
                if (!panning) {
                    moved += dx
                    if (abs(moved) <= viewConfiguration.touchSlop) continue
                    panning = true
                }
                scroll.dispatchRawDelta(sign * dx)
                change.consume()
            }
            if (panning) {
                val velocity = sign * tracker.calculateVelocity().x
                flinging = scope.launch { scroll.scroll { with(fling) { performFling(velocity) } } }
            }
        }
    }

/**
 * A session on the timetable: its title and times, its category's colour at the leading edge, a heart
 * once it is a favorite, a tint while it is on. A cancelled session is dimmed, its title struck
 * through and "Cancelled" before its times. A session that names nothing but its label opens
 * nothing and is drawn lighter: the page's colour in place of the fill, no category colour, a
 * regular title, and no ripple under a tap.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TimetableCard(card: Card, height: Dp, scroll: ScrollState, formats: Formats, now: Instant, open: (SessionUpsert) -> Unit) {
    val env = LocalBlockEnv.current
    val scheme = MaterialTheme.colorScheme
    val density = LocalDensity.current
    val haptics = LocalHapticFeedback.current
    val s = card.session
    val key = FavoriteKeys.session(s.id)
    val favorite = env.isFavorite(key)
    val cancelled = s.cancelled
    val marker = s.isLabelOnly
    val on = !cancelled && !s.postponed && formats.isOn(s.startsAt, s.endsAt, now)
    val over = formats.isOverToday(s.startsAt, s.endsAt, s.day, now)
    val statusLabel = s.sessionStatus?.let { stringResource(it.label) }
    val color = s.categoryId?.let { env.lookups.categories[it]?.color }?.let { ThemeEngine.parseColor(it, LocalBrand.current.primaryIcon) } ?: LocalBrand.current.primaryIcon
    val shape = RoundedCornerShape(LocalRadii.current.small + 2.dp)
    val toggle = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); env.onToggleFavorite(key) }
    val toggleLabel = stringResource(if (favorite) R.string.app_favorite_remove else R.string.app_favorite_add)
    val cardX = with(density) { card.x.toPx() }
    val slideMax = with(density) { (card.width - 140.dp).toPx() }.coerceAtLeast(0f)
    Box(
        Modifier
            .offset(x = card.x, y = card.y)
            .size(card.width, height)
            .alpha(if (over || cancelled) 0.5f else 1f)
            .clip(shape)
            // The page's colour for a label-only session, not none: the hours' lines would cross the text.
            .background(if (on) brandTint(LocalBrand.current.primaryIcon) else if (marker) scheme.background else scheme.surfaceContainerLow)
            .border(1.dp, scheme.outlineVariant, shape)
            .testTag("session.${s.id}")
            .then(
                if (marker) {
                    Modifier.combinedClickable(interactionSource = null, indication = null, onLongClickLabel = toggleLabel, onLongClick = toggle) {}
                } else {
                    Modifier.combinedClickable(role = Role.Button, onLongClickLabel = toggleLabel, onLongClick = toggle) { open(s) }
                },
            ),
    ) {
        if (!marker) Box(Modifier.width(3.5.dp).fillMaxHeight().background(color))
        Column(
            Modifier
                .align(Alignment.CenterStart)
                // The title slides inside the card, so it stays readable while the card is partly out of sight.
                .offset { IntOffset((scroll.value - cardX).coerceIn(0f, slideMax).toInt(), 0) }
                .padding(start = 12.dp, end = if (favorite) 27.dp else 8.dp),
        ) {
            Text(s.title, style = if (marker) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.titleSmall, color = scheme.onSurface, maxLines = 1, overflow = TextOverflow.Ellipsis, textDecoration = if (cancelled) TextDecoration.LineThrough else null)
            val range = formats.range(s.startsAt, s.endsAt)
            Text(listOfNotNull(statusLabel, range.ifEmpty { null }).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant, maxLines = 1, textAlign = TextAlign.Start)
        }
        if (favorite) {
            Icon(Icons.Rounded.Favorite, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.align(Alignment.CenterEnd).padding(end = 8.dp).size(12.dp))
        }
    }
}
