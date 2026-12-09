package com.openodeon.app.blocks

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import com.openodeon.app.content.ContentSource
import com.openodeon.app.content.Lookups
import com.openodeon.app.content.MediaUrls
import com.openodeon.app.map.MapSource
import com.openodeon.app.content.decodeEach
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.update.KillSwitches
import com.openodeon.generated.DataQuery
import com.openodeon.generated.Moment
import com.openodeon.generated.SnapshotEvent
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/**
 * Everything a block reads besides its props, provided once per screen. Golden tests provide a
 * fixed one: fixture content, a frozen clock, no image loading, no video.
 */
@Immutable
data class BlockEnv(
    val content: ContentSource = ContentSource.Empty,
    val lookups: Lookups = Lookups.EMPTY,
    val event: SnapshotEvent? = null,
    /** The title of each screen of the app, by id: what a `screen` link opens. */
    val screens: Map<String, String> = emptyMap(),
    /**
     * The install's logo.dev publishable key (the snapshot's `logoDevToken`): with it a
     * web link shows the logo of its site ([LinkLogo]). Null: no logos, and nothing asks logo.dev.
     */
    val logoDevToken: String? = null,
    /** The content locale, for formatting dates, numbers and prices. */
    val locale: Locale = Locale.ENGLISH,
    /** The time zone times show in: the event's (venue time). */
    val zone: ZoneId = ZoneId.of("UTC"),
    /** Where the edition stands; blocks with `moments` show only in theirs. */
    val moment: Moment = Moment.Before,
    val now: () -> Instant = Instant::now,
    /** Countdowns tick and "now" moves; off in golden tests. */
    val live: Boolean = true,
    val loadImages: Boolean = true,
    val playVideo: Boolean = true,
    /** Interactive maps (MapLibre); off in golden tests, which cannot draw them. */
    val drawMaps: Boolean = true,
    /** Where maps read their features and style; null: no map can be drawn. */
    val maps: MapSource? = null,
    /** 24-hour clock (the device setting). */
    val use24h: Boolean = true,
    val media: MediaUrls = MediaUrls(null),
    /** The favorites, held apart so that one more or one fewer leaves this environment the same ([favorites]). */
    val favoriteSet: FavoriteSet = FavoriteSet.NONE,
    val killSwitches: KillSwitches = KillSwitches.NONE,
    val onToggleFavorite: (String) -> Unit = {},
    val onOpen: (Destination) -> Unit = {},
    /**
     * Where the event's forms have their pages, the snapshot's `event.formsUrl`
     * ([com.openodeon.app.forms.FormAddress]); null when the snapshot names none: a `form` link
     * then does not resolve and `form@1` draws nothing.
     */
    val formsUrl: String? = null,
    /**
     * What an item is shared with: the build's link hosts, else the app link a draft gives
     * ([LinkConfig.sharing], in openodeon Go).
     */
    val links: LinkConfig = LinkConfig.build,
    /** The other editions the snapshot lists, the latest first ([com.openodeon.app.content.Editions]). */
    val editions: List<EditionScope> = emptyList(),
    /**
     * Set in another edition than the snapshot's ([inEdition]): the environment of the snapshot's.
     * [content], [lookups], [event] and [zone] are then that other edition's.
     */
    val shown: BlockEnv? = null,
) {
    /** The keys of the favorites. What reads them is composed again when one is added or taken out, and nothing else is. */
    val favorites: Set<String> get() = favoriteSet.ids

    fun isFavorite(id: String) = id in favorites

    /**
     * This environment in edition [id]: its content and lookups, its `event` (zone, festival days,
     * dates, name), and times in its zone. Favorites,
     * the moment and the clock stay the snapshot's, and no map is drawn: the apps hold the maps of
     * the snapshot's edition only. Without an id, or with the snapshot's edition's, the environment
     * of that one. Null for an edition the snapshot does not list.
     */
    fun inEdition(id: String?): BlockEnv? {
        val base = shown ?: this
        if (id == null || id == base.event?.editionId) return base
        if (shown != null && id == event?.editionId) return this
        val scope = base.editions.firstOrNull { it.id == id } ?: return null
        val zone = runCatching { ZoneId.of(scope.event.timeZone) }.getOrDefault(base.zone)
        return base.copy(content = scope.content, lookups = scope.lookups, event = scope.event, zone = zone, maps = null, drawMaps = false, shown = base)
    }

    /** The name of the edition this environment is in when it is not the snapshot's. */
    val otherEditionName: String? get() = if (shown != null) event?.editionName else null

    /**
     * The environments of the other editions than the one this is in: the snapshot's first, then
     * the listed ones, the latest first.
     */
    val otherEditions: List<BlockEnv>
        get() {
            val base = shown ?: this
            return listOfNotNull(shown) + base.editions.filter { it.id != event?.editionId }.mapNotNull { base.inEdition(it.id) }
        }

    /** What [look] finds in the edition this is in, else in the others, in [otherEditions]' order. */
    fun <T : Any> everywhere(look: (BlockEnv) -> T?): T? = look(this) ?: otherEditions.firstNotNullOfOrNull(look)
}

