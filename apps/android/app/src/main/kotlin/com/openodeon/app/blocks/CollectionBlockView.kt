package com.openodeon.app.blocks

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openodeon.app.content.CollectionCard
import com.openodeon.app.content.CollectionItems
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Links
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.core.CollectionField
import com.openodeon.core.CollectionFieldValue
import com.openodeon.core.CollectionScalarValue
import com.openodeon.generated.CollectionBlock
import java.time.Instant
import java.time.LocalDate
import com.openodeon.app.theme.BrandDefaults

/**
 * `collection@1`: the items of one custom collection, each a card of what the core's
 * `presentCollectionItem` gives under the collection's schema: image, title, subtitle, text, a
 * few of its other values ([CollectionValues.summary]) and its link, which opens like any web
 * link. `grid`: cards in columns, the image on top; `list`: rows, the image at the end. A card
 * opens nothing else: custom items have no screen of their own. A query that resolves to nothing
 * renders nothing, its heading included.
 */
@Composable
fun CollectionBlockView(block: CollectionBlock) {
    val query = block.props.query
    val now = rememberQueryClock(query)
    val cards = rememberRead(query, now) { content -> CollectionItems.cards(content, query, now) } ?: return
    if (cards.isEmpty()) return
    val env = LocalBlockEnv.current
    val formats = remember(env) { Formats.of(env) }
    Column {
        BlockHeading(block.props.heading)
        if (block.variant == "list") {
            cards.forEachIndexed { i, card ->
                if (i > 0) HorizontalDivider(Modifier.padding(horizontal = gutter()), color = MaterialTheme.colorScheme.outlineVariant)
                CollectionRow(card, formats)
            }
        } else {
            // Every card keeps the image's place once one has an image, so the rows line up.
            val images = cards.any { c -> c.presentation.imageId?.let { env.lookups.media[it] } != null }
            val wide = LocalDensity.current.fontScale >= 1.3f
            TileGrid(cards, minCell = if (wide) 220.dp else 160.dp, minColumns = if (wide) 1 else 2, equalHeights = true) { CollectionGridCard(it, formats, images) }
        }
    }
}

@Composable
private fun CollectionGridCard(card: CollectionCard, formats: Formats, images: Boolean) {
    val env = LocalBlockEnv.current
    val p = card.presentation
    Column(
        Modifier
            .fillMaxWidth()
            .fillMaxHeight()
            .clip(RoundedCornerShape(LocalRadii.current.large))
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .testTag("collection.${card.id}")
            .openingItem(card),
    ) {
        if (images) {
            MediaImage(p.imageId?.takeIf { env.lookups.media[it] != null }, Modifier.fillMaxWidth().aspectRatio(4f / 3f))
        }
        Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 12.dp, bottom = if (p.link == null) 14.dp else 0.dp)) {
            CollectionTexts(card, formats, maxFields = 2, textLines = 3)
        }
        CollectionLink(p.link, Modifier.padding(horizontal = 4.dp).testTag("collection.${card.id}.link"))
    }
}

@Composable
private fun CollectionRow(card: CollectionCard, formats: Formats) {
    val env = LocalBlockEnv.current
    val p = card.presentation
    Row(Modifier.fillMaxWidth().testTag("collection.${card.id}").openingItem(card).padding(horizontal = gutter(), vertical = 12.dp), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
            CollectionTexts(card, formats, maxFields = 3, textLines = 2)
            CollectionLink(p.link, Modifier.padding(top = 2.dp).testTag("collection.${card.id}.link"), inset = true)
        }
        p.imageId?.takeIf { env.lookups.media[it] != null }?.let { image ->
            MediaImage(image, Modifier.padding(start = 14.dp).size(76.dp).clip(RoundedCornerShape(LocalRadii.current.medium)))
        }
    }
}

/**
 * A card that opens its item's screen: one TalkBack stop for what the card says, the link, a
 * button inside it, another.
 */
@Composable
private fun Modifier.openingItem(card: CollectionCard): Modifier {
    val env = LocalBlockEnv.current
    val destination = Destination.CollectionItem.of(card.feed, card.id) ?: return this
    return clickable(role = Role.Button) { env.onOpen(destination) }
}

