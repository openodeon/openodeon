package com.openodeon.app.blocks

import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Button
import androidx.compose.runtime.LaunchedEffect
import com.openodeon.app.content.decodeEach
import com.openodeon.generated.SessionAvailability
import com.openodeon.generated.TicketTypeItem
import com.openodeon.app.tickets.TicketRules
import com.openodeon.app.tickets.LocalTicketActions
import com.openodeon.app.tickets.LocalTickets
import com.openodeon.app.tickets.sellsInTestMode
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openodeon.app.insights.LocalInsights
import com.openodeon.app.insights.partnerImpression
import com.openodeon.app.R
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Links
import com.openodeon.app.theme.LocalMotion
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.generated.ArticleUpsert
import com.openodeon.generated.FaqBlock
import com.openodeon.generated.FaqUpsert
import com.openodeon.generated.LinkKind
import com.openodeon.generated.NewsBlock
import com.openodeon.generated.PartnerUpsert
import com.openodeon.generated.SponsorsBlock
import com.openodeon.generated.TicketsBlock
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand
import androidx.compose.material.icons.rounded.ConfirmationNumber
import androidx.compose.ui.text.font.FontWeight

// ---------------------------------------------------------------- news@1

/** Articles a page shows at a time with `paginate`, as on the web. */
const val NEWS_PAGE_SIZE = 10

/**
 * `news@1`: the articles of the block's query. `list`: a row per article with its date and first
 * lines, the cover beside; `grid`: cards with the cover on top. `paginate` shows them a page at a
 * time with a button for more.
 */
@Composable
fun NewsBlockView(block: NewsBlock) {
    val env = LocalBlockEnv.current
    val all = rememberQuery(block.props.query, ItemTypes.articles) ?: return
    if (all.isEmpty()) return
    var shown by rememberSaveable(block.id) { mutableIntStateOf(NEWS_PAGE_SIZE) }
    val items = if (block.props.paginate == true) all.take(shown) else all
    val formats = remember(env) { Formats.of(env) }
    val spacing = LocalSpacing.current
    Column {
        BlockHeading(block.props.heading)
        if (block.variant == "grid") {
            TileGrid(items, minCell = 260.dp, minColumns = 1) { NewsCard(it, formats) }
        } else {
            items.forEachIndexed { i, a ->
                if (i > 0) HorizontalDivider(Modifier.padding(horizontal = gutter()), color = MaterialTheme.colorScheme.outlineVariant)
                NewsRow(a, formats)
            }
        }
        if (block.props.paginate == true && all.size > shown) {
            TextButton(onClick = { shown += NEWS_PAGE_SIZE }, colors = BrandDefaults.textButtonColors(), modifier = Modifier.padding(horizontal = gutter(), vertical = spacing.small)) {
                Text(stringResource(R.string.app_news_more))
            }
        }
    }
}

@Composable
private fun PinnedLabel(modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Rounded.PushPin, null, tint = LocalBrand.current.primaryText, modifier = Modifier.size(14.dp))
        Spacer(Modifier.width(4.dp))
        Text(stringResource(R.string.app_news_pinned), style = MaterialTheme.typography.labelMedium, color = LocalBrand.current.primaryText)
    }
}

@Composable
fun NewsRow(article: ArticleUpsert, formats: Formats) {
    val env = LocalBlockEnv.current
    val excerpt = remember(article.body) { article.body?.let { MarkdownParser.excerpt(it, 160) }.orEmpty() }
    Row(
        Modifier
            .fillMaxWidth()
            .testTag("article.${article.id}").clickable(role = Role.Button) { env.onOpen(Destination.Article(article.id)) }
            .padding(horizontal = gutter(), vertical = 12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Column(Modifier.weight(1f)) {
            if (article.pinned == true) PinnedLabel(Modifier.padding(bottom = 4.dp))
            Text(article.title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val date = formats.date(article.publishedAt ?: article.updatedAt)
            if (date.isNotEmpty()) Text(date, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 2.dp))
            if (excerpt.isNotEmpty()) {
                Text(excerpt, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp))
            }
        }
        if (article.coverId != null && env.lookups.media[article.coverId] != null) {
            MediaImage(article.coverId, Modifier.padding(start = 14.dp).size(76.dp).clip(RoundedCornerShape(LocalRadii.current.medium)), description = "")
        }
    }
}

