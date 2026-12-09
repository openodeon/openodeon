package com.openodeon.app.blocks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImagePainter
import coil3.compose.SubcomposeAsyncImage
import coil3.compose.SubcomposeAsyncImageContent
import com.openodeon.app.theme.LocalIsDark
import com.openodeon.core.linkLogoDomain
import com.openodeon.core.linkLogoUrl

/**
 * Logos of the sites links lead to: the address of the logo.dev image of a link's site. The
 * rules are the Rust core's (`linkLogoDomain`, `linkLogoUrl`), the ones the website and iOS follow.
 *
 * A logo is named by a domain. A host of a known service is named by the service's domain
 * (`youtu.be` by `youtube.com`, `open.spotify.com` by `spotify.com`), any other by itself without
 * `www.` or `m.`. Only an install with a logo.dev publishable key has logos: its snapshots carry
 * the key as `logoDevToken`, and without it the app asks logo.dev for nothing.
 */
object LinkLogos {
    /**
     * The domain a web address's logo is under, or null when it has none: not an `http(s)`
     * address, or a host that is not a public name (`localhost`, an IP address).
     */
    fun domain(url: String): String? = linkLogoDomain(url)

    /**
     * The address of the logo of a web address's site, or null without a key or a domain. [dark]
     * asks for the logo drawn for a dark background. A site logo.dev has no logo of answers 404.
     */
    fun url(token: String?, link: String, dark: Boolean): String? = linkLogoUrl(token, link, dark)
}

/**
 * The logo of the site a web link leads to, in a square of [size], through the shared image
 * loader. [fallback] shows instead while it loads, when logo.dev has none, offline, without the
 * install's key and in golden tests. Decorative: the caller names the link.
 */
@Composable
fun LinkLogo(url: String, modifier: Modifier = Modifier, size: Dp = 24.dp, fallback: @Composable () -> Unit = {}) {
    val env = LocalBlockEnv.current
    val dark = LocalIsDark.current
    val logo = remember(url, env.logoDevToken, dark) { LinkLogos.url(env.logoDevToken, url, dark) }
    Box(modifier.size(size), contentAlignment = Alignment.Center) {
        if (logo == null || !env.loadImages) {
            fallback()
        } else {
            SubcomposeAsyncImage(
                model = logo,
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(size * 0.22f)),
            ) {
                val state by painter.state.collectAsState()
                if (state is AsyncImagePainter.State.Success) SubcomposeAsyncImageContent() else Box(Modifier.fillMaxSize(), Alignment.Center) { fallback() }
            }
        }
    }
}
