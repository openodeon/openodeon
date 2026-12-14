package com.openodeon.app.blocks

import android.view.TextureView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import coil3.compose.AsyncImagePainter
import coil3.compose.rememberAsyncImagePainter
import coil3.request.ImageRequest
import coil3.size.Size as ImageSize
import com.openodeon.app.theme.LocalMotion
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.generated.HeroBlock
import com.openodeon.generated.HeroShade
import com.openodeon.generated.MediaUpsert
import com.openodeon.app.theme.LocalBrand

/**
 * `hero@1`: `image` puts the text over a full-width photo darkened as `shade` says, `poster` shows
 * the whole image above the text, `minimal` is text alone, `video` is `image` with a silent loop
 * over the photo, played only when motion is on. A hero with nothing to show renders
 * nothing; a video id that is not a video of the library leaves an `image` hero. A `logoId` that
 * is an image of the library is drawn in place of the heading in every style ([HeroLogo]).
 */
@Composable
fun HeroBlockView(block: HeroBlock) {
    val env = LocalBlockEnv.current
    val p = block.props
    val link = rememberLink(p.link)
    val hasImage = p.imageId != null && env.lookups.media[p.imageId] != null
    val hasLogo = heroLogo(p.logoId) != null
    if (p.heading.isNullOrBlank() && p.text.isNullOrBlank() && p.eyebrow.isNullOrBlank() && !hasImage && !hasLogo && link == null) return
    when {
        block.variant == "minimal" || !hasImage -> MinimalHero(block, link)
        block.variant == "poster" -> PosterHero(block, link)
        else -> ImageHero(block, link, video = block.variant == "video")
    }
}

/**
 * Over a picture every line is the on-picture white (CONTRACT.md, Colours as foregrounds). With
 * [soft] the lines carry a soft shadow: what a bright picture shaded less than `medium` leaves them.
 */
@Composable
private fun HeroText(block: HeroBlock, onImage: Boolean, soft: Boolean = false) {
    val p = block.props
    val shadow = if (soft) Shadow(Color.Black.copy(alpha = 0.5f), Offset(0f, with(LocalDensity.current) { 1.dp.toPx() }), with(LocalDensity.current) { 8.dp.toPx() }) else null
    val color = if (onImage) Color.White else MaterialTheme.colorScheme.onBackground
    val muted = if (onImage) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
    val eyebrow = p.eyebrow?.takeIf { it.isNotBlank() }
    eyebrow?.let {
        Text(it, style = MaterialTheme.typography.labelLarge.copy(shadow = shadow), color = if (onImage) Color.White else LocalBrand.current.primaryText)
    }
    val logo = heroLogo(p.logoId)
    val heading: @Composable () -> Unit = {
        p.heading?.takeIf { it.isNotBlank() }?.let {
            Text(it, style = MaterialTheme.typography.displaySmall.copy(shadow = shadow), color = color, modifier = Modifier.padding(top = 4.dp).semantics { heading() })
        }
    }
    if (logo == null) heading() else HeroLogo(logo, p.heading, color, Modifier.padding(top = if (eyebrow != null) 12.dp else 0.dp), shadow)
    p.text?.takeIf { it.isNotBlank() }?.let {
        Text(it, style = MaterialTheme.typography.titleMedium.copy(fontWeight = null, shadow = shadow), color = muted, modifier = Modifier.padding(top = if (logo != null) 12.dp else 8.dp))
    }
}

/** A hero's logo: the media item of [logoId] when it is an image of the library, else null. */
@Composable
private fun heroLogo(logoId: String?): MediaUpsert? =
    logoId?.let { LocalBlockEnv.current.lookups.media[it] }?.takeIf { it.contentType.startsWith("image/") }

/** The largest box a hero's logo fits in, its ratio kept (and never wider than the hero's column). */
private val LOGO_MAX_WIDTH = 280.dp
private val LOGO_MAX_HEIGHT = 140.dp

