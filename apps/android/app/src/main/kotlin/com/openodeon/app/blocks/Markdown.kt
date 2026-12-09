package com.openodeon.app.blocks

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.openodeon.app.navigation.Links
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalBrand

/**
 * The markdown the web renderer shows (CommonMark through micromark), as far as an app
 * screen needs it: paragraphs, `#` headings, `**bold**`, `*italic*`, `` `code` ``, links, `-` and
 * `1.` lists, `>` quotes and images from the media library (`![alt](media:<id>)`). Raw HTML is
 * text, as on the web. Links resolve like link targets ([Links.markdown]); one that leads nowhere
 * leaves its text.
 */
sealed interface MdBlock {
    data class Heading(val level: Int, val inlines: List<MdInline>) : MdBlock

    data class Paragraph(val inlines: List<MdInline>) : MdBlock

    data class Bullets(val ordered: Boolean, val items: List<List<MdInline>>) : MdBlock

    data class Quote(val inlines: List<MdInline>) : MdBlock

    data class Image(val mediaId: String?, val url: String?, val alt: String) : MdBlock
}

sealed interface MdInline {
    data class Text(val text: String, val bold: Boolean = false, val italic: Boolean = false, val code: Boolean = false) : MdInline

    data class Link(val text: String, val destination: String, val bold: Boolean = false, val italic: Boolean = false) : MdInline
}

object MarkdownParser {
    private val WHITESPACE = Regex("\\s+")
    private val ORDERED = Regex("^(\\d{1,9})[.)]\\s+(.*)$")
    private val IMAGE = Regex("^!\\[([^\\]]*)]\\(([^)\\s]+)(?:\\s+\"[^\"]*\")?\\)$")
    private val MEDIA = Regex("^media:([0-9a-fA-F-]{36})$")

    fun parse(markdown: String): List<MdBlock> {
        val out = mutableListOf<MdBlock>()
        val paragraph = mutableListOf<String>()
        val items = mutableListOf<String>()
        var ordered = false
        val quote = mutableListOf<String>()
        fun flushParagraph() {
            if (paragraph.isNotEmpty()) out += MdBlock.Paragraph(inlines(paragraph.joinToString(" ")))
            paragraph.clear()
        }
        fun flushList() {
            if (items.isNotEmpty()) out += MdBlock.Bullets(ordered, items.map(::inlines))
            items.clear()
        }
        fun flushQuote() {
            if (quote.isNotEmpty()) out += MdBlock.Quote(inlines(quote.joinToString(" ")))
            quote.clear()
        }
        fun flush() {
            flushParagraph()
            flushList()
            flushQuote()
        }
        for (raw in markdown.replace("\r\n", "\n").lines()) {
            val line = raw.trim()
            val orderedItem = ORDERED.matchEntire(line)
            val image = IMAGE.matchEntire(line)
            when {
                line.isEmpty() -> flush()
                line.startsWith("#") && line.trimStart('#').startsWith(" ") -> {
                    flush()
                    out += MdBlock.Heading(line.takeWhile { it == '#' }.length.coerceAtMost(6), inlines(line.trimStart('#').trim()))
                }
                image != null -> {
                    flush()
                    val dest = image.groupValues[2]
                    val media = MEDIA.matchEntire(dest)?.groupValues?.get(1)?.lowercase()
                    val url = dest.takeIf { media == null && it.startsWith("https://", ignoreCase = true) }
                    if (media != null || url != null) out += MdBlock.Image(media, url, image.groupValues[1])
                }
                line.startsWith(">") -> {
                    flushParagraph()
                    flushList()
                    quote += line.removePrefix(">").trim()
                }
                line.startsWith("- ") || line.startsWith("* ") || line.startsWith("+ ") -> {
                    flushParagraph()
                    flushQuote()
                    if (items.isNotEmpty() && ordered) flushList()
                    ordered = false
                    items += line.drop(2).trim()
                }
                orderedItem != null -> {
                    flushParagraph()
                    flushQuote()
                    if (items.isNotEmpty() && !ordered) flushList()
                    ordered = true
                    items += orderedItem.groupValues[2]
                }
                else -> {
                    if (items.isNotEmpty() && raw.startsWith("  ")) {
                        items[items.lastIndex] = items.last() + " " + line
                    } else {
                        flushList()
                        flushQuote()
                        paragraph += line
                    }
                }
            }
        }
        flush()
        return out
    }