@Composable
private fun NewsCard(article: ArticleUpsert, formats: Formats) {
    val env = LocalBlockEnv.current
    val excerpt = remember(article.body) { article.body?.let { MarkdownParser.excerpt(it, 200) }.orEmpty() }
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(LocalRadii.current.large))
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .testTag("article.${article.id}").clickable(role = Role.Button) { env.onOpen(Destination.Article(article.id)) },
    ) {
        if (article.coverId != null && env.lookups.media[article.coverId] != null) {
            MediaImage(article.coverId, Modifier.fillMaxWidth().aspectRatio(16f / 9f), description = "")
        }
        Column(Modifier.padding(LocalSpacing.current.card)) {
            if (article.pinned == true) PinnedLabel(Modifier.padding(bottom = 6.dp))
            Text(article.title, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onSurface, maxLines = 3, overflow = TextOverflow.Ellipsis)
            Text(formats.date(article.publishedAt ?: article.updatedAt), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
            if (excerpt.isNotEmpty()) {
                Text(excerpt, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 8.dp))
            }
        }
    }
}

// ---------------------------------------------------------------- faq@1

/**
 * `faq@1`: the questions of the block's query with their answers (markdown). `accordion`: each
 * answer opens under its question; `list`: every answer in view. `groupByTagKind` puts them under
 * a heading per tag, "Other" last.
 */
@Composable
fun FaqBlockView(block: FaqBlock) {
    val env = LocalBlockEnv.current
    val items = rememberQuery(block.props.query, ItemTypes.faqs) ?: return
    if (items.isEmpty()) return
    val other = stringResource(R.string.app_lineup_other)
    val groups = remember(items, block.props.groupByTagKind, env.lookups) {
        val kind = block.props.groupByTagKind ?: return@remember listOf(null to items)
        val tags = env.lookups.tags.values.filter { it.kind == kind }.sortedBy { it.position }
        val byTag = items.groupBy { f -> tags.firstOrNull { it.id in f.tagIds.orEmpty() }?.id }
        tags.mapNotNull { t -> byTag[t.id]?.let { t.name to it } } + listOfNotNull(byTag[null]?.let { other to it })
    }
    Column(verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.item)) {
        BlockHeading(block.props.heading, gap = false)
        groups.forEach { (heading, faqs) ->
            heading?.let { GroupHeading(it) }
            if (block.variant == "list") {
                Column(Modifier.padding(horizontal = gutter())) {
                    faqs.forEachIndexed { i, f ->
                        if (i > 0) HorizontalDivider(Modifier.padding(vertical = 14.dp), color = MaterialTheme.colorScheme.outlineVariant)
                        Text(f.question, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.semantics { heading() })
                        MarkdownText(f.answer, Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        FaqLinks(f)
                    }
                }
            } else {
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    faqs.forEach { FaqRow(it) }
                }
            }
        }
    }
}

