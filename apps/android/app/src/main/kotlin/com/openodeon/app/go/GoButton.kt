package com.openodeon.app.go

import kotlin.math.abs

/**
 * Where openodeon Go's preview button rests: against one side of the screen, some way
 * down it. A drag ends on the nearer side, so the button never stays over the middle of a page.
 * [height] is 0 at the top of the room the button has, 1 at the bottom.
 */
data class GoButtonPlacement(val right: Boolean = true, val height: Float = 0.7f) {
    /** The button's centre in a room of [width] by [height], kept [margin] away from its edges. */
    fun centerX(width: Float, diameter: Float, margin: Float): Float {
        val inset = margin + diameter / 2
        return if (right) maxOf(inset, width - inset) else inset
    }

    fun centerY(roomHeight: Float, diameter: Float, margin: Float): Float {
        val inset = margin + diameter / 2
        return inset + maxOf(0f, roomHeight - 2 * inset) * height
    }

    companion object {
        /** The resting place nearest to where a drag let go. */
        fun nearest(x: Float, y: Float, width: Float, roomHeight: Float, diameter: Float, margin: Float): GoButtonPlacement {
            val inset = margin + diameter / 2
            val travel = roomHeight - 2 * inset
            val height = if (travel > 0) ((y - inset) / travel).coerceIn(0f, 1f) else 0f
            return GoButtonPlacement(right = x >= width / 2, height = height)
        }
    }
}

/** The preview button as the person left it: where it rests, and whether it shows at all. It is hidden until the person shows it. */
data class GoButtonState(val hidden: Boolean = true, val placement: GoButtonPlacement = GoButtonPlacement())

/**
 * Tells a shake from the accelerometer's readings (gravity included, m/s²): the device thrown one
 * way then the other along an axis, [REVERSALS] times in a row with no more than [GAP_NS] between
 * two. A phone at rest, set down or turned over never reverses a force above [FORCE], which is
 * over gravity. After a shake, readings are ignored for [REST_NS] so one gesture is one shake.
 */
class ShakeDetector {
    private val last = IntArray(3)
    private var reversals = 0
    private var lastReversalNs = 0L
    private var quietUntilNs = Long.MIN_VALUE

    /** One reading at [timeNs]; true when it completes a shake. */
    fun sample(x: Float, y: Float, z: Float, timeNs: Long): Boolean {
        if (timeNs < quietUntilNs) return false
        if (reversals > 0 && timeNs - lastReversalNs > GAP_NS) reset()
        var reversed = false
        for ((axis, value) in floatArrayOf(x, y, z).withIndex()) {
            if (abs(value) < FORCE) continue
            val sign = if (value > 0) 1 else -1
            if (last[axis] == -sign) reversed = true
            last[axis] = sign
        }
        if (!reversed) return false
        reversals += 1
        lastReversalNs = timeNs
        if (reversals < REVERSALS) return false
        reset()
        quietUntilNs = timeNs + REST_NS
        return true
    }

    private fun reset() {
        reversals = 0
        last.fill(0)
    }

    companion object {
        /** 1.33 g, the force React Native's and Expo's shake use. */
        const val FORCE = 9.80665f * 1.33f
        const val REVERSALS = 3
        const val GAP_NS = 500_000_000L
        const val REST_NS = 1_000_000_000L
    }
}
