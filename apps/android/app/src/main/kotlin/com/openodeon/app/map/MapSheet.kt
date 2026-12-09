package com.openodeon.app.map

import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.AnchoredDraggableState
import androidx.compose.foundation.gestures.DraggableAnchors
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.anchoredDraggable
import androidx.compose.foundation.gestures.animateTo
import androidx.compose.foundation.gestures.snapTo
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.theme.LocalMotion
import kotlin.math.roundToInt

/** The sheet's three heights: a peek (search, or the picked feature's name), half the screen, the whole screen. */
enum class SheetValue { Collapsed, Half, Expanded }

/**
 * The map screen's sheet: three positions on an [AnchoredDraggableState] (Material's bottom sheet
 * has two). Dragging the handle moves it; a list inside scrolls once the sheet is at the top and
 * hands the drag back to the sheet when it is scrolled to its start.
 */
@Stable
class MapSheetState(initial: SheetValue) {
    val draggable = AnchoredDraggableState(initial)

    val value: SheetValue get() = draggable.currentValue
    val target: SheetValue get() = draggable.targetValue

    /** The sheet's top, in pixels from the top of the screen; NaN before the first layout. */
    val offset: Float get() = draggable.offset

    /** The half position's top and the layout's height, in pixels: what a focused feature must clear. */
    var halfPx = 0f
        internal set
    var heightPx = 0f
        internal set

    /** Moves animate; off with the system's animator setting or the theme's motion (set by the layout). */
    internal var animate = true

    /** Pixels of the map the sheet hides at its half position. */
    val hiddenAtHalf: Int get() = (heightPx - halfPx).toInt().coerceAtLeast(0)

    suspend fun animateTo(value: SheetValue, animate: Boolean = true) {
        if (draggable.anchors.size == 0) return
        if (animate) draggable.animateTo(value, SPRING) else draggable.snapTo(value)
    }

    internal val nested = object : NestedScrollConnection {
        override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
            // Scrolling up while the sheet is not at the top raises the sheet first.
            val delta = available.y
            return if (delta < 0 && source == NestedScrollSource.UserInput) Offset(0f, draggable.dispatchRawDelta(delta)) else Offset.Zero
        }

        override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
            // What the list could not scroll down (it is at its start) lowers the sheet.
            if (source == NestedScrollSource.UserInput) Offset(0f, draggable.dispatchRawDelta(available.y)) else Offset.Zero

        override suspend fun onPreFling(available: Velocity): Velocity {
            val top = draggable.anchors.positionOf(SheetValue.Expanded)
            return if (available.y < 0 && draggable.offset > top) {
                settle(available.y)
                available
            } else {
                Velocity.Zero
            }
        }

        override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
            settle(available.y)
            return available
        }
    }

    /**
     * Ends a drag the list handed over: a fling goes on to the next position in its direction,
     * a slow release to the nearest one.
     */
    private suspend fun settle(velocity: Float) {
        val offset = draggable.offset
        if (offset.isNaN() || draggable.anchors.size == 0) return
        val positions = SheetValue.entries.map { it to draggable.anchors.positionOf(it) }.filter { !it.second.isNaN() }
        val target = when {
            velocity < -FLING -> positions.filter { it.second < offset - 1f }.maxByOrNull { it.second }
            velocity > FLING -> positions.filter { it.second > offset + 1f }.minByOrNull { it.second }
            else -> null
        } ?: positions.minByOrNull { kotlin.math.abs(it.second - offset) }
        target?.let { if (animate) draggable.animateTo(it.first, SPRING) else draggable.snapTo(it.first) }
    }

    companion object {
        private val SPRING = spring<Float>(dampingRatio = 0.9f, stiffness = 500f)

        /** Pixels per second above which a release is a fling. */
        private const val FLING = 600f

        val Saver: Saver<MapSheetState, String> = Saver(save = { it.value.name }, restore = { MapSheetState(SheetValue.valueOf(it)) })
    }
}

@Composable
fun rememberMapSheetState(initial: SheetValue = SheetValue.Collapsed): MapSheetState =
    rememberSaveable(saver = MapSheetState.Saver) { MapSheetState(initial) }