/**
 * A hero's logo where its heading would be, start-aligned as the heading is, at its own ratio
 * within [LOGO_MAX_WIDTH] by [LOGO_MAX_HEIGHT]. It is the heading: a heading for TalkBack, named by
 * the heading's text, else the event's name. An SVG arrives as its raster variant, as a partner's
 * logo does. While it loads, when it fails and without images the heading's text shows instead,
 * in [color].
 */
@Composable
private fun HeroLogo(item: MediaUpsert, heading: String?, color: Color, modifier: Modifier = Modifier, shadow: Shadow? = null) {
    val env = LocalBlockEnv.current
    val name = heading?.takeIf { it.isNotBlank() } ?: env.event?.name.orEmpty()
    val fallback: @Composable () -> Unit = {
        if (name.isNotBlank()) {
            Text(name, style = MaterialTheme.typography.displaySmall.copy(shadow = shadow), color = color, modifier = Modifier.padding(top = 4.dp).semantics { heading() })
        }
    }
    val px = with(LocalDensity.current) { LOGO_MAX_WIDTH.roundToPx() }
    val url = env.media.image(item, px)
    if (url == null || !env.loadImages) {
        fallback()
        return
    }
    val context = LocalContext.current
    val request = remember(url) { ImageRequest.Builder(context).data(url).size(ImageSize.ORIGINAL).build() }
    val painter = rememberAsyncImagePainter(request)
    val state by painter.state.collectAsState()
    if (state !is AsyncImagePainter.State.Success) {
        fallback()
        return
    }
    val drawn = painter.intrinsicSize
    val ratio = when {
        drawn.isSpecified && drawn.width > 0f && drawn.height > 0f -> drawn.width / drawn.height
        else -> item.aspectRatio ?: 1f
    }
    Image(
        painter = painter,
        contentDescription = null,
        contentScale = ContentScale.Fit,
        alignment = Alignment.CenterStart,
        modifier = modifier
            .widthIn(max = minOf(LOGO_MAX_WIDTH, LOGO_MAX_HEIGHT * ratio))
            .fillMaxWidth()
            .aspectRatio(ratio)
            .semantics {
                heading()
                if (name.isNotBlank()) contentDescription = name
            },
    )
}

/** Never taller than 80 % of the window: in landscape the button stayed below the fold. */
@Composable
private fun maxHeroHeight(): Dp = minOf(560.dp, (LocalConfiguration.current.screenHeightDp * 0.8f).dp).coerceAtLeast(240.dp)

@Composable
private fun ImageHero(block: HeroBlock, link: com.openodeon.app.navigation.ResolvedLink?, video: Boolean) {
    val env = LocalBlockEnv.current
    val leading = LocalLeading.current
    val p = block.props
    val shade = when (p.shade) {
        HeroShade.None -> 0f
        HeroShade.Light -> 0.3f
        HeroShade.Strong -> 0.8f
        else -> TEXT_SCRIM
    }
    val videoItem = p.videoId?.let { env.lookups.media[it] }?.takeIf { it.contentType.startsWith("video/") }
    val videoUrl = env.media.original(videoItem)
    Box(Modifier.fillMaxWidth().widthRatioCapped(if (leading) 0.86f else 1.15f, maxHeroHeight()).clipToBounds()) {
        MediaImage(p.imageId, Modifier.fillMaxSize(), description = "")
        if (video && videoUrl != null && env.playVideo && LocalMotion.current.enabled) {
            LoopingVideo(videoUrl, Modifier.fillMaxSize())
        }
        if (leading) {
            // The status bar's icons over the top of the photo.
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Color.Black.copy(alpha = 0.35f), 0.3f to Color.Transparent)))
        }
        Column(
            Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .textScrim(shade)
                .padding(horizontal = gutter())
                .padding(bottom = LocalSpacing.current.gutter + 4.dp),
        ) {
            HeroText(block, onImage = true, soft = shade < TEXT_SCRIM)
            link?.let { LinkButton(it, secondary = false, modifier = Modifier.padding(top = 18.dp).testTag("hero.link.${block.id}")) { d -> env.onOpen(d) } }
        }
    }
}

