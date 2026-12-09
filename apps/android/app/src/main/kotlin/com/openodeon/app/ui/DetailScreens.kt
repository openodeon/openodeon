package com.openodeon.app.ui

import com.openodeon.app.blocks.aspectRatio
import com.openodeon.app.tickets.testSessions
import com.openodeon.app.tickets.LocalTickets
import com.openodeon.app.tickets.LocalTicketActions
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ConfirmationNumber
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Directions
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.Label
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.Map
import androidx.compose.material.icons.rounded.MeetingRoom
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.SearchOff
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.openodeon.app.insights.CountShown
import com.openodeon.app.insights.LocalInsights
import com.openodeon.app.R
import com.openodeon.app.blocks.SessionStatus
import com.openodeon.app.blocks.StatusPill
import com.openodeon.app.blocks.CollectionEntry
import com.openodeon.app.blocks.CollectionPart
import com.openodeon.app.blocks.CollectionValues
import com.openodeon.app.blocks.EmptyState
import com.openodeon.app.blocks.FavoriteKeys
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.LinkLogo
import com.openodeon.app.blocks.LinkLogos
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.MarkdownParser
import com.openodeon.app.blocks.MarkdownText
import com.openodeon.app.blocks.MediaImage
import com.openodeon.app.blocks.PartnerLogo
import com.openodeon.app.blocks.PeopleList
import com.openodeon.app.blocks.PromoView
import com.openodeon.app.blocks.Pill
import com.openodeon.app.blocks.SessionRow
import com.openodeon.app.blocks.ActivityList
import com.openodeon.app.blocks.ActivityModel
import com.openodeon.app.blocks.SessionModel
import com.openodeon.app.blocks.activitiesName
import com.openodeon.app.blocks.cancelled
import com.openodeon.app.blocks.postponed
import com.openodeon.app.blocks.sessionStatus
import com.openodeon.app.blocks.gutter
import com.openodeon.app.blocks.placeKindLabel
import com.openodeon.app.blocks.rememberItems
import com.openodeon.app.blocks.rememberQuery
import com.openodeon.app.blocks.rememberRead
import com.openodeon.app.blocks.widthRatioCapped
import com.openodeon.app.content.CollectionItems
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.Destination
import com.openodeon.app.tickets.TicketRules
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.navigation.Links
import com.openodeon.app.promos.PromoScope
import com.openodeon.app.promos.PromoSlots
import com.openodeon.app.promos.shownPromo
import com.openodeon.core.PromoDetailSlot
import com.openodeon.generated.LinkKind
import com.openodeon.generated.SessionAvailability
import com.openodeon.generated.SessionUpsert
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.generated.StatKind
import com.openodeon.app.theme.LocalMotion
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.generated.DataQuery
import com.openodeon.generated.DataQueryFilter
import com.openodeon.generated.Link
import com.openodeon.generated.PromoItem
import com.openodeon.generated.PromoSlot
import com.openodeon.generated.QuerySort
import com.openodeon.generated.QuerySource
import java.util.Optional
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.brandTint

/** A place's or an activity's sessions by start, filtered by the core's query. */
internal fun sessionsOf(placeId: String? = null, activityId: String? = null) =
    DataQuery(source = QuerySource.Sessions, filter = DataQueryFilter(placeId = placeId, activityId = activityId), sort = QuerySort.Start)

private val allSessions = DataQuery(source = QuerySource.Sessions, sort = QuerySort.Start)

/**
 * A participant's sessions in the edition of [LocalBlockEnv], by start: those that name them and
 * those of the activities they take part in ([SessionModel.participantIds]).
 */
@Composable
private fun rememberParticipantSessions(participantId: String): List<SessionUpsert> {
    val env = LocalBlockEnv.current
    val all = rememberQuery(allSessions, ItemTypes.sessions).orEmpty()
    return remember(all, env.lookups, participantId) { all.filter { participantId in SessionModel.participantIds(it, env.lookups.activities) } }
}

/**
 * A detail page: back in a bar whose title shows once the page's own title has scrolled away, and
 * Share at the bar's end when the item has something to send ([share]). With [photo], the page
 * opens on a full-width picture with its title over it ([DetailPhoto], its first item) that
 * reaches the top of the screen: the bar over it is clear, its content white on a shade of the
 * picture, and it takes its background and the title together once the picture has gone under it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DetailScaffold(title: String, bottom: PaddingValues, photo: Boolean = false, share: String? = null, content: LazyListScope.() -> Unit) {
    val shell = LocalShell.current
    val actions: @Composable () -> Unit = {
        if (share != null && shell != null) {
            IconButton(onClick = { shell.share(share) }, modifier = Modifier.testTag("detail.share")) { Icon(Icons.Rounded.Share, contentDescription = stringResource(R.string.app_share)) }
        }
    }
    val scheme = MaterialTheme.colorScheme
    val listState = rememberLazyListState()
    if (photo) {
        var barHeight by remember { mutableIntStateOf(0) }
        val collapsed by remember {
            derivedStateOf {
                val info = listState.layoutInfo
                val first = info.visibleItemsInfo.firstOrNull { it.index == 0 }
                if (first == null) info.totalItemsCount > 0 else first.offset + first.size <= barHeight
            }
        }
        StatusBarIcons(light = !collapsed)
        val fade = tween<Color>(LocalMotion.current.ms(200))
        val container by animateColorAsState(if (collapsed) scheme.surfaceContainer else scheme.surfaceContainer.copy(alpha = 0f), fade, label = "bar")
        val barContent by animateColorAsState(if (collapsed) scheme.onSurface else Color.White, fade, label = "barContent")
        val shade by animateFloatAsState(if (collapsed) 0f else BAR_SHADE, tween(LocalMotion.current.ms(200)), label = "barShade")
        Box(Modifier.fillMaxSize().background(scheme.background)) {
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = bottom.calculateBottomPadding() + 32.dp),
                verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.blockGap),
                content = content,
            )
            TopAppBar(
                title = { if (collapsed) Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { BackButton { shell?.navigator?.pop() } },
                actions = { actions() },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = container, navigationIconContentColor = barContent, titleContentColor = barContent, actionIconContentColor = barContent),
                modifier = Modifier.onSizeChanged { barHeight = it.height }.barShade(shade),
            )
        }
        return
    }
    val scrolled by remember { derivedStateOf { listState.firstVisibleItemIndex > 0 } }
    StatusBarIcons(light = false)
    Scaffold(
        containerColor = scheme.background,
        contentWindowInsets = WindowInsets(0),
        topBar = {
            TopAppBar(
                title = { if (scrolled) Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { BackButton { shell?.navigator?.pop() } },
                actions = { actions() },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = if (scrolled) scheme.surfaceContainer else scheme.background),
            )
        },
    ) { inner ->
        LazyColumn(
            state = listState,
            contentPadding = PaddingValues(top = inner.calculateTopPadding(), bottom = bottom.calculateBottomPadding() + 32.dp),
            verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.blockGap),
            content = content,
        )
    }
}

/**
 * The picture a detail page opens on ([DetailScaffold]'s `photo`), an item of its own: the
 * screen's width, from the top of the screen, [ratio] wide for its height up to [maxHeight]. The
 * page's [title] is at its bottom, white on a shade of the picture ([PHOTO_SCRIM] black behind
 * every line, eased in over 72 dp above them), under [eyebrow], what kind of thing the item is.
 */