@Composable
private fun FaqRow(item: FaqUpsert) {
    var open by rememberSaveable(item.id) { mutableStateOf(false) }
    val rotation by animateFloatAsState(if (open) 180f else 0f, label = "chevron")
    val spacing = LocalSpacing.current
    val state = stringResource(if (open) R.string.app_state_expanded else R.string.app_state_collapsed)
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(LocalRadii.current.medium)).background(MaterialTheme.colorScheme.surfaceContainerLow)) {
        Row(
            Modifier
                .fillMaxWidth()
                .testTag("faq.${item.id}")
                .clickable(role = Role.Button) { open = !open }
                .semantics { stateDescription = state }
                .padding(horizontal = spacing.card, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(item.question, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
            Icon(Icons.Rounded.ExpandMore, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.rotate(rotation))
        }
        val content: @Composable () -> Unit = {
            Column(Modifier.padding(start = spacing.card, end = spacing.card, bottom = spacing.card)) {
                MarkdownText(item.answer, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                FaqLinks(item)
            }
        }
        if (LocalMotion.current.enabled) AnimatedVisibility(open) { content() } else if (open) content()
    }
}

@Composable
private fun FaqLinks(item: FaqUpsert) {
    val env = LocalBlockEnv.current
    item.links.orEmpty().filter { Links.isWeb(it.url) }.forEach { link ->
        TextButton(onClick = { env.onOpen(Destination.Web(link.url)) }, colors = BrandDefaults.textButtonColors()) {
            Text(link.label?.takeIf { it.isNotBlank() } ?: Links.host(link.url))
            Spacer(Modifier.width(4.dp))
            Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, Modifier.size(16.dp))
        }
    }
}

// ---------------------------------------------------------------- sponsors@1

/** A partner's website: its first `website` link, else its first link. */
fun partnerWebsite(partner: PartnerUpsert): String? =
    (partner.links.orEmpty().firstOrNull { it.kind == LinkKind.Website } ?: partner.links.orEmpty().firstOrNull())?.url?.takeIf { Links.isWeb(it) }

/** "River Cola" to "RC": the stand-in for a missing logo where the name is shown next to it. */
fun initialsOf(name: String): String =
    name.split(' ', '-', '&').filter { it.isNotBlank() }.take(2).joinToString("") { it.first().uppercase() }.ifEmpty { "?" }

/**
 * `sponsors@1`: the partners of the block's query, as logos. `tiers`: under a heading per tag of
 * `tierKind`, the first tier largest, "Other partners" last; `strip`: one row of small logos. The
 * logo for dark backgrounds shows on a dark theme when the partner has one. A tap opens the
 * partner.
 */
@Composable
fun SponsorsBlockView(block: SponsorsBlock) {
    val env = LocalBlockEnv.current
    val insights = LocalInsights.current
    val partners = rememberQuery(block.props.query, ItemTypes.partners) ?: return
    if (partners.isEmpty()) return
    val other = stringResource(R.string.app_sponsors_other)
    val groups = remember(partners, block.props.tierKind, env.lookups, block.variant) {
        val kind = block.props.tierKind
        if (kind == null || block.variant == "strip") return@remember listOf<Pair<String?, List<PartnerUpsert>>>(null to partners)
        val tiers = env.lookups.tags.values.filter { it.kind == kind }.sortedBy { it.position }
        val byTier = partners.groupBy { p -> tiers.firstOrNull { it.id in p.tagIds.orEmpty() }?.id }
        if (byTier.keys == setOf(null)) return@remember listOf<Pair<String?, List<PartnerUpsert>>>(null to partners)
        tiers.mapNotNull { t -> byTier[t.id]?.let { t.name to it } } + listOfNotNull(byTier[null]?.let { other to it })
    }
    val open = { partner: PartnerUpsert ->
        insights?.click(partner.id)
        env.onOpen(Destination.Partner(partner.id))
    }
    Column(verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.item)) {
        BlockHeading(block.props.heading, gap = false)
        if (block.variant == "strip") {
            // One row of small tiles that scrolls sideways, as on iOS and in the preview.
            LazyRow(
                contentPadding = PaddingValues(horizontal = gutter()),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(partners, key = { it.id }) { partner ->
                    PartnerLogo(
                        partner,
                        Modifier
                            .size(width = 120.dp, height = 72.dp)
                            .clip(RoundedCornerShape(LocalRadii.current.medium))
                            .testTag("partner.${partner.id}")
                            .clickable(role = Role.Button) { open(partner) },
                    )
                }
            }
            return@Column
        }
        groups.forEachIndexed { index, (tier, members) ->
            tier?.let { GroupHeading(it) }
            val top = index == 0 && groups.size > 1
            TileGrid(members, minCell = if (top) 150.dp else 96.dp, minColumns = if (top) 2 else 3) { partner ->
                PartnerLogo(
                    partner,
                    Modifier
                        .fillMaxWidth()
                        .aspectRatio(if (top) 1.8f else 1.5f)
                        .clip(RoundedCornerShape(LocalRadii.current.medium))
                        .testTag("partner.${partner.id}")
                        .clickable(role = Role.Button) { open(partner) },
                )
            }
        }
    }
}

/**
 * A partner's logo fitted on a tile; without one (or offline, or in golden tests) its name. Either
 * counts the partner's impressions.
 */
