package com.openodeon.app.insights

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.GlobalPositionAwareModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.InspectorInfo
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the screens count with; null (previews, golden tests, openodeon Go) counts nothing. */
val LocalInsights = staticCompositionLocalOf<Insights?> { null }

/**
 * One showing of a screen or page: the impressions it has counted, by key (a partner's id, or a
 * promo's id and slot). A rotation keeps it ([saver]); the screen coming back gets a new one.
 */
class ScreenView(counted: Collection<String> = emptyList()) {
    private val counted = counted.toMutableSet()

    /** True the first time [key] is passed during this showing. */
    fun first(key: String): Boolean = counted.add(key)

    companion object {
        val saver: Saver<ScreenView, ArrayList<String>> = Saver(save = { ArrayList(it.counted) }, restore = { ScreenView(it) })
    }
}

/** The showing the composables below belong to; the shell provides a new one per route shown. */
val LocalScreenView = staticCompositionLocalOf { ScreenView() }

/** Counts once each time the calling composable enters composition, e.g. `CountShown { screen(id) }`. */
@Composable
fun CountShown(count: Insights.() -> Unit) {
    val insights = LocalInsights.current
    LaunchedEffect(insights) { insights?.count() }
}

/**
 * The viewability rule of an impression: at least half of the logo or promo visible for one
 * second without a break. [update] reports the visible fraction whenever it may have changed (0
 * when the app is not in the foreground); [onEarned] runs at most once.
 */
class ImpressionTimer(
    private val scope: CoroutineScope,
    private val onEarned: () -> Unit,
    private val durationMs: Long = DURATION_MS,
) {
    private var job: Job? = null

    var earned = false
        private set

    fun update(fraction: Float) {
        if (earned) return
        if (fraction >= MIN_FRACTION) {
            if (job?.isActive == true) return
            job = scope.launch {
                delay(durationMs)
                earned = true
                onEarned()
            }
        } else {
            job?.cancel()
            job = null
        }
    }

    companion object {
        const val MIN_FRACTION = 0.5f
        const val DURATION_MS = 1_000L
    }
}

/**
 * Counts an impression of [partnerId]'s logo drawn by this element: at least half of it in the
 * window for one continuous second while the app is in the foreground, once per [ScreenView].
 */
fun Modifier.partnerImpression(partnerId: String): Modifier = impression(partnerId) { impression(partnerId) }

/**
 * Counts what this element draws with [count] by the rule of [ImpressionTimer], once per
 * [ScreenView] and [key]: at least half of it in the window for one continuous second while the
 * app is in the foreground. A new [key] starts over.
 */
fun Modifier.impression(key: String, count: Insights.() -> Unit): Modifier = this then ImpressionElement(key, count)

private class ImpressionElement(val key: String, val count: Insights.() -> Unit) : ModifierNodeElement<ImpressionNode>() {
    override fun create() = ImpressionNode(key, count)

    override fun update(node: ImpressionNode) = node.update(key, count)

    // The key alone: [count] is a new lambda at every composition and counts the same thing.
    override fun equals(other: Any?) = other is ImpressionElement && other.key == key

    override fun hashCode() = key.hashCode()

    override fun InspectorInfo.inspectableProperties() {
        name = "impression"
        properties["key"] = key
    }
}

private class ImpressionNode(private var key: String, private var count: Insights.() -> Unit) :
    Modifier.Node(),
    GlobalPositionAwareModifierNode,
    CompositionLocalConsumerModifierNode,
    DefaultLifecycleObserver {
    /** Made at the first positioning, with the showing and the counter of that moment; null: no counting. */
    private var timer: ImpressionTimer? = null
    private var resolved = false
    private var started = false
    private var fraction = 0f

    override fun onAttach() {
        // The app's foreground, not an Activity's. Adding the observer replays the current state.
        ProcessLifecycleOwner.get().lifecycle.addObserver(this)
    }

    override fun onDetach() {
        timer?.update(0f)
        timer = null
        resolved = false
        ProcessLifecycleOwner.get().lifecycle.removeObserver(this)
        started = false
    }

    fun update(key: String, count: Insights.() -> Unit) {
        this.count = count
        if (key == this.key) return
        this.key = key
        timer?.update(0f)
        timer = null
        resolved = false
    }

    override fun onStart(owner: LifecycleOwner) {
        started = true
        report()
    }

    override fun onStop(owner: LifecycleOwner) {
        started = false
        report()
    }

    override fun onGloballyPositioned(coordinates: LayoutCoordinates) {
        fraction = visibleFraction(coordinates)
        if (!resolved) {
            resolved = true
            val insights = currentValueOf(LocalInsights)
            val view = currentValueOf(LocalScreenView)
            val key = key
            val count = count
            timer = insights?.let { ImpressionTimer(coroutineScope, { if (view.first(key)) it.count() }) }
        }
        report()
    }

    private fun report() {
        timer?.update(if (started) fraction else 0f)
    }
}

/** The share of [c]'s area inside the window and every ancestor's bounds. */
private fun visibleFraction(c: LayoutCoordinates): Float {
    if (!c.isAttached) return 0f
    val area = c.size.width.toFloat() * c.size.height
    if (area <= 0f) return 0f
    val window = c.findRootCoordinates().size
    val b = c.boundsInWindow()
    val w = (minOf(b.right, window.width.toFloat()) - maxOf(b.left, 0f)).coerceAtLeast(0f)
    val h = (minOf(b.bottom, window.height.toFloat()) - maxOf(b.top, 0f)).coerceAtLeast(0f)
    return (w * h / area).coerceIn(0f, 1f)
}
