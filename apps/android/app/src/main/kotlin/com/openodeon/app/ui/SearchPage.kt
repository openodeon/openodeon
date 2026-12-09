package com.openodeon.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Category
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.LocalActivity
import androidx.compose.material.icons.rounded.Group
import androidx.compose.material.icons.rounded.Handshake
import androidx.compose.material.icons.rounded.Newspaper
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.QuestionAnswer
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.SearchOff
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openodeon.app.blocks.PromoRow
import com.openodeon.app.blocks.SearchClearButton
import com.openodeon.app.promos.PromoScope
import com.openodeon.app.promos.PromoSlots
import com.openodeon.app.promos.screenPromos
import com.openodeon.core.PromoListSlot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import com.openodeon.app.insights.partnerImpression
import com.openodeon.app.R
import com.openodeon.app.blocks.EmptyState
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.GroupHeading
import com.openodeon.app.blocks.IconDisc
import com.openodeon.app.blocks.LineupModel
import com.openodeon.app.blocks.SessionModel
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.MarkdownParser
import com.openodeon.app.blocks.MediaImage
import com.openodeon.app.blocks.gutter
import com.openodeon.app.content.CollectionItems
import com.openodeon.app.content.ContentSource
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeEach
import com.openodeon.app.navigation.Destination
import com.openodeon.app.sync.Feeds
import com.openodeon.app.theme.LocalRadii
import com.openodeon.core.SearchHit
import com.openodeon.generated.DataQuery
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.PlaceUpsert
import com.openodeon.generated.QuerySort
import com.openodeon.generated.QuerySource
import com.openodeon.generated.SessionUpsert
import com.openodeon.generated.TagUpsert
import com.openodeon.generated.ActivityTypeUpsert
import com.openodeon.app.blocks.ActivityModel
import com.openodeon.app.blocks.activitiesName
import java.time.Instant
import com.openodeon.app.theme.branded

/**
 * One search result as the page shows it: [imageId] the picture its row leads with ([logo]: drawn
 * whole, a partner's logo), [subtitle] the line under the title.
 */
data class SearchResult(
    val collection: String,
    val id: String,
    val title: String,
    val subtitle: String?,
    val imageId: String? = null,
    val logo: Boolean = false,
)

/**
 * A group of results: a built-in kind ([title] null, named by the interface) or a custom
 * collection (`collection:<key>`, named by [title]).
 */
data class SearchSection(val collection: String, val title: String?, val results: List<SearchResult>)

object SearchModel {
    /** The feeds search shows, in this order; custom collections come after them. */
    val ORDER = listOf("participants", "activities", "sessions", "places", "articles", "faqs", "partners")

    /**
     * The custom items among [hits] (`collection:<key>`) as rows: the presented title
     * (the collection's name for an item without one), subtitle and picture. With each
     * collection's name from the `collections` feed, by feed. Reads the store.
     */
    fun custom(content: ContentSource, hits: List<SearchHit>): Pair<List<SearchResult>, Map<String, String>> {
        val results = mutableListOf<SearchResult>()
        val names = mutableMapOf<String, String>()
        hits.filter { it.collection.startsWith(Feeds.CUSTOM_PREFIX) }.groupBy { it.collection }.forEach { (feed, group) ->
            val items = group.mapNotNull { runCatching { OpenodeonJson.parseToJsonElement(it.item) }.getOrNull() }
            val collectionIds = items.mapNotNull { (it as? JsonObject)?.get("collectionId")?.jsonPrimitive?.contentOrNull }
            val name = CollectionItems.definitions(content, collectionIds).values.firstOrNull()?.name?.takeIf { it.isNotBlank() }
            if (name != null) names[feed] = name
            CollectionItems.present(content, feed, items).forEach { card ->
                val p = card.presentation
                results += SearchResult(feed, card.id, p.title.ifBlank { name.orEmpty() }, p.subtitle, p.imageId)
            }
        }
        return results to names
    }