@Composable
fun PartnerLogo(partner: PartnerUpsert, modifier: Modifier = Modifier, initials: Boolean = false) {
    val env = LocalBlockEnv.current
    val logo = partner.logoId?.takeIf { env.lookups.media[it] != null }
    Box(modifier.partnerImpression(partner.id).background(MaterialTheme.colorScheme.surfaceContainerLow).padding(12.dp), contentAlignment = Alignment.Center) {
        if (logo == null || !env.loadImages) {
            Text(
                if (initials) initialsOf(partner.name) else partner.name,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurface,
                textAlign = TextAlign.Center,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = if (initials) Modifier.clearAndSetSemantics { contentDescription = partner.name } else Modifier,
            )
        } else {
            MediaImage(logo, Modifier.fillMaxSize(), description = env.lookups.media[logo]?.alt?.ifBlank { null } ?: partner.name, contentScale = ContentScale.Fit)
        }
    }
}

// ---------------------------------------------------------------- tickets@1

/**
 * `tickets@1`: ticket types as cards (`cards`), one button (`button`), or the ticket shop
 * (`shop`), opened in a Custom Tab: the app has no web view. Prices are informative. A ticket
 * type's button leads to its own link, else the block's; one
 * coming soon or sold out shows that instead. A block with nothing to show renders nothing.
 */
