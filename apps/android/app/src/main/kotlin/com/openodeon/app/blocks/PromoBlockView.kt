package com.openodeon.app.blocks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.openodeon.app.insights.LocalInsights
import com.openodeon.app.insights.impression
import com.openodeon.app.promos.ListPromo
import com.openodeon.app.promos.shownPromo
import com.openodeon.app.theme.LocalRadii
import com.openodeon.generated.PromoBlock
import com.openodeon.generated.PromoItem
import com.openodeon.generated.PromoSlot

/**
 * `promo@1`: the promo the screen's draw gave this block ([com.openodeon.app.promos.PromoScope]),
 * among those placed in the `block` slot or its `promoIds`. Without one it renders nothing and
 * takes no space.
 */
@Composable
fun PromoBlockView(block: PromoBlock) {
    val item = shownPromo(block.id) ?: return
    PromoView(item, PromoSlot.Block, Modifier.padding(horizontal = gutter()))
}

/** A promo between the rows of a list, inset like the rows. */
@Composable
fun PromoRow(promo: ListPromo, modifier: Modifier = Modifier) {
    PromoView(promo.item, promo.slot, modifier.padding(horizontal = gutter()))
}

/** The widest a promo is drawn: on a tablet or in landscape it does not span the whole screen. */
val PROMO_MAX_WIDTH = 600.dp

/**
 * A promo: its image alone, as wide as the column at its own ratio, never cropped, its space kept
 * while it loads. TalkBack reads the image's alt text, as a button only when the promo leads
 * somewhere: a web address opens as other web links do, an item or a form through the app's
 * navigation, and a link that does not resolve leaves the promo untappable. An impression counts
 * when half of the image was on screen for a second ([impression]) after it loaded, once per
 * showing of the screen and [slot]: the space kept for an image that never loads counts nothing.
 * A tap counts a click. Both count for the promo and for the promo in the slot.
 */
@Composable
fun PromoView(item: PromoItem, slot: PromoSlot, modifier: Modifier = Modifier) {
    val env = LocalBlockEnv.current
    val insights = LocalInsights.current
    val link = rememberLink(item.link)
    val shape = RoundedCornerShape(LocalRadii.current.medium)
    val image = item.image
    val alt = image.alt?.ifBlank { null }
    val ratio = if (image.width > 0 && image.height > 0) image.width.toFloat() / image.height else DEFAULT_RATIO
    var loaded by remember(image.url) { mutableStateOf(false) }
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        BoxWithConstraints(
            Modifier
                .widthIn(max = PROMO_MAX_WIDTH)
                .fillMaxWidth()
                .aspectRatio(ratio)
                .testTag("promo.${slot.wire}.${item.id}")
                .clip(shape)
                .then(
                    if (link == null) {
                        Modifier.semantics(mergeDescendants = true) {}
                    } else {
                        Modifier.clickable(role = Role.Button) {
                            insights?.promoClick(item.id, slot)
                            env.onOpen(link.destination)
                        }
                    },
                )
                // On the promo rather than the image, so it is read while the image loads or fails too.
                .semantics { alt?.let { contentDescription = it } }
                .then(if (loaded) Modifier.impression("promo:${item.id}:${slot.wire}") { promoImpression(item.id, slot) } else Modifier),
        ) {
            val px = with(LocalDensity.current) { maxWidth.roundToPx() }
            RemoteImage(
                env.media.image(image.url, px.coerceAtLeast(1), image.width),
                null,
                Modifier.fillMaxSize(),
                ContentScale.Fit,
                seed = image.id,
                onLoaded = { loaded = true },
            )
        }
    }
}

/** The ratio of the recommended 1200 × 360 image, for an item without a size. */
private const val DEFAULT_RATIO = 1200f / 360f