/**
 * Lays the sheet over [background] (the map, full size): its top at the anchors, [peek] tall when
 * collapsed above [bottomInset] (the tab bar), its expanded top below [topInset] (the status bar).
 * [background] gets how many pixels of the map the sheet hides (at most the half position), for
 * the camera's padding and the controls above the sheet.
 *
 * The layout keeps the page's whole height under the keyboard (the shell ends its pages at the
 * top of it): the map and the sheet's positions do not move when it opens. The sheet's content
 * ends above the keyboard, or above [bottomInset] without one.
 */
@Composable
fun MapSheetLayout(
    state: MapSheetState,
    peek: Dp,
    topInset: Dp,
    bottomInset: Dp,
    background: @Composable (hiddenPx: Int, sheetTopPx: Float) -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val density = LocalDensity.current
    val motion = LocalMotion.current
    val scope = rememberCoroutineScope()
    val ime = WindowInsets.ime
    val underKeyboard = Modifier.layout { measurable, constraints ->
        // Read here, the keyboard's height moves this layout without recomposing the screen.
        val keyboard = if (constraints.hasBoundedHeight) ime.getBottom(this) else 0
        val placeable = measurable.measure(constraints.copy(minHeight = constraints.minHeight + keyboard, maxHeight = constraints.maxHeight + keyboard))
        layout(placeable.width, constraints.constrainHeight(placeable.height)) { placeable.place(0, 0) }
    }
    BoxWithConstraints(underKeyboard.testTag("screen.map")) {
        val height = constraints.maxHeight.toFloat()
        val top = with(density) { (topInset + 8.dp).toPx() }
        val collapsed = height - with(density) { (peek + bottomInset).toPx() }
        val half = (height * 0.5f).coerceIn(top, collapsed)
        state.halfPx = half
        state.heightPx = height
        state.animate = motion.enabled
        val anchors = remember(height, top, collapsed) {
            DraggableAnchors {
                SheetValue.Expanded at top
                SheetValue.Half at half
                SheetValue.Collapsed at collapsed
            }
        }
        SideEffect { state.draggable.updateAnchors(anchors, state.draggable.targetValue) }
        val offset = state.offset.takeUnless { it.isNaN() } ?: anchors.positionOf(state.value)
        background((height - maxOf(offset, half)).roundToInt().coerceAtLeast(0), offset)
        val stateLabel = stringResource(if (state.value == SheetValue.Collapsed) R.string.app_state_collapsed else R.string.app_state_expanded)
        val expand = stringResource(R.string.app_state_expanded)
        val collapse = stringResource(R.string.app_state_collapsed)
        Surface(
            modifier = Modifier
                .offset { IntOffset(0, offset.roundToInt()) }
                .fillMaxWidth()
                .height(with(density) { (height - top).toDp() })
                .anchoredDraggable(state.draggable, Orientation.Vertical)
                .nestedScroll(state.nested)
                .testTag("map.sheet"),
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
            color = MaterialTheme.colorScheme.surface,
            shadowElevation = 8.dp,
            tonalElevation = 1.dp,
        ) {
            Column {
                // The handle: also how TalkBack moves the sheet.
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(24.dp)
                        .semantics {
                            stateDescription = stateLabel
                            customActions = listOf(
                                CustomAccessibilityAction(expand) { scope.launch { state.animateTo(SheetValue.Expanded, motion.enabled) }; true },
                                CustomAccessibilityAction(collapse) { scope.launch { state.animateTo(SheetValue.Collapsed, motion.enabled) }; true },
                            )
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        Modifier
                            .padding(top = 4.dp)
                            .size(width = 36.dp, height = 4.dp)
                            .clip(RoundedCornerShape(2.dp))
                            .background(MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f)),
                    )
                }
                Column(
                    Modifier.layout { measurable, constraints ->
                        val below = maxOf(bottomInset.roundToPx(), ime.getBottom(this))
                        val placeable = measurable.measure(constraints.copy(minHeight = (constraints.minHeight - below).coerceAtLeast(0), maxHeight = (constraints.maxHeight - below).coerceAtLeast(0)))
                        layout(placeable.width, constraints.constrainHeight(placeable.height + below)) { placeable.place(0, 0) }
                    },
                    content = content,
                )
            }
        }
    }
}