@Composable
fun TicketsBlockView(block: TicketsBlock) {
    val env = LocalBlockEnv.current
    // The `sale` style while the event sells (`ticketsUrl`); without it, the style the block's
    // props draw (its items and link: none for a block made for `sale`).
    if (block.variant == "sale" && env.event?.ticketsUrl != null) {
        SaleTicketsView(block)
        return
    }
    val p = block.props
    val blockLink = rememberLink(p.link)?.let { it.copy(label = p.link?.label?.takeIf { l -> l.isNotBlank() } ?: stringResource(R.string.app_tickets_buy)) }
    val shop = p.shop?.trim()?.takeIf { block.variant == "shop" && it.startsWith("https://", ignoreCase = true) }
    val spacing = LocalSpacing.current
    val formats = remember(env) { Formats.of(env) }
    val insights = LocalInsights.current
    val openTickets = { d: Destination ->
        insights?.ticketClick()
        env.onOpen(d)
    }
    if (shop != null || block.variant == "button" || p.items.isEmpty()) {
        val link = shop?.let { com.openodeon.app.navigation.ResolvedLink(stringResource(R.string.app_tickets_shop), Destination.Web(it)) } ?: blockLink ?: return
        Column(verticalArrangement = Arrangement.spacedBy(spacing.item)) {
            BlockHeading(p.heading, gap = false)
            p.text?.takeIf { it.isNotBlank() }?.let { MarkdownText(it, Modifier.padding(horizontal = gutter())) }
            LinkButton(link, secondary = false, modifier = Modifier.padding(horizontal = gutter()).fillMaxWidth().then(if (shop != null) Modifier.testTag("tickets.shop.${block.id}") else Modifier)) { openTickets(it) }
        }
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(spacing.item)) {
        BlockHeading(p.heading, gap = false)
        p.text?.takeIf { it.isNotBlank() }?.let { MarkdownText(it, Modifier.padding(horizontal = gutter())) }
        Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(spacing.item)) {
            p.items.forEach { item ->
                val own = rememberLink(item.link)
                val link = (own ?: blockLink)?.let { it.copy(label = stringResource(R.string.app_tickets_buy)) }
                val highlight = item.highlight == true
                val scheme = MaterialTheme.colorScheme
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(LocalRadii.current.large))
                        .background(if (highlight) scheme.primaryContainer else scheme.surfaceContainerLow)
                        .padding(spacing.card),
                ) {
                    Row(verticalAlignment = Alignment.Top) {
                        Text(item.name.orEmpty(), style = MaterialTheme.typography.titleMedium, color = scheme.onSurface, modifier = Modifier.weight(1f))
                        item.price?.let { price ->
                            Text(
                                if (price == 0.0) stringResource(R.string.app_tickets_free) else formats.price(price, p.currency),
                                style = MaterialTheme.typography.titleMedium,
                                color = if (highlight) scheme.onPrimaryContainer else LocalBrand.current.primaryText,
                            )
                        }
                    }
                    item.priceNote?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant) }
                    item.description?.takeIf { it.isNotBlank() }?.let { MarkdownText(it, Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant) }
                    when (TicketRules.cardOffer(item.availability)) {
                        TicketRules.CardOffer.SoldOut -> Pill(stringResource(R.string.app_tickets_soldOut), Modifier.padding(top = 10.dp))
                        TicketRules.CardOffer.ComingSoon -> Pill(stringResource(R.string.app_tickets_comingSoon), Modifier.padding(top = 10.dp))
                        TicketRules.CardOffer.Nothing -> Unit
                        TicketRules.CardOffer.Buy -> link?.let {
                            if (highlight) LinkButton(it, secondary = false, modifier = Modifier.padding(top = 12.dp).fillMaxWidth()) { d -> openTickets(d) }
                            else OutlinedButton(onClick = { openTickets(it.destination) }, shape = LocalRadii.current.pill, modifier = Modifier.padding(top = 12.dp).fillMaxWidth()) {
                                Text(it.label)
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * `tickets@1`'s `sale` style (CONTRACT.md, In the apps): the heading and text, then a card to
 * choose per pass or day ticket the event sells ([TicketRules.saleOptions]: the `ticket-types`
 * feed's public `edition` and `days` admissions, not `requiresCode`, whose sale has not ended) with
 * its days, description, price in `ticketsCurrency` ("Free" for 0), and its state of the moment
 * from `/availability` (few left, in checkouts, sold out; from when, before its sale starts), the
 * last one read when offline. A tap chooses one, a − and + change how many
 * ([com.openodeon.app.ui.SaleTypeCard]); the choice is My tickets' (`passChoice`), and the screen
 * shows its bar ([com.openodeon.app.ui.PassSaleBar]), whose Continue opens the checkout holding it.
 * A day ticket whose days have all gone by is not offered. Nothing when no type is left. While the
 * install holds tickets still to use, one quiet line under the cards says how many and leads to My
 * tickets (`sale.owned`): what is sold and what is owned stay apart.
 */
@Composable
fun SaleTicketsView(block: TicketsBlock) {
    val env = LocalBlockEnv.current
    val tickets = LocalTickets.current
    val actions = LocalTicketActions.current
    val spacing = LocalSpacing.current
    val options = com.openodeon.app.ui.rememberPassOptions() ?: return
    // The states of the moment while the block shows: My tickets keeps an answer 20 seconds.
    LaunchedEffect(Unit) {
        while (true) {
            actions?.refreshAvailability()
            kotlinx.coroutines.delay(30_000)
        }
    }
    if (options.isEmpty()) return
    val choice = tickets?.passChoice.orEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(spacing.item)) {
        BlockHeading(block.props.heading, gap = false)
        block.props.text?.takeIf { it.isNotBlank() }?.let { MarkdownText(it, Modifier.padding(horizontal = gutter())) }
        Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(spacing.item)) {
            options.forEach { o ->
                com.openodeon.app.ui.SaleTypeCard(o, choice[o.id] ?: 0, { q -> actions?.choosePass(o.id, q) })
            }
            if (choice.isEmpty() && options.any { it.closed == null }) {
                Text(stringResource(R.string.app_sale_hint), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (env.event?.sellsInTestMode == true && choice.isEmpty()) com.openodeon.app.ui.TestModeNote()
            val owned = remember(tickets?.tickets, env) { com.openodeon.app.tickets.TicketRules.current(tickets?.tickets.orEmpty(), env.now()) }
            if (owned > 0) OwnedLine(owned)
        }
    }
}

/** "You have 2 tickets · View" under the `sale` block's cards, to My tickets (`sale.owned`). */
@Composable
private fun OwnedLine(count: Int) {
    val shell = com.openodeon.app.ui.LocalShell.current
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val style = MaterialTheme.typography.bodyMedium
    Row(
        Modifier
            .heightIn(min = 48.dp)
            .clickable(role = androidx.compose.ui.semantics.Role.Button) { shell?.navigator?.push(com.openodeon.app.navigation.Route.Tickets) }
            .testTag("sale.owned")
            .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(androidx.compose.material.icons.Icons.Rounded.ConfirmationNumber, null, tint = muted, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(6.dp))
        Text(androidx.compose.ui.res.pluralStringResource(R.plurals.app_sale_owned, count, count), style = style, color = muted)
        Text(" · ", style = style, color = muted, modifier = Modifier.clearAndSetSemantics {})
        Text(stringResource(R.string.app_sale_owned_view), style = style.copy(fontWeight = FontWeight.SemiBold), color = com.openodeon.app.theme.LocalBrand.current.primaryText)
    }
}