    /**
     * The results by section: the built-in kinds in [ORDER], then each custom collection, by its
     * name ([names], else its key) and then its key. Empty sections are left out.
     */
    fun sections(results: List<SearchResult>, names: Map<String, String>): List<SearchSection> {
        val builtIn = ORDER.map { c -> SearchSection(c, null, results.filter { it.collection == c }) }
        val custom = results.map { it.collection }.filter { it.startsWith(Feeds.CUSTOM_PREFIX) }.distinct()
            .map { feed -> feed to (names[feed] ?: feed.removePrefix(Feeds.CUSTOM_PREFIX)) }
            .sortedWith(compareBy<Pair<String, String>> { (_, title) -> title.lowercase() }.thenBy { (feed, _) -> feed })
            .map { (feed, title) -> SearchSection(feed, title, results.filter { it.collection == feed }) }
        return (builtIn + custom).filter { it.results.isNotEmpty() }
    }

    /** What the lines under the titles are made of. */
    class Lines(
        val formats: Formats,
        val now: Instant,
        val places: Map<String, PlaceUpsert> = emptyMap(),
        val tags: Map<String, TagUpsert> = emptyMap(),
        /** The activity types, by id: an activity's line names its type. */
        val activityTypes: Map<String, ActivityTypeUpsert> = emptyMap(),
        /** Each participant's sessions, by start (read only when participants are among the hits). */
        val sessionsOf: Map<String, List<SessionUpsert>> = emptyMap(),
    )

    private fun <T> decode(serializer: KSerializer<T>, json: String): T? = runCatching { OpenodeonJson.decodeFromString(serializer, json) }.getOrNull()

    /**
     * The rows the rest of the app shows: a session's day, start and place; an activity's type and
     * length, else its description; a participant's next
     * performance (as the lineup's rows), else their tags; an article's date; a place's tags,
     * else its description; a question's answer.
     */
    fun result(hit: SearchHit, lines: Lines): SearchResult? {
        val f = lines.formats
        fun tagNames(ids: List<String>?) = ids.orEmpty().mapNotNull { lines.tags[it] }.sortedBy { it.position }.joinToString(" · ") { it.name }.ifEmpty { null }
        fun excerpt(text: String?, limit: Int = 100) = text?.let { MarkdownParser.excerpt(it, limit) }?.ifBlank { null }
        return when (hit.collection) {
            "sessions" -> decode(ItemTypes.sessions, hit.item)?.let { s ->
                val line = listOfNotNull(
                    f.sessionDay(s.startsAt, s.day)?.let(f::weekdayDay),
                    f.time(s.startsAt).ifEmpty { null },
                    s.placeId?.let { lines.places[it]?.name },
                ).joinToString(" · ").ifEmpty { null }
                SearchResult(hit.collection, s.id, s.title, line, s.imageId)
            }
            "activities" -> decode(ItemTypes.activities, hit.item)?.let { a ->
                val line = ActivityModel.summary(a, a.activityTypeId?.let { lines.activityTypes[it] }, f)
                SearchResult(hit.collection, a.id, a.title, line ?: excerpt(a.description), a.imageId)
            }
            "participants" -> decode(ItemTypes.participants, hit.item)?.let { p ->
                val line = LineupModel.performanceLabel(lines.sessionsOf[p.id].orEmpty(), lines.now, f) { lines.places[it]?.name }
                SearchResult(hit.collection, p.id, p.name, line ?: tagNames(p.tagIds) ?: excerpt(p.bio), p.imageId)
            }
            "places" -> decode(ItemTypes.places, hit.item)?.let { p ->
                SearchResult(hit.collection, p.id, p.name, tagNames(p.tagIds) ?: excerpt(p.description), p.imageId)
            }
            "articles" -> decode(ItemTypes.articles, hit.item)?.let { a ->
                SearchResult(hit.collection, a.id, a.title, f.date(a.publishedAt ?: a.updatedAt).ifEmpty { null } ?: excerpt(a.body), a.coverId)
            }
            "partners" -> decode(ItemTypes.partners, hit.item)?.let { p ->
                SearchResult(hit.collection, p.id, p.name, tagNames(p.tagIds), p.logoId, logo = true)
            }
            "faqs" -> decode(ItemTypes.faqs, hit.item)?.let { q ->
                SearchResult(hit.collection, q.id, q.question, excerpt(q.answer, 160))
            }
            else -> null
        }
    }


