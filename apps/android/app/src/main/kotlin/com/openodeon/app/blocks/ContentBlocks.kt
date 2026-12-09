package com.openodeon.app.blocks

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Article
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.EditNote
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.Group
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.Mail
import androidx.compose.material.icons.rounded.Newspaper
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openodeon.app.R
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeOrNull
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Links
import com.openodeon.app.navigation.ResolvedLink
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.generated.ButtonBlock
import com.openodeon.generated.CardsBlock
import com.openodeon.generated.FormUpsert
import com.openodeon.generated.ImageBlock
import com.openodeon.generated.LinkListBlock
import com.openodeon.generated.LinkTarget
import com.openodeon.generated.LinkTargetEntity
import com.openodeon.generated.LinkTargetKind
import com.openodeon.generated.RichTextBlock
import com.openodeon.generated.VideoBlock
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand

/**
 * A link resolved for this screen. Sessions and articles are looked up in their feeds: one that
 * is not there does not resolve, and without a label the link shows its title.
 */
@Composable
fun rememberLink(link: LinkTarget?): ResolvedLink? {
    val env = LocalBlockEnv.current
    val id = link?.id
    val feed = when (link?.entity) {
        LinkTargetEntity.Session -> "sessions"
        LinkTargetEntity.Article -> "articles"
        else -> null
    }
    val title: String? = if (link?.kind == LinkTargetKind.Entity && id != null && feed != null) {
        val items = rememberRead(feed, id) { it.items(feed, listOf(id)) } ?: return null
        val item = items.firstOrNull() ?: return null
        if (feed == "sessions") item.decodeOrNull(ItemTypes.sessions)?.title else item.decodeOrNull(ItemTypes.articles)?.title
    } else {
        null
    }
    // A form link resolves while its form is in the feed; without a label it shows the form's title.
    val formId = link?.formId?.takeIf { link.kind == LinkTargetKind.Form }
    val formTitle: String? = if (formId != null) {
        val form = rememberRead("forms", formId) { it.items("forms", listOf(formId)) }?.firstOrNull()?.decodeOrNull(ItemTypes.forms) ?: return null
        formTitleOf(form, env)
    } else {
        null
    }
    return remember(link, env.lookups, env.killSwitches, title, formTitle) { Links.resolve(link, env, { _, _ -> title }) { formTitle } }
}

/** What an unlabelled link to a form shows: its title, else the event's name. */
fun formTitleOf(form: FormUpsert, env: BlockEnv): String =
    form.title?.takeIf { it.isNotBlank() } ?: env.event?.name.orEmpty()

/** The glyph of a link's kind, for lists and buttons. */
fun linkIcon(destination: Destination): ImageVector = when (destination) {
    is Destination.Web -> Icons.AutoMirrored.Rounded.OpenInNew
    is Destination.Email -> Icons.Rounded.Mail
    is Destination.Phone -> Icons.Rounded.Call
    is Destination.Participant -> Icons.Rounded.Group
    is Destination.Place, is Destination.Map, is Destination.EventMap -> Icons.Rounded.Place
    is Destination.Session, is Destination.Activity -> Icons.Rounded.Event
    is Destination.Article -> Icons.Rounded.Newspaper
    is Destination.Partner, is Destination.CollectionItem -> Icons.Rounded.Link
    is Destination.Screen -> Icons.AutoMirrored.Rounded.Article
    is Destination.Form -> Icons.Rounded.EditNote
}

// ---------------------------------------------------------------- richText@1

/** `richText@1`: a heading and markdown, as a reading column (`prose`) or centred (`centered`). */
@Composable
fun RichTextBlockView(block: RichTextBlock) {
    val p = block.props
    if (p.heading.isNullOrBlank() && p.body.isNullOrBlank()) return
    val centered = block.variant == "centered"
    Column(Modifier.fillMaxWidth().padding(horizontal = gutter()), horizontalAlignment = if (centered) Alignment.CenterHorizontally else Alignment.Start) {
        p.heading?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onBackground,
                textAlign = if (centered) TextAlign.Center else null,
                modifier = Modifier.padding(bottom = LocalSpacing.current.item).semantics { heading() },
            )
        }
        p.body?.takeIf { it.isNotBlank() }?.let {
            MarkdownText(it, textAlign = if (centered) TextAlign.Center else null)
        }
    }
}

// ---------------------------------------------------------------- image@1

/**
 * `image@1`: the first image (`single`), a grid, or a carousel that scrolls sideways. An item whose
 * media is missing is left out, and a block with no image left renders nothing.
 */