    /** `**bold**`, `*italic*` / `_italic_`, `` `code` ``, `[text](destination)`; anything unmatched stays literal. */
    fun inlines(text: String): List<MdInline> {
        val out = mutableListOf<MdInline>()
        val buf = StringBuilder()
        var bold = false
        var italic = false
        var i = 0
        fun emit() {
            if (buf.isNotEmpty()) out += MdInline.Text(buf.toString(), bold, italic)
            buf.clear()
        }
        while (i < text.length) {
            val c = text[i]
            when {
                c == '\\' && i + 1 < text.length && text[i + 1] in "\\`*_[]()#+-.!>" -> {
                    buf.append(text[i + 1]); i += 2
                }
                c == '`' && text.indexOf('`', i + 1) > i -> {
                    emit()
                    val end = text.indexOf('`', i + 1)
                    out += MdInline.Text(text.substring(i + 1, end), bold, italic, code = true)
                    i = end + 1
                }
                (text.startsWith("**", i) || text.startsWith("__", i)) && (bold || text.indexOf(text.substring(i, i + 2), i + 2) > 0) -> {
                    emit(); bold = !bold; i += 2
                }
                (c == '*' || c == '_') && (italic || text.indexOf(c, i + 1) > 0) && !(c == '_' && i > 0 && text[i - 1].isLetterOrDigit()) -> {
                    emit(); italic = !italic; i += 1
                }
                c == '[' -> {
                    val close = text.indexOf("](", i)
                    val end = if (close > 0) text.indexOf(')', close) else -1
                    if (close > 0 && end > close) {
                        emit()
                        // The label's own emphasis (`[**370 Queen St W**](…)`) is the link's, not literal stars.
                        val label = inlines(text.substring(i + 1, close))
                        val texts = label.filterIsInstance<MdInline.Text>()
                        out += MdInline.Link(
                            label.joinToString("") { if (it is MdInline.Text) it.text else (it as MdInline.Link).text },
                            text.substring(close + 2, end).trim().substringBefore(' '),
                            bold || (texts.isNotEmpty() && texts.all { it.bold }),
                            italic || (texts.isNotEmpty() && texts.all { it.italic }),
                        )
                        i = end + 1
                    } else {
                        buf.append(c); i++
                    }
                }
                else -> {
                    buf.append(c); i++
                }
            }
        }
        emit()
        return out
    }

    /** The text as one line, for previews: links keep their text, markers go. */
    fun excerpt(markdown: String, max: Int = 240): String {
        val plain = parse(markdown).joinToString(" ") { b ->
            when (b) {
                is MdBlock.Heading -> plainOf(b.inlines)
                is MdBlock.Paragraph -> plainOf(b.inlines)
                is MdBlock.Quote -> plainOf(b.inlines)
                is MdBlock.Bullets -> b.items.joinToString(" ") { plainOf(it) }
                is MdBlock.Image -> ""
            }
        }.replace(WHITESPACE, " ").trim()
        if (plain.length <= max) return plain
        val cut = plain.take(max)
        val space = cut.lastIndexOf(' ')
        return (if (space > max * 0.6) cut.take(space) else cut).trimEnd() + "…"
    }

    private fun plainOf(inlines: List<MdInline>) = inlines.joinToString("") {
        when (it) {
            is MdInline.Text -> it.text
            is MdInline.Link -> it.text
        }
    }
}

