package com.openodeon.app.ui

import android.content.Context
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp

/**
 * The side of the launch image's square, in dp: the largest square the system's splash screen
 * (Android 12 and later) shows whole, inside the circle it masks an icon of 288 dp to.
 */
const val LAUNCH_IMAGE_DP = 136

/**
 * How long the launch screen of a build with a launch image stays at least, from the app's first
 * frame: the content is ready within a few frames, too soon for the image to be seen. A launch
 * background alone has nothing to look at and goes when the content is ready.
 */
const val LAUNCH_SHOWN_MS = 1_000L

/**
 * The launch screen: the launch image inside a centred square of [LAUNCH_IMAGE_DP], on the launch
 * background, over the whole screen. A tenant build's window and system splash screen
 * (tenant.gradle) and iOS (`UI/LaunchScreen.swift`) draw the same.
 */
@Composable
fun LaunchScreen(background: Color, modifier: Modifier = Modifier, image: @Composable () -> Unit) {
    Box(modifier.fillMaxSize().background(background), contentAlignment = Alignment.Center) {
        Box(Modifier.size(LAUNCH_IMAGE_DP.dp), contentAlignment = Alignment.Center) { image() }
    }
}

/**
 * The launch screen the build was made with: a tenant build ships its launch image as the drawable
 * `odeon_splash` and its launch background as the colour `odeon_launch_background` (tenant.gradle),
 * which the window and the system's splash screen showed before the first frame. Today's app has
 * neither.
 */
class BuiltLaunchScreen private constructor(private val image: Int, private val color: Int) {
    /** The build ships a launch image, not a launch background alone. */
    val hasImage: Boolean get() = image != 0

    @Composable
    fun Show(fallback: Color) {
        LaunchScreen(if (color != 0) colorResource(color) else fallback) {
            if (image != 0) {
                Image(painterResource(image), contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
            }
        }
    }

    companion object {
        /** Null in a build without a launch image and without a launch background. */
        @Suppress("DiscouragedApi")
        fun of(context: Context): BuiltLaunchScreen? {
            val image = context.resources.getIdentifier("odeon_splash", "drawable", context.packageName)
            val color = context.resources.getIdentifier("odeon_launch_background", "color", context.packageName)
            return if (image != 0 || color != 0) BuiltLaunchScreen(image, color) else null
        }
    }
}