@Composable
private fun DetailPhoto(mediaId: String, ratio: Float, maxHeight: Dp, title: String, eyebrow: String? = null, struck: Boolean = false) {
    val scheme = MaterialTheme.colorScheme
    Box(Modifier.fillMaxWidth().widthRatioCapped(ratio, maxHeight)) {
        MediaImage(mediaId, Modifier.fillMaxSize(), description = "")
        Column(
            Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .drawBehind {
                    val fade = 72.dp.toPx().coerceAtMost(size.height)
                    val at = fade / size.height
                    drawRect(Brush.verticalGradient(0f to Color.Transparent, at * 0.5f to Color.Black.copy(alpha = PHOTO_SCRIM * 0.45f), at to Color.Black.copy(alpha = PHOTO_SCRIM), 1f to Color.Black.copy(alpha = PHOTO_SCRIM + 0.1f)))
                }
                .padding(horizontal = gutter())
                .padding(top = 72.dp, bottom = 18.dp),
        ) {
            eyebrow?.takeIf { it.isNotBlank() }?.let {
                Pill(it, container = scheme.primary, content = scheme.onPrimary)
                Spacer(Modifier.height(8.dp))
            }
            Text(
                title,
                style = MaterialTheme.typography.headlineMedium,
                color = Color.White,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
                textDecoration = if (struck) TextDecoration.LineThrough else null,
                modifier = Modifier.testTag("detail.title").semantics { heading() },
            )
        }
    }
}

/** The black behind a title on a detail page's picture: white on it is 6.7:1 over a white picture. */
private const val PHOTO_SCRIM = 0.64f

@Composable
private fun Loading(bottom: PaddingValues) {
    DetailScaffold("", bottom) {
        item { Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = BrandDefaults.progress) } }
    }
}

/** An item that is no longer in its feed (unpublished, deleted). */
@Composable
fun NotFound(bottom: PaddingValues) {
    DetailScaffold("", bottom) {
        item { EmptyState(Icons.Rounded.SearchOff, stringResource(R.string.app_not_found), null, Modifier.padding(top = 24.dp)) }
    }
}

/**
 * The screen of the item [id] of [feed] in the edition that holds it ([InItemEdition]), with the
 * promo of its [slot] when that is the snapshot's edition ([PromoScope]).
 */
@Composable
fun ItemScreen(feed: String, id: String, slot: PromoDetailSlot, bottom: PaddingValues, content: @Composable () -> Unit) {
    InItemEdition(feed, id, bottom) {
        PromoScope(PromoSlots.detail(slot, id), content)
    }
}

/**
 * [content] in the edition that holds the item [id] of [feed]: the snapshot's, else the latest
 * other edition the snapshot lists that has it ([ContentSource.locate]), whose items, zone and
 * festival days the screen then reads. An item no edition holds is drawn in the snapshot's, where
 * its screen says it is not found.
 */
@Composable
fun InItemEdition(feed: String, id: String, bottom: PaddingValues, content: @Composable () -> Unit) {
    val env = LocalBlockEnv.current
    // Nothing else is listed: every item is the snapshot's edition's.
    if (env.editions.isEmpty() || env.shown != null) return content()
    val located = rememberRead(feed, id) { source -> Optional.ofNullable(source.locate(feed, id)) } ?: return Loading(bottom)
    val scoped = located.orElse(null)?.edition?.let(env::inEdition) ?: env
    if (scoped === env) content() else CompositionLocalProvider(LocalBlockEnv provides scoped, content = content)
}

/**
 * What a tap on [session]'s row does on an item's screen: opens the screen the session leads to
 * ([Destination.opening]), or nothing when that is the screen of [shownParticipant], already drawn,
 * or when the session names nothing but its label.
 */
private fun opens(session: SessionUpsert, env: BlockEnv, shownParticipant: String? = null): ((SessionUpsert) -> Unit)? {
    val to = Destination.opening(session) ?: return null
    return if (to == shownParticipant?.let(Destination::Participant)) null else { _ -> env.onOpen(to) }
}

/**
 * A participant's, a place's or an activity's sessions in each other edition the app holds, after
 * its own: the snapshot's first, then the listed ones, the latest first, each under its edition's
 * name and in its zone. An edition without a session of it shows nothing. On the screen of the
 * activity [about], each says what it presents it with.
 */