@Composable
fun MarkdownText(
    markdown: String,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
    color: Color = MaterialTheme.colorScheme.onSurface,
    textAlign: TextAlign? = null,
) {
    val env = LocalBlockEnv.current
    val blocks = remember(markdown) { MarkdownParser.parse(markdown) }
    val linkColor = LocalBrand.current.primaryText
    val pageUrls = env.event?.pageUrls
    val open: (String) -> Unit = { dest -> Links.markdown(dest, pageUrls)?.let(env.onOpen) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        blocks.forEachIndexed { index, b ->
            when (b) {
                is MdBlock.Heading -> Text(
                    annotate(b.inlines, linkColor, open, pageUrls),
                    style = if (b.level <= 2) MaterialTheme.typography.titleLarge else MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onBackground,
                    textAlign = textAlign,
                    modifier = Modifier.padding(top = if (index == 0) 0.dp else 6.dp).semantics { heading() },
                )
                is MdBlock.Paragraph -> Text(annotate(b.inlines, linkColor, open, pageUrls), style = style, color = color, textAlign = textAlign)
                is MdBlock.Quote -> Row {
                    Box(Modifier.padding(end = 12.dp).size(width = 3.dp, height = 24.dp).background(linkColor))
                    Text(annotate(b.inlines, linkColor, open, pageUrls), style = style.copy(fontStyle = FontStyle.Italic), color = color)
                }
                is MdBlock.Bullets -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    b.items.forEachIndexed { n, item ->
                        Row {
                            if (b.ordered) {
                                Text("${n + 1}.", style = style, color = linkColor, modifier = Modifier.widthIn(min = 22.dp).padding(end = 8.dp))
                            } else {
                                Box(Modifier.padding(top = 9.dp, end = 12.dp, start = 2.dp).size(6.dp).clip(CircleShape).background(linkColor))
                            }
                            Text(annotate(item, linkColor, open, pageUrls), style = style, color = color)
                        }
                    }
                }
                is MdBlock.Image -> {
                    val shape = RoundedCornerShape(LocalRadii.current.medium)
                    // An address of the event's own media goes through its sized variant too.
                    val mediaId = b.mediaId ?: b.url?.let { u -> env.lookups.media.values.firstOrNull { it.url == u }?.id }
                    if (mediaId != null) {
                        val item = env.lookups.media[mediaId]
                        if (item != null) {
                            val ratio = item.aspectRatio ?: 1.5f
                            MediaImage(mediaId, Modifier.fillMaxWidth().widthRatioCapped(ratio, 480.dp).clip(shape), description = b.alt.ifBlank { null }, fullScreen = true)
                        }
                    } else {
                        RemoteImage(b.url, b.alt, Modifier.fillMaxWidth().widthRatioCapped(1.5f, 480.dp).clip(shape), viewer = b.url?.let { url -> { listOf(ViewerPicture(url, description = b.alt)) to 0 } })
                    }
                }
            }
        }
    }
}

private fun annotate(inlines: List<MdInline>, linkColor: Color, open: (String) -> Unit, pageUrls: Map<String, String>?): AnnotatedString = buildAnnotatedString {
    for (i in inlines) {
        when (i) {
            is MdInline.Text -> withStyle(
                SpanStyle(
                    fontWeight = if (i.bold) FontWeight.Bold else null,
                    fontStyle = if (i.italic) FontStyle.Italic else null,
                    fontFamily = if (i.code) FontFamily.Monospace else null,
                ),
            ) { append(i.text) }
            is MdInline.Link -> {
                val span = SpanStyle(fontWeight = if (i.bold) FontWeight.Bold else null, fontStyle = if (i.italic) FontStyle.Italic else null)
                if (Links.markdown(i.destination, pageUrls) == null) {
                    withStyle(span) { append(i.text) }
                } else {
                    withLink(
                        LinkAnnotation.Clickable(
                            i.destination,
                            TextLinkStyles(SpanStyle(color = linkColor, fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline)),
                        ) { open(i.destination) },
                    ) { withStyle(span) { append(i.text) } }
                }
            }
        }
    }
}