@Composable
fun ImageBlockView(block: ImageBlock) {
    val env = LocalBlockEnv.current
    val items = block.props.items.filter { env.lookups.media[it.imageId]?.contentType?.startsWith("image/") == true }
    if (items.isEmpty()) return
    val gallery = remember(items) { items.map { it.imageId } }
    val radii = LocalRadii.current
    val spacing = LocalSpacing.current
    Column {
        BlockHeading(block.props.heading)
        when (block.variant) {
            "grid" -> TileGrid(items, minCell = 150.dp, minColumns = 2) { item -> Figure(item.imageId, item.caption, 1f, gallery) }
            "carousel" -> LazyRow(
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = gutter()),
                horizontalArrangement = Arrangement.spacedBy(spacing.item),
            ) {
                items(items, key = { it.id }) { item ->
                    Box(Modifier.width(280.dp)) { Figure(item.imageId, item.caption, 4f / 3f, gallery) }
                }
            }
            else -> {
                val item = items.first()
                val media = env.lookups.media[item.imageId]
                val ratio = media?.aspectRatio ?: (16f / 9f)
                Column(Modifier.padding(horizontal = gutter())) {
                    MediaImage(item.imageId, Modifier.fillMaxWidth().widthRatioCapped(ratio, 520.dp).clip(RoundedCornerShape(radii.large)), fullScreen = true)
                    Caption(item.caption)
                }
            }
        }
    }
}

@Composable
private fun Figure(mediaId: String, caption: String?, ratio: Float, gallery: List<String>) {
    Column {
        MediaImage(mediaId, Modifier.fillMaxWidth().aspectRatio(ratio).clip(RoundedCornerShape(LocalRadii.current.medium)), fullScreen = true, gallery = gallery)
        Caption(caption)
    }
}

@Composable
private fun Caption(text: String?) {
    if (text.isNullOrBlank()) return
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp))
}

// ---------------------------------------------------------------- video@1

/** A YouTube or Vimeo video id from the address a visitor would share. */
object VideoLinks {
    private val YOUTUBE = Regex("^https://(?:www\\.|m\\.)?(?:youtube\\.com/(?:watch\\?(?:.*&)?v=|shorts/|live/|embed/)|youtu\\.be/)([A-Za-z0-9_-]{6,})")
    private val VIMEO = Regex("^https://(?:www\\.)?vimeo\\.com/(\\d+)")

    fun youtubeId(url: String): String? = YOUTUBE.find(url.trim())?.groupValues?.get(1)

    fun vimeoId(url: String): String? = VIMEO.find(url.trim())?.groupValues?.get(1)
}

/**
 * `video@1`: a YouTube or Vimeo video. The app has no web view: a 16:9 poster (YouTube's still,
 * else the theme's gradient) with a play button opens the video in a Custom Tab, or the
 * provider's app. Any other https address is a link; anything else renders nothing.
 */
@Composable
fun VideoBlockView(block: VideoBlock) {
    val env = LocalBlockEnv.current
    val url = block.props.url.trim()
    if (!url.startsWith("https://", ignoreCase = true)) return
    val youtube = VideoLinks.youtubeId(url)
    val vimeo = VideoLinks.vimeoId(url)
    val label = stringResource(R.string.app_video_play)
    Column {
        BlockHeading(block.props.heading)
        if (youtube == null && vimeo == null) {
            LinkRow(ResolvedLink(Links.host(url), Destination.Web(url)), first = true)
            return@Column
        }
        Box(
            Modifier
                .padding(horizontal = gutter())
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(LocalRadii.current.large))
                .testTag("video.${block.id}")
                .clickable(role = Role.Button, onClickLabel = label) { env.onOpen(Destination.Web(url)) }
                .semantics { contentDescription = block.props.heading?.takeIf { it.isNotBlank() } ?: label },
            contentAlignment = Alignment.Center,
        ) {
            RemoteImage(youtube?.let { "https://i.ytimg.com/vi/$it/hqdefault.jpg" }, null, Modifier.fillMaxSize(), seed = url)
            Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.25f)))
            Box(Modifier.size(64.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.6f)), contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.PlayArrow, null, tint = Color.White, modifier = Modifier.size(40.dp))
            }
        }
    }
}

// ---------------------------------------------------------------- button@1

/** `button@1`: one link as a filled (`primary`) or outlined (`secondary`) button; nothing when it does not resolve. */
@Composable
fun ButtonBlockView(block: ButtonBlock) {
    val env = LocalBlockEnv.current
    val link = rememberLink(block.props.link) ?: return
    LinkButton(link, secondary = block.variant == "secondary", modifier = Modifier.padding(horizontal = gutter()).fillMaxWidth().testTag("button.${block.id}")) { env.onOpen(it) }
}

