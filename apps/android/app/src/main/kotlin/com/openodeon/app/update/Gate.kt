package com.openodeon.app.update

import com.openodeon.core.AppGate
import com.openodeon.core.GateControls
import com.openodeon.core.appGate
import com.openodeon.generated.LayoutSnapshot

/**
 * What the app shows before (or over) its content: the core's `appGate`, in its order:
 * a forced update when the server answers in a later protocol than this build speaks (the last
 * pointer's `proto`) or below `minSupportedBuild`, the maintenance screen with the app's own text while
 * the event's organization is suspended, an update prompt below `recommendedBuild` until it is
 * dismissed, the maintenance screen while maintenance mode is on. The pointer's numbers count as
 * much as the snapshot's.
 */
sealed interface Gate {
    data object Open : Gate

    data object ForceUpdate : Gate

    /** Shown over the content; [Maintenance] or [Open] once dismissed. */
    data object RecommendUpdate : Gate

    /** [message] null: the app's own text. */
    data class Maintenance(val message: String?) : Gate

    companion object {
        fun of(
            build: Int,
            snapshot: LayoutSnapshot?,
            pointerMinSupportedBuild: Int = 0,
            pointerRecommendedBuild: Int = 0,
            dismissedRecommendedBuild: Int = 0,
            suspended: Boolean = false,
            pointerProto: Int = 0,
        ): Gate {
            val controls = GateControls(
                build = build.toLong(),
                pointerProto = pointerProto.toLong(),
                pointerMinSupportedBuild = pointerMinSupportedBuild.toLong(),
                pointerRecommendedBuild = pointerRecommendedBuild.toLong(),
                snapshotMinSupportedBuild = (snapshot?.minSupportedBuild ?: 0).toLong(),
                snapshotRecommendedBuild = (snapshot?.recommendedBuild ?: 0).toLong(),
                dismissedRecommendedBuild = dismissedRecommendedBuild.toLong(),
                maintenance = snapshot?.maintenance?.message,
                suspended = suspended,
            )
            return when (val g = appGate(controls)) {
                AppGate.Open -> Open
                AppGate.ForceUpdate -> ForceUpdate
                is AppGate.RecommendUpdate -> RecommendUpdate
                is AppGate.Maintenance -> Maintenance(g.message)
            }
        }
    }
}

/**
 * `killSwitches` of the snapshot: each names a block type that is turned off. Two of the same
 * switches are equal, so an environment built again from the same snapshot is the same environment.
 */
data class KillSwitches(private val switches: Set<String>) {
    /** `block:<type>@<major>`: the server already compiled the snapshot without it; checked again here. */
    fun isBlockOff(type: String): Boolean = "block:$type" in switches

    companion object {
        val NONE = KillSwitches(emptySet())

        fun of(snapshot: LayoutSnapshot?) = KillSwitches(snapshot?.killSwitches.orEmpty().toSet())
    }
}