/**
 * Black at [alpha] behind the whole text block, a little more at its bottom edge, eased in over
 * 96 dp above it, so the photo above the text keeps its light. Nothing at 0. Draws above the
 * element's top, so the hero clips to its bounds.
 */
private fun Modifier.textScrim(alpha: Float): Modifier = if (alpha <= 0f) this else drawBehind {
    val fade = 96.dp.toPx()
    val f = fade / (size.height + fade)
    val black = Color.Black
    drawRect(
        Brush.verticalGradient(
            0f to black.copy(alpha = 0f),
            f * 0.3f to black.copy(alpha = alpha * 0.2f),
            f * 0.65f to black.copy(alpha = alpha * 0.6f),
            f to black.copy(alpha = alpha),
            1f to black.copy(alpha = alpha + 0.1f),
            startY = -fade,
            endY = size.height,
        ),
        topLeft = Offset(0f, -fade),
        size = Size(size.width, size.height + fade),
    )
}

/**
 * The black behind a hero's text on its photo when `shade` is `medium` or not set: the least that
 * keeps white text at 4.5:1 over a white photo (0.55 black over white is #737373, 4.7:1 with white).
 */
private const val TEXT_SCRIM = 0.55f

@Composable
private fun PosterHero(block: HeroBlock, link: com.openodeon.app.navigation.ResolvedLink?) {
    val env = LocalBlockEnv.current
    val media = block.props.imageId?.let { env.lookups.media[it] }
    val ratio = media?.aspectRatio ?: 0.75f
    Column(
        Modifier
            .fillMaxWidth()
            .then(if (LocalLeading.current) Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(top = 12.dp) else Modifier)
            .padding(horizontal = gutter()),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        MediaImage(
            block.props.imageId,
            Modifier.fillMaxWidth().widthRatioCapped(ratio, maxHeroHeight()).clip(RoundedCornerShape(LocalRadii.current.large)),
            description = if (block.props.heading.isNullOrBlank()) null else "",
            contentScale = ContentScale.Fit,
        )
        Column { HeroText(block, onImage = false) }
        link?.let { LinkButton(it, secondary = false, modifier = Modifier.testTag("hero.link.${block.id}")) { d -> env.onOpen(d) } }
    }
}

@Composable
private fun MinimalHero(block: HeroBlock, link: com.openodeon.app.navigation.ResolvedLink?) {
    val env = LocalBlockEnv.current
    Column(
        Modifier
            .fillMaxWidth()
            .then(if (LocalLeading.current) Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(top = 20.dp) else Modifier)
            .padding(horizontal = gutter()),
    ) {
        Box(Modifier.padding(bottom = 14.dp).size(width = 36.dp, height = 5.dp).clip(CircleShape).background(LocalBrand.current.primaryIcon))
        HeroText(block, onImage = false)
        link?.let { LinkButton(it, secondary = false, modifier = Modifier.padding(top = 16.dp).testTag("hero.link.${block.id}")) { d -> env.onOpen(d) } }
    }
}

/** A muted, looping inline video over the hero's photo, which shows until the first frame. */
@Composable
private fun LoopingVideo(url: String, modifier: Modifier) {
    val context = LocalContext.current
    val player = remember(url) {
        ExoPlayer.Builder(context).build().apply {
            setMediaItem(MediaItem.fromUri(url))
            volume = 0f
            repeatMode = Player.REPEAT_MODE_ONE
            playWhenReady = true
            prepare()
        }
    }
    var playing by remember(url) { mutableStateOf(false) }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onRenderedFirstFrame() {
                playing = true
            }

            override fun onPlayerError(error: PlaybackException) {
                playing = false
            }
        }
        player.addListener(listener)
        onDispose {
            player.removeListener(listener)
            player.release()
        }
    }
    AndroidView(
        factory = { TextureView(it).also { v -> player.setVideoTextureView(v) } },
        modifier = modifier.graphicsLayer { alpha = if (playing) 1f else 0f },
    )
}