/**
 * The title, subtitle, text and summary of a card as one TalkBack stop. The text is plain
 * (paragraphs on blank lines), joined into one run that [textLines] cut.
 */
@Composable
fun CollectionTexts(card: CollectionCard, formats: Formats, maxFields: Int, textLines: Int) {
    val p = card.presentation
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.semantics(mergeDescendants = true) {}) {
        if (p.title.isNotBlank()) {
            Text(
                p.title,
                style = MaterialTheme.typography.titleMedium,
                color = scheme.onSurface,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        p.subtitle?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        p.text?.let { text ->
            Text(
                CollectionValues.paragraphs(text).joinToString(" "),
                style = MaterialTheme.typography.bodyMedium,
                color = scheme.onSurfaceVariant,
                maxLines = textLines,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 6.dp),
            )
        }
        CollectionSummary(card, formats, maxFields)
    }
}

/** A few labelled values, then the yes/no fields that are true as small labels. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CollectionSummary(card: CollectionCard, formats: Formats, maxFields: Int, modifier: Modifier = Modifier) {
    val summary = remember(card, formats, maxFields) { CollectionValues.summary(card.presentation.fields, formats, card.names, maxFields) }
    if (summary.values.isEmpty() && summary.flags.isEmpty()) return
    val scheme = MaterialTheme.colorScheme
    Column(modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        summary.values.forEach { (label, value) ->
            Row {
                Text(label, style = MaterialTheme.typography.labelMedium, color = scheme.onSurfaceVariant, maxLines = 1)
                Spacer(Modifier.width(6.dp))
                Text(value, style = MaterialTheme.typography.labelMedium, color = scheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            }
        }
        if (summary.flags.isNotEmpty()) {
            FlowRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                summary.flags.forEach { Pill(it) }
            }
        }
    }
}

/** The `link` role: its host, opened in a Custom Tab like every web link. Nothing without one. */
@Composable
fun CollectionLink(url: String?, modifier: Modifier = Modifier, inset: Boolean = false) {
    if (url == null || !Links.isWeb(url)) return
    val env = LocalBlockEnv.current
    TextButton(
        onClick = { env.onOpen(Destination.Web(url)) },
        modifier = modifier,
        colors = BrandDefaults.textButtonColors(),
        contentPadding = if (inset) PaddingValues(horizontal = 0.dp, vertical = 8.dp) else PaddingValues(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Text(Links.host(url), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        Spacer(Modifier.width(4.dp))
        Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, Modifier.size(16.dp))
    }
}

/** One value of a field on an item's screen. */
sealed interface CollectionPart {
    data class Text(val text: String) : CollectionPart

    /** A value that opens something: a referenced item's screen, a web address. */
    data class Link(val text: String, val destination: Destination) : CollectionPart

    /** A referenced media item, drawn as a picture. */
    data class Image(val mediaId: String) : CollectionPart

    /** A yes/no value. */
    data class Flag(val value: Boolean) : CollectionPart
}

/** A field on an item's screen: its label and what of its value shows, in order. */
data class CollectionEntry(val name: String, val label: String, val parts: List<CollectionPart>)

/** A card's other values: labelled values, and the labels of yes/no fields that are true. */
data class CollectionSummaryValues(val values: List<Pair<String, String>>, val flags: List<String>)

/** Custom fields as text, in the content locale and the time zone times show in ([Formats]). */
object CollectionValues {
    /** At most this many flags on a card. */
    private const val MAX_FLAGS = 3

    /**
     * The first [max] fields that read as text (in the schema's order), and the labels of the
     * yes/no fields that are true. A field with nothing to show is skipped: a ref to an item the
     * app does not hold, a media ref, a yes/no field that is false.
     */
    fun summary(fields: List<CollectionField>, formats: Formats, names: Map<String, String>, max: Int): CollectionSummaryValues {
        val values = mutableListOf<Pair<String, String>>()
        val flags = mutableListOf<String>()
        for (f in fields) {
            val v = f.value
            if (v is CollectionFieldValue.Single && v.value is CollectionScalarValue.Boolean) {
                if ((v.value as CollectionScalarValue.Boolean).value && flags.size < MAX_FLAGS) flags += f.label
                continue
            }
            if (values.size >= max) continue
            text(v, formats, names)?.let { values += f.label to it }
        }
        return CollectionSummaryValues(values, flags)
    }

    /**
     * A field's value as text: a list's values joined by commas, credits as "Role: names" joined
     * by semicolons. Null when nothing of it shows.
     */
    fun text(value: CollectionFieldValue, formats: Formats, names: Map<String, String>): String? = when (value) {
        is CollectionFieldValue.Single -> text(value.value, formats, names)
        is CollectionFieldValue.Multiple -> value.items.mapNotNull { text(it, formats, names) }.joinToString(", ").ifEmpty { null }
        is CollectionFieldValue.Credits -> value.credits.joinToString("; ") { "${it.role}: ${it.names.joinToString(", ")}" }.ifEmpty { null }
    }

    /** One value as text; null for a media ref, a ref to an item the app does not hold, and a malformed date. */
    fun text(value: CollectionScalarValue, formats: Formats, names: Map<String, String>): String? = when (value) {
        is CollectionScalarValue.Text -> value.value
        is CollectionScalarValue.EnumValue -> value.value
        is CollectionScalarValue.Integer -> formats.number(value.value)
        is CollectionScalarValue.Number -> formats.number(value.value)
        is CollectionScalarValue.Boolean -> null
        is CollectionScalarValue.Date -> runCatching { formats.date(LocalDate.parse(value.value)) }.getOrNull()
        is CollectionScalarValue.DateTime -> runCatching { formats.dateTime(Instant.parse(value.value)) }.getOrNull()
        is CollectionScalarValue.Url -> Links.host(value.value)
        is CollectionScalarValue.Ref -> names[CollectionItems.refKey(value.target, value.id)]
    }

    /**
     * Every field of an item's screen, in the schema's order: a ref to an item the app holds
     * ([names]) links to its screen, a web address to the page, a media ref the app holds
     * ([hasMedia]) is a picture. A value with nothing to show is left out, and so is a field left
     * with none. Credits are one entry per role, labelled by the role, its names joined.
     */
    fun entries(fields: List<CollectionField>, formats: Formats, names: Map<String, String>, hasMedia: (String) -> Boolean = { true }): List<CollectionEntry> =
        fields.flatMap { f ->
            val values = when (val v = f.value) {
                is CollectionFieldValue.Single -> listOf(v.value)
                is CollectionFieldValue.Multiple -> v.items
                is CollectionFieldValue.Credits -> return@flatMap v.credits.map { c ->
                    CollectionEntry(f.name, c.role, listOf(CollectionPart.Text(c.names.joinToString(", "))))
                }
            }
            listOfNotNull(values.mapNotNull { part(it, formats, names, hasMedia) }.takeIf { it.isNotEmpty() }?.let { CollectionEntry(f.name, f.label, it) })
        }

    private fun part(value: CollectionScalarValue, formats: Formats, names: Map<String, String>, hasMedia: (String) -> Boolean): CollectionPart? = when (value) {
        is CollectionScalarValue.Boolean -> CollectionPart.Flag(value.value)
        is CollectionScalarValue.Url -> if (Links.isWeb(value.value)) CollectionPart.Link(Links.host(value.value), Destination.Web(value.value)) else CollectionPart.Text(value.value)
        is CollectionScalarValue.Ref -> when {
            value.target == "media" -> value.id.takeIf(hasMedia)?.let(CollectionPart::Image)
            else -> names[CollectionItems.refKey(value.target, value.id)]?.let { name ->
                destination(value.target, value.id)?.let { CollectionPart.Link(name, it) } ?: CollectionPart.Text(name)
            }
        }
        else -> text(value, formats, names)?.let(CollectionPart::Text)
    }

    /** The screen a ref opens: a participant's, place's, session's, activity's or custom item's. */
    fun destination(target: String, id: String): Destination? = when (target) {
        "participant" -> Destination.Participant(id)
        "place" -> Destination.Place(id)
        "session" -> Destination.Session(id)
        "activity" -> Destination.Activity(id)
        else -> Destination.CollectionItem.of(target, id)
    }

    /** A plain text's paragraphs: split on blank lines, trimmed, empty ones dropped. */
    fun paragraphs(text: String): List<String> =
        text.split(Regex("\\n\\s*\\n")).map { it.trim() }.filter { it.isNotEmpty() }
}