    fun destination(r: SearchResult): Destination? = when (r.collection) {
        "sessions" -> Destination.Session(r.id)
        "activities" -> Destination.Activity(r.id)
        "participants" -> Destination.Participant(r.id)
        "places" -> Destination.Place(r.id)
        "articles" -> Destination.Article(r.id)
        "partners" -> Destination.Partner(r.id)
        else -> Destination.CollectionItem.of(r.collection, r.id)
    }
}

/**
 * Search over the store (FTS5): every word must match and the last is a prefix, so
 * results come as the attendee types; the field is focused when the page opens. Results group
 * by kind, then by custom collection under its name, each row with its picture and the line the
 * rest of the app shows; a question shows its answer in place.
 */
@Composable
fun SearchPage(bottom: PaddingValues) {
    PromoScope(PromoSlots.search) { SearchContent(bottom) }
}

/**
 * The promo of the `search` slot sits above the start message and the no-results message, and
 * above a section's heading once results come (the first one above the first heading). The seed
 * is the screen's, so the promo above the message is the one above the first section.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SearchContent(bottom: PaddingValues) {
    val env = LocalBlockEnv.current
    val shell = LocalShell.current
    var text by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<List<SearchSection>?>(null) }
    var expanded by rememberSaveable { mutableStateOf<String?>(null) }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) { focus.requestFocus() }
    val formats = remember(env) { Formats.of(env) }
    // Every session, read once on the first search that finds a participant.
    val sessions = remember(env.content) {
        lazy { SessionModel.byParticipant(env.content.query(DataQuery(source = QuerySource.Sessions, sort = QuerySort.Start), env.now()).decodeEach(ItemTypes.sessions), env.lookups.activities) }
    }
    LaunchedEffect(text, env.content, formats) {
        val q = text.trim()
        if (q.isEmpty()) {
            results = null
            return@LaunchedEffect
        }
        delay(120)
        results = withContext(Dispatchers.IO) {
            val hits = env.content.search(q, 10)
            val lines = SearchModel.Lines(
                formats = formats,
                now = env.now(),
                places = env.lookups.places,
                tags = env.lookups.tags,
                activityTypes = env.lookups.activityTypes,
                sessionsOf = if (hits.any { it.collection == "participants" }) sessions.value else emptyMap(),
            )
            val (custom, names) = SearchModel.custom(env.content, hits)
            SearchModel.sections(hits.mapNotNull { SearchModel.result(it, lines) } + custom, names)
        }
    }
    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0),
        topBar = {
            TopAppBar(
                navigationIcon = { BackButton { shell?.navigator?.pop() } },
                title = {
                    TextField(
                        value = text,
                        onValueChange = { text = it },
                        placeholder = { Text(stringResource(R.string.app_search_placeholder), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
                        trailingIcon = { SearchClearButton(text) { text = "" } },
                        colors = TextFieldDefaults.colors(
                            focusedContainerColor = Color.Transparent,
                            unfocusedContainerColor = Color.Transparent,
                            focusedIndicatorColor = Color.Transparent,
                            unfocusedIndicatorColor = Color.Transparent,
                        ).branded(),
                        modifier = Modifier.fillMaxWidth().focusRequester(focus),
                    )
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            )
        },
    ) { inner ->
        val r = results
        val promos = screenPromos(PromoSlots.SEARCH, PromoSlots.messageOrGroups(PromoListSlot.SEARCH, r.orEmpty().map { it.results.size }))
        LazyColumn(
            contentPadding = PaddingValues(top = inner.calculateTopPadding() + 8.dp, bottom = bottom.calculateBottomPadding() + 32.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            fun promoBefore(index: Int) {
                promos[index]?.let { item("promo-$index") { PromoRow(it, Modifier.padding(vertical = 8.dp)) } }
            }
            if (r.isNullOrEmpty()) promoBefore(0)
            when {
                r == null -> item("start") {
                    EmptyState(Icons.Rounded.Search, stringResource(R.string.app_search_start), stringResource(R.string.app_search_start_hint), Modifier.padding(top = 16.dp))
                }
                r.isEmpty() -> item("none") {
                    EmptyState(Icons.Rounded.SearchOff, stringResource(R.string.app_search_no_results), stringResource(R.string.app_search_no_results_hint, text.trim()), Modifier.padding(top = 16.dp))
                }
                else -> r.forEachIndexed { index, section ->
                    promoBefore(index)
                    val collection = section.collection
                    item("h-$collection") { GroupHeading(section.title ?: kindLabel(collection)) }
                    items(section.results, key = { "${it.collection}:${it.id}" }) { result ->
                        val destination = SearchModel.destination(result)
                        val isOpen = expanded == result.id
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .testTag("search.hit.${result.id}")
                                .clickable(role = Role.Button) {
                                    keyboard?.hide()
                                    if (destination != null) env.onOpen(destination) else expanded = if (isOpen) null else result.id
                                }
                                .padding(horizontal = gutter(), vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Thumbnail(result, collection)
                            Column(Modifier.weight(1f).padding(start = 14.dp)) {
                                Text(result.title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                result.subtitle?.takeIf { it.isNotBlank() }?.let {
                                    // A question's answer opens in place; every other line is one line, as in the lineup.
                                    val lines = when {
                                        isOpen -> Int.MAX_VALUE
                                        collection == "faqs" -> 2
                                        else -> 1
                                    }
                                    Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = lines, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * The row's picture, 48 dp: a participant's round (as the lineup's rows), a partner's logo whole
 * on a tinted tile, others square with the theme's small radius; the kind's icon without one.
 */