/** Another edition the snapshot lists, as blocks read it: its content, its lookups and its `event`. */
@Immutable
data class EditionScope(val id: String, val event: SnapshotEvent, val content: ContentSource, val lookups: Lookups)

/**
 * The favorites' keys as state of their own: a heart toggled composes again the hearts and the
 * counts that read them, where a new [BlockEnv] would compose every block of every screen.
 */
@Stable
class FavoriteSet(ids: Set<String> = emptySet()) {
    var ids: Set<String> by mutableStateOf(ids)

    companion object {
        /** No favorite: the environment's default, never written to. */
        val NONE = FavoriteSet()
    }
}

val LocalBlockEnv = staticCompositionLocalOf { BlockEnv() }

/** True for the first block of a screen without a top bar (a hero): it draws behind the status bar. */
val LocalLeading = staticCompositionLocalOf { false }

/**
 * The time a query is resolved at. A query with `filter.when` ("now", "next", "upcoming",
 * "today") re-resolves every minute while it is on screen; any other takes the time once.
 */
@Composable
fun rememberQueryClock(query: DataQuery?): Instant {
    val env = LocalBlockEnv.current
    val timed = query?.filter?.`when` != null && env.live
    val now by produceState(env.now().truncatedToMinute(), timed) {
        if (!timed) return@produceState
        while (true) {
            delay(60_000 - System.currentTimeMillis() % 60_000)
            value = env.now().truncatedToMinute()
        }
    }
    return now
}

private fun Instant.truncatedToMinute(): Instant = Instant.ofEpochSecond(epochSecond - epochSecond % 60)

/**
 * The items of a block's query, decoded with [serializer]; null while the first answer is on its
 * way. Re-read when the feeds change. The previous answer stays on screen until the next arrives.
 */
@Composable
fun <T> rememberQuery(query: DataQuery, serializer: KSerializer<T>): List<T>? {
    val env = LocalBlockEnv.current
    val content = env.content
    val now = rememberQueryClock(query)
    if (content.immediate) {
        return remember(content, query, now) { content.query(query, now).decodeEach(serializer) }
    }
    var value by remember(query) { mutableStateOf(content.peekDecoded(query, now, serializer)) }
    LaunchedEffect(content, query, now) {
        // An answer the content already gave stands for its revision: nothing is read again.
        value = content.peekDecoded(query, now, serializer) ?: withContext(Dispatchers.IO) { content.queryDecoded(query, now, serializer) }
    }
    return value
}

/** Items of a feed by id, in that order; null while loading. */
@Composable
fun <T> rememberItems(feed: String, ids: List<String>, serializer: KSerializer<T>): List<T>? {
    val content = LocalBlockEnv.current.content
    if (content.immediate) return remember(content, feed, ids) { content.items(feed, ids).decodeEach(serializer) }
    // The items a list already drew are there for the first frame; the feed is read all the same.
    var value by remember(feed, ids) { mutableStateOf(content.peekItems(ids, serializer)) }
    LaunchedEffect(content, feed, ids) {
        value = withContext(Dispatchers.IO) { content.itemsDecoded(feed, ids, serializer) }
    }
    return value
}

/** Any read of the content, off the main thread unless the source is immediate. */
@Composable
fun <T> rememberRead(vararg keys: Any?, read: (ContentSource) -> T): T? {
    val content = LocalBlockEnv.current.content
    if (content.immediate) return remember(content, *keys) { read(content) }
    var value by remember(*keys) { mutableStateOf<T?>(null) }
    LaunchedEffect(content, *keys) { value = withContext(Dispatchers.IO) { read(content) } }
    return value
}
