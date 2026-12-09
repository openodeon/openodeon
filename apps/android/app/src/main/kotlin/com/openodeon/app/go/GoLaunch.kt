package com.openodeon.app.go

import com.openodeon.generated.MediaUpsert
import com.openodeon.generated.SnapshotApp

/**
 * The draft's launch screen as openodeon Go previews it: the app document's launch image on its
 * launch background, else on the theme's. Go shows it when a draft that sets either opens, and
 * again from the preview menu.
 */
data class GoLaunch(
    /** The launch image's media id, when the draft names one. */
    val imageId: String?,
    /** The image's item, once the store has it: with the first sync round on a new preview. */
    val image: MediaUpsert?,
    /** `#RRGGBB`; null: the shell's own background. */
    val background: String?,
    /** The draft sets an image or a background: there is something to show when it opens. */
    val customised: Boolean,
) {
    companion object {
        /** How long the image's item and file are waited for before the screen goes without it. */
        const val IMAGE_WAIT_MS = 4_000L

        /** How long the launch screen stays once it is whole. */
        const val SHOWN_MS = 1_600L


        fun of(app: SnapshotApp?, media: Map<String, MediaUpsert>): GoLaunch = GoLaunch(
            imageId = app?.splashId,
            image = app?.splashId?.let(media::get),
            background = app?.splashColor ?: app?.theme?.colors?.background,
            customised = app?.splashId != null || app?.splashColor != null,
        )
    }
}