@Composable
private fun OtherEditionSessions(showPlace: Boolean, shownParticipant: String? = null, about: String? = null, sessions: @Composable () -> List<SessionUpsert>) {
    val env = LocalBlockEnv.current
    env.otherEditions.forEach { other ->
        CompositionLocalProvider(LocalBlockEnv provides other) {
            val theirs = sessions()
            if (theirs.isNotEmpty()) {
                Column(Modifier.padding(horizontal = gutter()).padding(top = LocalSpacing.current.blockGap), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SectionTitle(other.event?.editionName ?: stringResource(R.string.app_person_sessions))
                    theirs.forEach { s -> SessionRow(s, opens(s, other, shownParticipant), showPlace = showPlace, showDay = true, about = about, countTimes = about == null) }
                }
            }
        }
    }
}

/** Participants under a heading per role ([ActivityModel.participantGroups]), those without one under "With". */
@Composable
private fun RoleGroups(groups: List<Pair<String?, List<String>>>) {
    val env = LocalBlockEnv.current
    val with = stringResource(R.string.app_session_with)
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        groups.forEach { (role, ids) ->
            Column {
                Box(Modifier.padding(horizontal = gutter())) { SectionTitle(role ?: with) }
                PeopleList(ids.mapNotNull { env.lookups.participants[it] })
            }
        }
    }
}

@Composable
fun SectionTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onBackground, modifier = Modifier.padding(bottom = 10.dp).semantics { heading() })
}

@Composable
private fun PageTitle(text: String, struck: Boolean = false) {
    Text(
        text,
        style = MaterialTheme.typography.headlineMedium,
        color = MaterialTheme.colorScheme.onBackground.copy(alpha = if (struck) 0.6f else 1f),
        textDecoration = if (struck) TextDecoration.LineThrough else null,
        modifier = Modifier.testTag("detail.title").semantics { heading() },
    )
}

@Composable
private fun InfoRow(icon: ImageVector, title: String, subtitle: String?, actionIcon: ImageVector? = null, actionLabel: String? = null, onClick: (() -> Unit)? = null) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.medium)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClickLabel = actionLabel, onClick = onClick) else Modifier)
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(40.dp).clip(MaterialTheme.shapes.medium).background(brandTint(LocalBrand.current.primaryIcon)), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(22.dp))
        }
        Column(Modifier.padding(start = 14.dp).weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurface)
            subtitle?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        if (actionIcon != null) Icon(actionIcon, actionLabel, tint = LocalBrand.current.primaryIcon, modifier = Modifier.padding(start = 8.dp))
    }
}

/** What Share sends for an item: [text], then its app link when [links] has an address for one. */
private fun shareWithLink(links: LinkConfig, text: String, destination: Destination): String =
    listOfNotNull(text, AppLinks.webUri(links, destination)).joinToString("\n")

/**
 * An item's actions under its title: the favorite ([itemId]) across the whole width, then what
 * else the item offers ([extra]: calendar, directions, a website) as buttons in a row that wraps.
 * Share is in the bar ([DetailScaffold]).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Actions(itemId: String?, extra: (@Composable () -> Unit)? = null) {
    val env = LocalBlockEnv.current
    Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (itemId != null) {
            val fav = env.isFavorite(itemId)
            FilledTonalButton(onClick = { env.onToggleFavorite(itemId) }, shape = LocalRadii.current.pill, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("detail.favorite")) {
                Icon(if (fav) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder, null, Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(stringResource(if (fav) R.string.app_favorite_remove else R.string.app_favorite_add))
            }
        }
        if (extra != null) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) { extra() }
        }
    }
}

/**
 * An item's links (website, tickets, social), each opening in a Custom Tab; [onTap] runs first. A
 * link starts with the logo of its site.
 */
