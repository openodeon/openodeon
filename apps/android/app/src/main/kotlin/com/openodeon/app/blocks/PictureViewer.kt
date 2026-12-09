package com.openodeon.app.blocks

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.ui.elementIds
import com.openodeon.app.theme.LocalMotion
import kotlin.math.max
import kotlin.math.min

/**
 * A picture of the [PictureViewer]: [url], sharp enough to zoom into, drawn over [preview], the
 * rendition the page already shows, so there is a picture at once and offline.
 */
data class ViewerPicture(val url: String, val preview: String? = null, val description: String? = null)

private const val MAX_ZOOM = 5f
private const val DOUBLE_TAP_ZOOM = 2.5f

/**
 * [pictures] full screen on black, one per page, opened on [start]. A picture is pinched, double
 * tapped and dragged to zoom and pan. Closed by its button or by going back.
 */
@Composable
fun PictureViewer(pictures: List<ViewerPicture>, start: Int, onDismiss: () -> Unit) {
    if (pictures.isEmpty()) return
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val env = LocalBlockEnv.current
        val formats = remember(env) { Formats.of(env) }
        val pager = rememberPagerState(start.coerceIn(0, pictures.lastIndex)) { pictures.size }
        Box(Modifier.fillMaxSize().background(Color.Black).elementIds().testTag("picture.viewer")) {
            HorizontalPager(pager, Modifier.fillMaxSize(), key = { it }) { page ->
                ZoomablePicture(pictures[page], active = pager.settledPage == page)
            }
            Row(Modifier.safeDrawingPadding().fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                if (pictures.size > 1) {
                    Text(
                        stringResource(R.string.app_image_position, formats.number((pager.currentPage + 1).toLong()), formats.number(pictures.size.toLong())),
                        style = MaterialTheme.typography.labelLarge,
                        color = Color.White,
                        modifier = Modifier.padding(start = 4.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.5f)).height(36.dp).padding(horizontal = 12.dp).wrapContentHeight(),
                    )
                }
                Spacer(Modifier.weight(1f))
                IconButton(
                    onClick = onDismiss,
                    colors = IconButtonDefaults.iconButtonColors(containerColor = Color.Black.copy(alpha = 0.5f), contentColor = Color.White),
                    modifier = Modifier.testTag("picture.close"),
                ) {
                    Icon(Icons.Rounded.Close, stringResource(R.string.app_image_close))
                }
            }
        }
    }
}

/** One page of the viewer. A page swiped away ([active] false) comes back unzoomed. */
@Composable
private fun ZoomablePicture(picture: ViewerPicture, active: Boolean) {
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var box by remember { mutableStateOf(IntSize.Zero) }
    var intrinsic by remember { mutableStateOf(Size.Unspecified) }
    var drawn by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val moves = LocalMotion.current.enabled

    /** [o] kept so the picture, [s] times its fitted size, does not leave the screen's edges. */
    fun bounded(o: Offset, s: Float): Offset {
        val known = intrinsic.isSpecified && intrinsic.width > 0f && intrinsic.height > 0f
        val fit = if (known) min(box.width / intrinsic.width, box.height / intrinsic.height) else 0f
        val width = if (known) intrinsic.width * fit else box.width.toFloat()
        val height = if (known) intrinsic.height * fit else box.height.toFloat()
        val x = max(0f, (width * s - box.width) / 2f)
        val y = max(0f, (height * s - box.height) / 2f)
        return Offset(o.x.coerceIn(-x, x), o.y.coerceIn(-y, y))
    }

    LaunchedEffect(active) {
        if (!active) {
            scale = 1f
            offset = Offset.Zero
        }
    }

    Box(
        Modifier
            .fillMaxSize()
            .onSizeChanged { box = it }
            .pointerInput(moves) {
                detectTapGestures(onDoubleTap = { tap ->
                    val fromScale = scale
                    val fromOffset = offset
                    val toScale = if (scale > 1f) 1f else DOUBLE_TAP_ZOOM
                    // The layer scales about its middle: the tapped point stays under the finger.
                    val middle = Offset(box.width / 2f, box.height / 2f)
                    val toOffset = if (toScale == 1f) Offset.Zero else bounded((tap - middle) * (1f - toScale), toScale)
                    scope.launch {
                        animate(0f, 1f, animationSpec = if (moves) tween(220) else snap()) { f, _ ->
                            scale = lerp(fromScale, toScale, f)
                            offset = lerp(fromOffset, toOffset, f)
                        }
                    }
                })
            }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val event = awaitPointerEvent()
                        // One finger on an unzoomed picture is the pager's, to change page.
                        if (event.changes.count { it.pressed } > 1 || scale > 1f) {
                            val zoomed = (scale * event.calculateZoom()).coerceIn(1f, MAX_ZOOM)
                            val factor = zoomed / scale
                            val middle = Offset(size.width / 2f, size.height / 2f)
                            val centroid = event.calculateCentroid(useCurrent = false)
                            val around = if (centroid.isSpecified) centroid - middle else Offset.Zero
                            offset = bounded(offset * factor + around * (1f - factor) + event.calculatePan(), zoomed)
                            scale = zoomed
                            event.changes.forEach { if (it.positionChanged()) it.consume() }
                        }
                    } while (event.changes.any { it.pressed })
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                scaleX = scale
                scaleY = scale
                translationX = offset.x
                translationY = offset.y
            },
        ) {
            if (picture.preview != null && picture.preview != picture.url) {
                AsyncImage(
                    model = picture.preview,
                    contentDescription = null,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize(),
                    onSuccess = {
                        drawn = true
                        if (!intrinsic.isSpecified) intrinsic = it.painter.intrinsicSize
                    },
                )
            }
            AsyncImage(
                model = picture.url,
                contentDescription = picture.description?.ifBlank { null },
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize(),
                onSuccess = {
                    drawn = true
                    intrinsic = it.painter.intrinsicSize
                },
                onError = { failed = true },
            )
        }
        if (!drawn && !failed) CircularProgressIndicator(Modifier.size(32.dp), color = Color.White)
    }
}