@Composable
fun LinkButton(link: ResolvedLink, secondary: Boolean, modifier: Modifier = Modifier, onOpen: (Destination) -> Unit) {
    val shape = LocalRadii.current.pill
    val content: @Composable () -> Unit = {
        Text(link.label, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (link.destination is Destination.Web) {
            Spacer(Modifier.width(6.dp))
            Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, Modifier.size(16.dp))
        }
    }
    val m = modifier.heightIn(min = 52.dp)
    if (secondary) OutlinedButton(onClick = { onOpen(link.destination) }, shape = shape, modifier = m) { content() }
    else Button(onClick = { onOpen(link.destination) }, shape = shape, modifier = m) { content() }
}

// ---------------------------------------------------------------- linkList@1

/** `linkList@1`: links as rows (`list`) or buttons (`buttons`); those that do not resolve are left out. */
@Composable
fun LinkListBlockView(block: LinkListBlock) {
    val env = LocalBlockEnv.current
    val links = block.props.items.map { it.id to rememberLink(it.link) }.mapNotNull { (id, l) -> l?.let { id to it } }
    if (links.isEmpty()) return
    val spacing = LocalSpacing.current
    Column {
        BlockHeading(block.props.heading)
        if (block.variant == "buttons") {
            Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(spacing.item)) {
                links.forEach { (_, link) -> LinkButton(link, secondary = true, modifier = Modifier.fillMaxWidth()) { env.onOpen(it) } }
            }
        } else {
            Column(
                Modifier
                    .padding(horizontal = gutter())
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(LocalRadii.current.large))
                    .background(MaterialTheme.colorScheme.surfaceContainerLow),
            ) {
                links.forEachIndexed { i, (_, link) -> LinkRow(link, first = i == 0) }
            }
        }
    }
}

@Composable
fun LinkRow(link: ResolvedLink, first: Boolean) {
    val env = LocalBlockEnv.current
    val spacing = LocalSpacing.current
    if (!first) HorizontalDivider(Modifier.padding(start = 72.dp), color = MaterialTheme.colorScheme.outlineVariant)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button) { env.onOpen(link.destination) }
            .padding(horizontal = spacing.card, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val icon = linkIcon(link.destination)
        // A web address shows the logo of its site, else the icon of its kind.
        if (link.destination is Destination.Web) LinkLogo(link.destination.url, size = 40.dp) { IconDisc(icon) } else IconDisc(icon)
        Text(
            link.label,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f).padding(horizontal = 16.dp),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        if (link.destination !is Destination.Web) {
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

// ---------------------------------------------------------------- cards@1

/**
 * `cards@1`: cards with an image, a heading, a text and a link, two abreast (`grid`) or one per row
 * (`list`). A photo lies behind the text under a dark layer; a card without one sits on the
 * surface colour. The whole card follows its link.
 */
@Composable
fun CardsBlockView(block: CardsBlock) {
    val env = LocalBlockEnv.current
    val cards = block.props.items.map { it to rememberLink(it.link) }.filter { (c, l) ->
        !c.heading.isNullOrBlank() || !c.body.isNullOrBlank() || c.imageId != null || l != null
    }
    if (cards.isEmpty()) return
    val radii = LocalRadii.current
    val spacing = LocalSpacing.current
    Column {
        BlockHeading(block.props.heading)
        val grid = block.variant != "list"
        TileGrid(cards, minCell = if (grid) 150.dp else 600.dp, minColumns = if (grid) 2 else 1) { (card, link) ->
            val photo = card.imageId?.takeIf { env.lookups.media[it] != null }
            val click = link?.let { l -> Modifier.clickable(role = Role.Button) { env.onOpen(l.destination) } } ?: Modifier
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = if (grid) 180.dp else if (photo != null) 140.dp else 0.dp)
                    .clip(RoundedCornerShape(radii.large))
                    .background(MaterialTheme.colorScheme.surfaceContainer)
                    .then(click),
            ) {
                if (photo != null) {
                    MediaImage(photo, Modifier.matchParentSize(), description = if (card.heading.isNullOrBlank() && card.body.isNullOrBlank()) null else "")
                    Box(Modifier.matchParentSize().background(Brush.verticalGradient(0f to Color.Black.copy(alpha = 0.15f), 1f to Color.Black.copy(alpha = 0.75f))))
                }
                val textColor = if (photo != null) Color.White else MaterialTheme.colorScheme.onSurface
                Column(Modifier.align(Alignment.BottomStart).padding(spacing.card)) {
                    card.heading?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.titleMedium, color = textColor) }
                    card.body?.takeIf { it.isNotBlank() }?.let {
                        Text(
                            MarkdownParser.excerpt(it, 200),
                            style = MaterialTheme.typography.bodyMedium,
                            color = textColor.copy(alpha = 0.85f),
                            modifier = Modifier.padding(top = 4.dp),
                        )
                    }
                    link?.let {
                        Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(it.label, style = MaterialTheme.typography.labelLarge, color = if (photo != null) Color.White else LocalBrand.current.primaryText)
                            Icon(
                                Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                                null,
                                tint = if (photo != null) Color.White else LocalBrand.current.primaryText,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}