private fun LazyListScope.linksSection(links: List<Link>?, title: String, onTap: () -> Unit = {}) {
    val web = links.orEmpty().filter { Links.isWeb(it.url) }
    if (web.isEmpty()) return
    item("links") {
        val env = LocalBlockEnv.current
        Column(Modifier.padding(horizontal = gutter())) {
            SectionTitle(title)
            web.forEach { link ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(MaterialTheme.shapes.medium)
                        .clickable(role = Role.Button) {
                            onTap()
                            env.onOpen(Destination.Web(link.url))
                        }
                        .padding(vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (LinkLogos.url(env.logoDevToken, link.url, dark = false) != null) {
                        LinkLogo(link.url) { Icon(Icons.Rounded.Link, null, tint = LocalBrand.current.primaryText, modifier = Modifier.size(20.dp)) }
                        Spacer(Modifier.width(12.dp))
                    }
                    Text(link.label?.takeIf { it.isNotBlank() } ?: Links.host(link.url), style = MaterialTheme.typography.bodyLarge, color = LocalBrand.current.primaryText, modifier = Modifier.weight(1f))
                    Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, tint = LocalBrand.current.primaryText, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

/**
 * The promo of an item's screen ([PromoSlots.DETAIL]): under the title block and its actions,
 * before the description, so it is seen on the first screen while what the page is about stays
 * at the top; the same place on a session's, a participant's and a place's screen. Nothing,
 * and no gap, without one.
 */
private fun LazyListScope.promoItem(promo: PromoItem?, slot: PromoSlot) {
    promo ?: return
    item("promo") { PromoView(promo, slot, Modifier.padding(horizontal = gutter())) }
}

// ---------------------------------------------------------------- session

/**
 * A session: its first activity's picture, title, type and facts (else its own derived title and
 * picture); this session's slot (time, doors, place, label, admission, minimum age: its own, else
 * the highest of its activities'), its state, the ticket button, then the first activity's
 * description, every activity it presents (each opening its screen), its participants (headliners,
 * then support), and the other sessions of its first activity, each with its heart.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SessionDetail(id: String, bottom: PaddingValues) {
    val env = LocalBlockEnv.current
    val shell = LocalShell.current
    val items = rememberItems("sessions", listOf(id), ItemTypes.sessions) ?: return Loading(bottom)
    val session = items.firstOrNull() ?: return NotFound(bottom)
    // Reached by its id alone (a link, a notification) while its participant's screen stands for
    // it: that screen is the one drawn.
    val standIn = Destination.standIn(session)?.takeIf { it in env.lookups.participants }
    if (standIn != null) {
        CountShown { view(StatKind.Participant, standIn) }
        return ItemScreen("participants", standIn, PromoDetailSlot.PARTICIPANT, bottom) { ParticipantDetail(standIn, bottom) }
    }
    CountShown { view(StatKind.Session, id) }
    val formats = remember(env) { Formats.of(env) }
    val scheme = MaterialTheme.colorScheme
    val place = session.placeId?.let { env.lookups.places[it] }
    val category = session.categoryId?.let { env.lookups.categories[it] }
    val activities = remember(session, env.lookups) { SessionModel.activities(session, env.lookups) }
    val first = activities.firstOrNull()
    val type = first?.let { SessionModel.type(it, env.lookups) }
    val support = remember(session) { SessionModel.support(session).toSet() }
    val people = session.participants.orEmpty().mapNotNull { env.lookups.participants[it.participantId] }.sortedBy { it.id in support }
    // Naming nobody itself, the session has its first activity's participants, under their roles.
    val roleGroups = if (session.participants.isNullOrEmpty() && first != null) remember(first, env.lookups) { ActivityModel.participantGroups(first, env.lookups) } else emptyList()
    val otherTimes = if (first != null) rememberQuery(remember(first.id) { sessionsOf(activityId = first.id) }, ItemTypes.sessions).orEmpty().filter { it.id != session.id } else emptyList()
    val title = first?.title?.takeIf { it.isNotBlank() } ?: session.title
    val label = session.label?.trim()?.takeIf { it.isNotEmpty() && it != title }
    val age = SessionModel.minimumAge(session, env.lookups)
    val facts = first?.let { listOfNotNull(type?.name?.takeIf { n -> n.isNotBlank() }) + ActivityModel.facts(it, env.lookups, formats, age = null) }.orEmpty()
    val day = formats.sessionDay(session.startsAt, session.day)
    val start = formats.parse(session.startsAt)
    val linksTitle = stringResource(R.string.app_detail_links)
    val supportLabel = stringResource(R.string.app_session_support)
    val promo = shownPromo(PromoSlots.DETAIL)
    val photo = session.imageId?.takeIf { env.lookups.media[it] != null }
    val status = session.sessionStatus
    val tickets = session.links.orEmpty().firstOrNull { it.kind == LinkKind.Tickets && Links.isWeb(it.url) }
    val price = sessionPrice(session, formats, stringResource(R.string.app_tickets_free))
    // A session that sells natively is coming soon before its `onSaleAt`, which the app computes.
    val comingSoon = session.availability == SessionAvailability.ComingSoon ||
        (session.sellsNatively == true && formats.parse(session.onSaleAt)?.isAfter(env.now()) == true)
    val sale = if (comingSoon) {
        formats.date(session.onSaleAt).takeIf { it.isNotEmpty() }?.let { stringResource(R.string.app_session_onSale, it) } ?: stringResource(R.string.app_session_comingSoon)
    } else {
        null
    }
    val ticketsState = LocalTickets.current
    val ticketButton = when (TicketRules.sessionSale(session, env.event?.ticketsUrl, ticketsState?.availability, env.now(), env.event?.testSessions().orEmpty())) {
        TicketRules.SessionSale.None -> false
        TicketRules.SessionSale.External -> !session.cancelled && (tickets != null || session.availability == SessionAvailability.SoldOut)
        is TicketRules.SessionSale.Buy, is TicketRules.SessionSale.ComingSoon -> true
    }
    val held = ticketsState?.tickets.orEmpty().any { it.sessionKey == session.id }
    val booking = rememberSessionBooking(session.id)
    val shareText = listOfNotNull(title, day?.let(formats::shortDay), formats.range(session.startsAt, session.endsAt).ifEmpty { null }, place?.name).joinToString(" · ")
    DetailScaffold(title, bottom, photo = photo != null, share = shareWithLink(env.links, shareText, Destination.Session(session.id))) {
        // Its picture, when it has one, as a participant's screen has theirs.
        photo?.let { item("photo") { DetailPhoto(it, 1.5f, 360.dp, title, struck = session.cancelled) } }
        item("title") {
            Column(Modifier.padding(horizontal = gutter())) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    category?.let { Pill(it.name, container = ThemeEngine.parseColor(it.color, scheme.secondaryContainer).copy(alpha = 0.22f), content = scheme.onSurface) }
                    // Sold out is said by the ticket button.
                    if (status != null && status != SessionStatus.SoldOut) {
                        StatusPill(status)
                    }
                    if (!session.cancelled && !session.postponed && formats.isOn(session.startsAt, session.endsAt, env.now())) {
                        Pill(stringResource(R.string.app_schedule_live), container = scheme.primary, content = scheme.onPrimary)
                    }
                    age?.let { a ->
                        Pill(stringResource(R.string.app_session_minimumAge, formats.number(a.toLong())), container = scheme.surfaceContainerHigh, content = scheme.onSurface)
                    }
                }
                if (photo == null) {
                    Spacer(Modifier.height(8.dp))
                    PageTitle(title, struck = session.cancelled)
                }
                if (facts.isNotEmpty()) {
                    Text(facts.joinToString(" · "), style = MaterialTheme.typography.titleMedium, color = scheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
                }
                Spacer(Modifier.height(16.dp))
                if (day != null) {
                    InfoRow(Icons.Rounded.Schedule, formats.dayLabel(day), formats.range(session.startsAt, session.endsAt).ifEmpty { stringResource(R.string.app_schedule_timeTba) })
                }
                formats.time(session.doorsAt).takeIf { it.isNotEmpty() }?.let { doors ->
                    InfoRow(Icons.Rounded.MeetingRoom, stringResource(R.string.app_session_doors, doors), null)
                }
                place?.let { p ->
                    InfoRow(Icons.Rounded.Place, p.name, p.description?.let { MarkdownParser.excerpt(it, 100) }, actionLabel = p.name) { env.onOpen(Destination.Place(p.id)) }
                }
                label?.let { InfoRow(Icons.Rounded.Label, it, null) }
                (price ?: sale)?.let { InfoRow(Icons.Rounded.ConfirmationNumber, it, if (price != null) sale else null) }
            }
        }
        // The ticket button: the checkout for a session that sells natively, else its tickets link,
        // "Sold out" in its place, nothing once cancelled.
        if (ticketButton) item("tickets") { SessionTicketButton(session, tickets?.url) }
        // The tickets this phone holds for it, and booking it with a pass.
        if (held) item("my-tickets") { SessionTickets(session.id) }
        booking?.takeIf { it.shown }?.let { b ->
            item("booking") { PassBookingView(b.options, b.offline, b.busy, b.refused, onBook = b::book, onCancel = b::cancel) }
        }
        item("actions") {
            val calendar: (@Composable () -> Unit)? = if (start != null && shell != null && !session.cancelled) {
                {
                    OutlinedButton(onClick = { shell.addToCalendar(title, start, formats.parse(session.endsAt), place?.name) }, shape = LocalRadii.current.pill) {
                        Icon(Icons.Rounded.Event, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.app_session_add_calendar))
                    }
                }
            } else {
                null
            }
            Actions(FavoriteKeys.session(session.id), calendar)
        }
        promoItem(promo, PromoSlot.Session)
        first?.description?.takeIf { it.isNotBlank() }?.let { d -> item("description") { MarkdownText(d, Modifier.padding(horizontal = gutter())) } }
        // What it presents, each leading to its screen: under a heading when there are several.
        if (activities.isNotEmpty()) {
            item("activities") {
                Column {
                    if (activities.size > 1) Box(Modifier.padding(horizontal = gutter())) { SectionTitle(activitiesName()) }
                    ActivityList(activities)
                }
            }
        }
        if (people.isNotEmpty()) {
            item("people") {
                Column {
                    Box(Modifier.padding(horizontal = gutter())) { SectionTitle(stringResource(R.string.app_session_with)) }
                    PeopleList(people, subtitle = { pid -> supportLabel.takeIf { pid in support } })
                }
            }
        }
        if (roleGroups.isNotEmpty()) item("people") { RoleGroups(roleGroups) }
        if (otherTimes.isNotEmpty()) {
            item("other-times") {
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SectionTitle(stringResource(R.string.app_session_otherTimes))
                    otherTimes.forEach { s -> SessionRow(s, opens(s, env), showDay = true, about = first?.id, countTimes = false) }
                }
            }
        }
        linksSection(session.links, linksTitle)
    }
}

/** "Free", "€25", "€25 – €35", "Free – €9" from 0; null without a price. */
private fun sessionPrice(s: SessionUpsert, formats: Formats, free: String): String? {
    val low = s.priceMin ?: return null
    val high = s.priceMax
    val from = if (low == 0.0) free else formats.price(low, s.currency)
    return if (high == null || high == low) from else "$from – ${formats.price(high, s.currency)}"
}

// ---------------------------------------------------------------- participant

@Composable
fun ParticipantDetail(id: String, bottom: PaddingValues) {
    val env = LocalBlockEnv.current
    val person = env.lookups.participants[id] ?: rememberItems("participants", listOf(id), ItemTypes.participants)?.firstOrNull()
    val theirs = rememberParticipantSessions(id)
    val activities = remember(id, env.lookups) { ActivityModel.of(id, env.lookups) }
    if (person == null) {
        if (env.lookups.participants.isEmpty()) Loading(bottom) else NotFound(bottom)
        return
    }
    val linksTitle = stringResource(R.string.app_detail_links)
    val promo = shownPromo(PromoSlots.DETAIL)
    val photo = person.imageId?.takeIf { env.lookups.media[it] != null }
    val group = person.memberOfId?.let { env.lookups.participants[it] }
    DetailScaffold(person.name, bottom, photo = photo != null, share = shareWithLink(env.links, person.name, Destination.Participant(person.id))) {
        photo?.let { item("photo") { DetailPhoto(it, 1.2f, 420.dp, person.name) } }
        if (photo == null || group != null) item("header") {
            Column(Modifier.padding(horizontal = gutter())) {
                if (photo == null) PageTitle(person.name)
                group?.let { of ->
                    Text(
                        of.name,
                        style = MaterialTheme.typography.titleMedium,
                        color = LocalBrand.current.primaryText,
                        modifier = Modifier.padding(top = 4.dp).clickable(role = Role.Button) { env.onOpen(Destination.Participant(of.id)) },
                    )
                }
            }
        }
        item("actions") { Actions(FavoriteKeys.participant(person.id)) }
        promoItem(promo, PromoSlot.Participant)
        person.bio?.takeIf { it.isNotBlank() }?.let { bio ->
            item("bio") {
                Column(Modifier.padding(horizontal = gutter())) {
                    SectionTitle(stringResource(R.string.app_person_about))
                    MarkdownText(bio)
                }
            }
        }
        // The activities they take part in, each with their roles in it.
        if (activities.isNotEmpty()) {
            item("activities") {
                val formats = remember(env) { Formats.of(env) }
                val roles = activities.associate { (a, r) -> a.id to r }
                Column {
                    Box(Modifier.padding(horizontal = gutter())) { SectionTitle(activitiesName()) }
                    ActivityList(activities.map { it.first }) { a ->
                        (roles[a.id].orEmpty() + listOfNotNull(ActivityModel.summary(a, SessionModel.type(a, env.lookups), formats))).joinToString(" · ").ifEmpty { null }
                    }
                }
            }
        }
        if (theirs.isNotEmpty()) {
            item("sessions") {
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    // In another edition than the snapshot's, the heading says which.
                    SectionTitle(env.otherEditionName ?: stringResource(R.string.app_person_sessions))
                    theirs.forEach { s -> SessionRow(s, opens(s, env, id), showDay = true) }
                }
            }
        }
        if (env.otherEditions.isNotEmpty()) item("sessions-elsewhere") { OtherEditionSessions(showPlace = true, shownParticipant = id) { rememberParticipantSessions(id) } }
        linksSection(person.links, linksTitle)
    }
}

// ---------------------------------------------------------------- activity

/**
 * An activity: its picture, its type's name, its title and facts (length, minimum age, tags), its
 * description, its type's fields ([ActivityModel.fields], credits as one row per role), its
 * participants with their roles, and its sessions under its type's name for them, each saying what
 * else it presents and with its heart; then its sessions of each other edition the app holds.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ActivityDetail(id: String, bottom: PaddingValues) {
    val env = LocalBlockEnv.current
    val held = env.lookups.activities[id]
    val read = if (held == null) rememberItems("activities", listOf(id), ItemTypes.activities) else null
    val activity = held ?: read?.firstOrNull()
    val theirs = rememberQuery(remember(id) { sessionsOf(activityId = id) }, ItemTypes.sessions).orEmpty()
    if (activity == null) {
        if (read == null && held == null) Loading(bottom) else NotFound(bottom)
        return
    }
    val formats = remember(env) { Formats.of(env) }
    val scheme = MaterialTheme.colorScheme
    val type = SessionModel.type(activity, env.lookups)
    val ageLabel = LocalContext.current.resources.let { res -> { a: Int -> res.getString(R.string.app_session_minimumAge, formats.number(a.toLong())) } }
    val facts = ActivityModel.facts(activity, env.lookups, formats, ageLabel)
    val fields = remember(activity, type) { ActivityModel.fields(activity, type) }
    val names = rememberRead(id, fields) { content -> CollectionItems.names(content, CollectionItems.refs(fields).toSet()) } ?: emptyMap()
    val entries = remember(fields, names, formats, env.lookups) { CollectionValues.entries(fields, formats, names) { env.lookups.media[it] != null } }
    val people = remember(activity, env.lookups) { ActivityModel.participantGroups(activity, env.lookups) }
    val linksTitle = stringResource(R.string.app_detail_links)
    val sessionsTitle = type?.sessionsName?.takeIf { it.isNotBlank() } ?: stringResource(R.string.app_activity_sessions)
    val promo = shownPromo(PromoSlots.DETAIL)
    val photo = activity.imageId?.takeIf { env.lookups.media[it] != null }
    val typeName = type?.name?.takeIf { it.isNotBlank() }
    DetailScaffold(activity.title, bottom, photo = photo != null, share = shareWithLink(env.links, activity.title, Destination.Activity(activity.id))) {
        photo?.let { item("photo") { DetailPhoto(it, 1.5f, 360.dp, activity.title, eyebrow = typeName) } }
        if (photo == null || facts.isNotEmpty()) item("header") {
            Column(Modifier.padding(horizontal = gutter())) {
                if (photo == null) {
                    typeName?.let {
                        Pill(it)
                        Spacer(Modifier.height(8.dp))
                    }
                    PageTitle(activity.title)
                }
                if (facts.isNotEmpty()) {
                    Text(facts.joinToString(" · "), style = MaterialTheme.typography.titleMedium, color = scheme.onSurfaceVariant, modifier = Modifier.padding(top = if (photo == null) 4.dp else 0.dp))
                }
            }
        }
        item("actions") { Actions(FavoriteKeys.activity(activity.id)) }
        promoItem(promo, PromoSlot.Activity)
        activity.description?.takeIf { it.isNotBlank() }?.let { d -> item("description") { MarkdownText(d, Modifier.padding(horizontal = gutter())) } }
        if (entries.isNotEmpty()) {
            item("fields") {
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    entries.forEach { CollectionEntryRow(it) }
                }
            }
        }
        if (people.isNotEmpty()) item("people") { RoleGroups(people) }
        if (theirs.isNotEmpty()) {
            item("sessions") {
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    // In another edition than the snapshot's, the heading says which.
                    SectionTitle(env.otherEditionName ?: sessionsTitle)
                    theirs.forEach { s -> SessionRow(s, opens(s, env), showDay = true, about = id, countTimes = false) }
                }
            }
        }
        if (env.otherEditions.isNotEmpty()) item("sessions-elsewhere") { OtherEditionSessions(showPlace = true, about = id) { rememberQuery(sessionsOf(activityId = id), ItemTypes.sessions).orEmpty() } }
        linksSection(activity.links, linksTitle)
    }
}

// ---------------------------------------------------------------- place

@Composable
fun PlaceDetail(id: String, bottom: PaddingValues) {
    val env = LocalBlockEnv.current
    val place = env.lookups.places[id] ?: rememberItems("places", listOf(id), ItemTypes.places)?.firstOrNull()
    val here = rememberQuery(remember(id) { sessionsOf(placeId = id) }, ItemTypes.sessions).orEmpty()
    if (place == null) {
        if (env.lookups.places.isEmpty()) Loading(bottom) else NotFound(bottom)
        return
    }
    val parent = place.parentId?.let { env.lookups.places[it] }
    val linksTitle = stringResource(R.string.app_detail_links)
    // "See on map" when the edition's map draws the place (a feature stands for it, or its point).
    val map = com.openodeon.app.map.rememberMapData(null)
    val onMap = map?.takeIf { it.map != null }?.features?.items?.firstOrNull { it.targetEntity == "place" && it.targetId == id }
    val promo = shownPromo(PromoSlots.DETAIL)
    val photo = place.imageId?.takeIf { env.lookups.media[it] != null }
    val lat = place.latitude
    val lng = place.longitude
    DetailScaffold(place.name, bottom, photo = photo != null, share = shareWithLink(env.links, place.name, Destination.Place(place.id))) {
        photo?.let { item("photo") { DetailPhoto(it, 1.5f, 360.dp, place.name, eyebrow = placeKindLabel(place.kind)) } }
        if (photo == null || parent != null) item("header") {
            Column(Modifier.padding(horizontal = gutter())) {
                if (photo == null) {
                    Pill(placeKindLabel(place.kind))
                    Spacer(Modifier.height(8.dp))
                    PageTitle(place.name)
                }
                parent?.let {
                    InfoRow(Icons.Rounded.Place, it.name, null, actionLabel = it.name) { env.onOpen(Destination.Place(it.id)) }
                }
            }
        }
        if ((lat != null && lng != null) || onMap != null) item("actions") {
            Actions(null) {
                if (lat != null && lng != null) {
                    FilledTonalButton(onClick = { env.onOpen(Destination.Map(lat, lng, place.name)) }, shape = LocalRadii.current.pill) {
                        Icon(Icons.Rounded.Directions, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.app_session_directions))
                    }
                }
                if (onMap != null) {
                    OutlinedButton(onClick = { env.onOpen(Destination.EventMap(map.mapId, onMap.id)) }, shape = LocalRadii.current.pill, modifier = Modifier.testTag("place.seeOnMap")) {
                        Icon(Icons.Rounded.Map, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.app_map_seeOnMap))
                    }
                }
            }
        }
        promoItem(promo, PromoSlot.Place)
        place.description?.takeIf { it.isNotBlank() }?.let { d -> item("description") { MarkdownText(d, Modifier.padding(horizontal = gutter())) } }
        place.floorPlanId?.let { plan ->
            val ratio = (env.lookups.media[plan] ?: return@let).aspectRatio ?: 1.5f
            item("plan") {
                MediaImage(plan, Modifier.padding(horizontal = gutter()).fillMaxWidth().widthRatioCapped(ratio, 480.dp).clip(RoundedCornerShape(LocalRadii.current.medium)), contentScale = ContentScale.Fit, fullScreen = true)
            }
        }
        if (here.isNotEmpty()) {
            item("sessions") {
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SectionTitle(env.otherEditionName ?: stringResource(R.string.app_place_sessions))
                    here.forEach { s -> SessionRow(s, opens(s, env), showPlace = false, showDay = true) }
                }
            }
        }
        if (env.otherEditions.isNotEmpty()) item("sessions-elsewhere") { OtherEditionSessions(showPlace = false) { rememberQuery(sessionsOf(placeId = id), ItemTypes.sessions).orEmpty() } }
        linksSection(place.links, linksTitle)
    }
}

// ---------------------------------------------------------------- article

@Composable
fun ArticleDetail(id: String, bottom: PaddingValues) {
    val env = LocalBlockEnv.current
    val items = rememberItems("articles", listOf(id), ItemTypes.articles) ?: return Loading(bottom)
    val article = items.firstOrNull() ?: return NotFound(bottom)
    val formats = remember(env) { Formats.of(env) }
    val linksTitle = stringResource(R.string.app_detail_links)
    DetailScaffold(article.title, bottom) {
        if (article.coverId != null && env.lookups.media[article.coverId] != null) {
            item("cover") {
                MediaImage(article.coverId, Modifier.padding(horizontal = gutter()).fillMaxWidth().widthRatioCapped(16f / 9f, 360.dp).clip(RoundedCornerShape(LocalRadii.current.large)), description = "", fullScreen = true)
            }
        }
        item("title") {
            Column(Modifier.padding(horizontal = gutter())) {
                PageTitle(article.title)
                Text(formats.date(article.publishedAt ?: article.updatedAt), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp))
            }
        }
        article.body?.takeIf { it.isNotBlank() }?.let { b -> item("body") { MarkdownText(b, Modifier.padding(horizontal = gutter())) } }
        linksSection(article.links, linksTitle)
    }
}

// ---------------------------------------------------------------- partner

@Composable
fun PartnerDetail(id: String, bottom: PaddingValues) {
    val env = LocalBlockEnv.current
    val insights = LocalInsights.current
    val items = rememberItems("partners", listOf(id), ItemTypes.partners) ?: return Loading(bottom)
    val partner = items.firstOrNull() ?: return NotFound(bottom)
    val website = com.openodeon.app.blocks.partnerWebsite(partner)
    val tiers = partner.tagIds.orEmpty().mapNotNull { env.lookups.tags[it]?.name }
    val linksTitle = stringResource(R.string.app_detail_links)
    DetailScaffold(partner.name, bottom, share = website?.let { "${partner.name} $it" } ?: partner.name) {
        item("logo") {
            PartnerLogo(
                partner,
                Modifier.padding(horizontal = gutter()).fillMaxWidth().widthRatioCapped(2f, 220.dp).clip(RoundedCornerShape(LocalRadii.current.large)),
            )
        }
        item("title") {
            Column(Modifier.padding(horizontal = gutter())) {
                tiers.firstOrNull()?.let {
                    Pill(it)
                    Spacer(Modifier.height(8.dp))
                }
                PageTitle(partner.name)
            }
        }
        if (website != null) item("actions") {
            Actions(null) {
                FilledTonalButton(onClick = {
                    insights?.click(partner.id)
                    env.onOpen(Destination.Web(website))
                }, shape = LocalRadii.current.pill) {
                    Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(stringResource(R.string.app_sponsor_website))
                }
            }
        }
        linksSection(partner.links?.filter { it.url != website }, linksTitle) { insights?.click(partner.id) }
    }
}

// ---------------------------------------------------------------- custom item

/**
 * An item of the custom collection [key], as the core presents it under the collection's
 * schema: picture, title (the collection's name when the item has none), subtitle, text as
 * paragraphs, its link, and every field as a labelled list in the schema's order. A ref opens the
 * item it names when the app holds it; a media ref is a picture. "See on map" when a feature of the
 * edition's map stands for the item.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CollectionItemDetail(key: String, id: String, bottom: PaddingValues) {
    val env = LocalBlockEnv.current
    val data = rememberRead(key, id) { content -> Optional.ofNullable(CollectionItems.item(content, key, id)) } ?: return Loading(bottom)
    val item = data.orElse(null) ?: return NotFound(bottom)
    val p = item.card.presentation
    val formats = remember(env) { Formats.of(env) }
    val entries = remember(item, formats, env.lookups) { CollectionValues.entries(p.fields, formats, item.card.names) { env.lookups.media[it] != null } }
    val feed = item.card.feed
    val map = com.openodeon.app.map.rememberMapData(null)
    val onMap = map?.takeIf { it.map != null }?.features?.items?.firstOrNull { it.targetEntity == feed && it.targetId == id }
    val link = p.link?.takeIf { Links.isWeb(it) }
    val scheme = MaterialTheme.colorScheme
    val photo = p.imageId?.takeIf { env.lookups.media[it] != null }
    // The collection names the kind of item, as a place's kind does; not twice for an item titled by it.
    val kind = item.collectionName?.takeIf { p.title.isNotBlank() }
    DetailScaffold(item.title, bottom, photo = photo != null, share = shareWithLink(env.links, item.title, Destination.CollectionItem(key, id))) {
        photo?.let { item("photo") { DetailPhoto(it, 1.5f, 360.dp, item.title, eyebrow = kind) } }
        if (photo == null || p.subtitle != null) item("header") {
            Column(Modifier.padding(horizontal = gutter())) {
                if (photo == null) {
                    kind?.let {
                        Pill(it)
                        Spacer(Modifier.height(8.dp))
                    }
                    PageTitle(item.title)
                }
                p.subtitle?.let { Text(it, style = MaterialTheme.typography.titleMedium, color = scheme.onSurfaceVariant, modifier = Modifier.padding(top = if (photo == null) 4.dp else 0.dp)) }
            }
        }
        if (link != null || onMap != null) item("actions") {
            Actions(null) {
                if (link != null) {
                    FilledTonalButton(onClick = { env.onOpen(Destination.Web(link)) }, shape = LocalRadii.current.pill, modifier = Modifier.testTag("collection.link")) {
                        Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(Links.host(link), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (onMap != null) {
                    OutlinedButton(onClick = { env.onOpen(Destination.EventMap(map.mapId, onMap.id)) }, shape = LocalRadii.current.pill, modifier = Modifier.testTag("item.seeOnMap")) {
                        Icon(Icons.Rounded.Map, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.app_map_seeOnMap))
                    }
                }
            }
        }
        p.text?.let { CollectionValues.paragraphs(it) }?.takeIf { it.isNotEmpty() }?.let { paragraphs ->
            item("text") {
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    paragraphs.forEach { Text(it, style = MaterialTheme.typography.bodyLarge, color = scheme.onSurface) }
                }
            }
        }
        if (entries.isNotEmpty()) {
            item("fields") {
                Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    entries.forEach { CollectionEntryRow(it) }
                }
            }
        }
    }
}

/**
 * A field of a custom item: its label over its values, one TalkBack stop unless a value opens
 * something (each of those is a stop of its own). A yes/no value is a check or a cross, which
 * TalkBack reads as checked or not.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CollectionEntryRow(entry: CollectionEntry) {
    val env = LocalBlockEnv.current
    val scheme = MaterialTheme.colorScheme
    val flag = entry.parts.singleOrNull() as? CollectionPart.Flag
    Column(
        Modifier.fillMaxWidth().testTag("collection.field.${entry.name}").semantics(mergeDescendants = true) {
            if (flag != null) toggleableState = if (flag.value) ToggleableState.On else ToggleableState.Off
        },
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(entry.label, style = MaterialTheme.typography.labelLarge, color = scheme.onSurfaceVariant)
        val texts = entry.parts.filterIsInstance<CollectionPart.Text>()
        if (texts.isNotEmpty()) Text(texts.joinToString(", ") { it.text }, style = MaterialTheme.typography.bodyLarge, color = scheme.onSurface)
        entry.parts.filterIsInstance<CollectionPart.Link>().forEach { l ->
            Row(
                Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small).clickable(role = Role.Button) { env.onOpen(l.destination) }.padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(l.text, style = MaterialTheme.typography.bodyLarge, color = LocalBrand.current.primaryText, modifier = Modifier.weight(1f, fill = false))
                if (l.destination is Destination.Web) {
                    Spacer(Modifier.width(6.dp))
                    Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, tint = LocalBrand.current.primaryText, modifier = Modifier.size(16.dp))
                }
            }
        }
        if (flag != null) {
            Icon(if (flag.value) Icons.Rounded.Check else Icons.Rounded.Close, null, tint = if (flag.value) LocalBrand.current.primaryIcon else scheme.onSurfaceVariant, modifier = Modifier.size(22.dp))
        }
        val images = entry.parts.filterIsInstance<CollectionPart.Image>()
        if (images.isNotEmpty()) {
            FlowRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val gallery = images.map { it.mediaId }
                images.forEach { MediaImage(it.mediaId, Modifier.size(112.dp).clip(RoundedCornerShape(LocalRadii.current.medium)), fullScreen = true, gallery = gallery) }
            }
        }
    }
}