@Composable
private fun Thumbnail(result: SearchResult, collection: String) {
    val env = LocalBlockEnv.current
    val id = result.imageId?.takeIf { env.lookups.media[it] != null }
    if (id == null) {
        IconDisc(kindIcon(collection), size = 48.dp)
        return
    }
    val shape = if (collection == "participants") CircleShape else RoundedCornerShape(LocalRadii.current.small)
    if (result.logo) {
        Box(Modifier.size(48.dp).partnerImpression(result.id).clip(shape).background(MaterialTheme.colorScheme.surfaceContainerHigh).padding(6.dp)) {
            MediaImage(id, Modifier.fillMaxSize(), description = "", contentScale = ContentScale.Fit)
        }
    } else {
        MediaImage(id, Modifier.size(48.dp).clip(shape), description = "")
    }
}

@Composable
private fun kindLabel(collection: String): String = if (collection == "activities") activitiesName() else stringResource(
    when (collection) {
        "participants" -> R.string.app_search_kind_people
        "sessions" -> R.string.app_search_kind_sessions
        "places" -> R.string.app_search_kind_places
        "articles" -> R.string.app_search_kind_news
        "faqs" -> R.string.app_search_kind_faq
        else -> R.string.app_search_kind_sponsors
    },
)

private fun kindIcon(collection: String): ImageVector = when (collection) {
    "participants" -> Icons.Rounded.Group
    "sessions" -> Icons.Rounded.Event
    "activities" -> Icons.Rounded.LocalActivity
    "places" -> Icons.Rounded.Place
    "articles" -> Icons.Rounded.Newspaper
    "faqs" -> Icons.Rounded.QuestionAnswer
    "partners" -> Icons.Rounded.Handshake
    else -> Icons.Rounded.Category
}
