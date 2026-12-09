package com.openodeon.app.promos

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withContext
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.content.ContentSource
import com.openodeon.app.content.Editions
import com.openodeon.app.content.decodeEach
import com.openodeon.core.PromoDetailSlot
import com.openodeon.core.PromoListSlot
import com.openodeon.core.PromoRequest
import com.openodeon.core.PromoScreenSlot
import com.openodeon.core.PromoShown
import com.openodeon.generated.Block
import com.openodeon.generated.DataQuery
import com.openodeon.generated.LineupBlock
import com.openodeon.generated.PlacesBlock
import com.openodeon.generated.PromoBlock
import com.openodeon.generated.PromoItem
import com.openodeon.generated.PromoSlot
import com.openodeon.generated.QueryWhen
import com.openodeon.generated.ScheduleBlock

/**
 * The seed of the screen being shown: the shell draws one per showing of a route and keeps it
 * through a rotation ([com.openodeon.app.navigation.Navigator.showing]). Golden tests leave 0.
 */
val LocalPromoSeed = staticCompositionLocalOf { 0u }

/** The promos of the screen being shown ([PromoScope]); null where none show. */
val LocalScreenPromos = staticCompositionLocalOf<ScreenPromos?> { null }

/** A slot of a screen: its key (the block's id, or [PromoSlots.DETAIL]) and its request. */
data class PromoSlotOf(val key: String, val request: PromoRequest)

/**
 * The slots of a screen, every one of them in reading order, so the core draws them in one call
 * (`crates/core/src/promo.rs`): the request's index is part of its stream, and `promo@1` blocks
 * differ from the blocks before them.
 */
object PromoSlots {
    const val DETAIL = "detail"

    /** A participant's, session's or place's screen: one slot, the item on it. */
    fun detail(slot: PromoDetailSlot, targetId: String): List<PromoSlotOf> = listOf(PromoSlotOf(DETAIL, PromoRequest.Detail(slot, targetId)))

    /**
     * The slots of a screen's blocks in reading order: each
     * `promo@1` with its `promoIds`, and each lineup, schedule and places block, whose list has no
     * rows until it reports what it shows ([listPromos]). Only the blocks that render now count
     * (moments, `block:` switches, listed editions), each id once. A list of another edition
     * than the snapshot's is no slot: this edition's promos do not run through it, nor is a list
     * that shows a few of its items ([isPreview]).
     */
    fun of(blocks: List<Block>, env: BlockEnv): List<PromoSlotOf> {
        val out = mutableListOf<PromoSlotOf>()
        val seen = mutableSetOf<String>()
        val edition = (env.shown ?: env).event?.editionId
        for (block in BlockRegistry.visible(blocks, env)) {
            if (env.killSwitches.isBlockOff(block.type) || Editions.of(block, edition) != null) continue
            val request = when (block) {
                is PromoBlock -> PromoRequest.Block(block.props.promoIds)
                is LineupBlock -> if (isPreview(block.props.query)) null else empty(PromoListSlot.LINEUP)
                is ScheduleBlock -> if (isPreview(block.props.query)) null else empty(PromoListSlot.SCHEDULE)
                is PlacesBlock -> if (isPreview(block.props.query)) null else empty(PromoListSlot.PLACES)
                else -> null
            }
            if (request != null && block.id.isNotEmpty() && seen.add(block.id)) out += PromoSlotOf(block.id, request)
        }
        return out
    }

    /**
     * Whether a list block's query lists a few items of its list rather than the list (the
     * schema's `isPreviewQuery`): it keeps its first few (`limit`), or the sessions on now or next.
     * Such a block, a home's "Up next" or its preview of the lineup, holds no promo slot.
     */
    fun isPreview(query: DataQuery?): Boolean =
        query != null && (query.limit != null || query.filter?.`when` == QueryWhen.Now || query.filter?.`when` == QueryWhen.Next)

    const val SEARCH = "search"
    const val FAVORITES = "favorites"
    const val MORE = "more"

    /** The More screen: one slot, one promo or none above its first row. */
    val more: List<PromoSlotOf> = listOf(PromoSlotOf(MORE, PromoRequest.Screen(PromoScreenSlot.MORE)))

    /** The search screen's one slot, as it is before anything is typed. */
    val search: List<PromoSlotOf> = listOf(PromoSlotOf(SEARCH, messageOrGroups(PromoListSlot.SEARCH, emptyList())))

    /** The favorites screen's one slot, as it is with nothing saved. */
    val favorites: List<PromoSlotOf> = listOf(PromoSlotOf(FAVORITES, messageOrGroups(PromoListSlot.FAVORITES, emptyList())))

    /**
     * What search or favorites asks for: while the screen shows its message instead of a list
     * (nothing typed, nothing found, nothing saved) the message is the list's one row, `Rows(1)`;
     * otherwise one group per section shown, in order, each with its rows, so a promo goes above
     * a section's heading. Always groups, also when every section has one row.
     */
    fun messageOrGroups(slot: PromoListSlot, groups: List<Int>): PromoRequest =
        if (groups.isEmpty()) PromoRequest.Rows(slot, 1u) else PromoRequest.Groups(slot, groups.map { it.coerceAtLeast(0).toUInt() })

    /** A list that shows no row: no promo. */
    fun empty(slot: PromoListSlot): PromoRequest = PromoRequest.Rows(slot, 0u)

    /** The slot a request draws for, as the counts name it. */
    fun slotOf(request: PromoRequest): PromoSlot = when (request) {
        is PromoRequest.Block -> PromoSlot.Block
        is PromoRequest.Rows -> slotOf(request.slot)
        is PromoRequest.Groups -> slotOf(request.slot)
        is PromoRequest.Detail -> when (request.slot) {
            PromoDetailSlot.PARTICIPANT -> PromoSlot.Participant
            PromoDetailSlot.SESSION -> PromoSlot.Session
            PromoDetailSlot.PLACE -> PromoSlot.Place
            PromoDetailSlot.ACTIVITY -> PromoSlot.Activity
        }
        is PromoRequest.Screen -> when (request.slot) {
            PromoScreenSlot.MORE -> PromoSlot.More
        }
    }

    fun slotOf(slot: PromoListSlot): PromoSlot = when (slot) {
        PromoListSlot.LINEUP -> PromoSlot.Lineup
        PromoListSlot.SCHEDULE -> PromoSlot.Schedule
        PromoListSlot.PLACES -> PromoSlot.Places
        PromoListSlot.SEARCH -> PromoSlot.Search
        PromoListSlot.FAVORITES -> PromoSlot.Favorites
    }
}

/** One draw of a screen: per slot key, what it shows and the request it was drawn for; the promos drawn; the next change. */
data class PromoDrawn(
    val shown: Map<String, List<PromoShown>>,
    val drawnFor: Map<String, PromoRequest>,
    val items: Map<String, PromoItem>,
    val nextChangeMs: Long?,
) {
    companion object {
        val NONE = PromoDrawn(emptyMap(), emptyMap(), emptyMap(), null)

        /**
         * Draws [slots] in their order over [content]'s `promos` feed at [nowMs] with [seed], and
         * reads the items of the promos drawn. Blocking.
         */
        fun read(content: ContentSource, slots: List<PromoSlotOf>, nowMs: Long, seed: UInt): PromoDrawn {
            if (slots.isEmpty()) return NONE
            val draw = content.drawPromos(slots.map { it.request }, nowMs, seed)
            val shown = slots.indices.associate { i -> slots[i].key to draw.slots.getOrNull(i).orEmpty() }
            val ids = shown.values.flatten().map { it.promoId }.distinct()
            val items = content.promos(ids).decodeEach(PromoItem.serializer()).associateBy { it.id }
            return PromoDrawn(shown, slots.associate { it.key to it.request }, items, draw.nextChangeMs)
        }

        /** How long to wait before drawing again at [nextChangeMs]: never without one. */
        fun waitMs(nextChangeMs: Long?, nowMs: Long): Long? = nextChangeMs?.let { (it - nowMs).coerceAtLeast(0) }
    }
}

/**
 * The promos of one showing of a screen: its slots in reading order, the request each one makes
 * now (a list reports the rows it shows), and what the latest draw gave them. A slot keeps what it
 * showed until the next draw arrives.
 */
@Stable
class ScreenPromos(val slots: List<PromoSlotOf>) {
    private val requests = mutableStateMapOf<String, PromoRequest>().apply { slots.forEach { put(it.key, it.request) } }
    private var drawn by mutableStateOf(PromoDrawn.NONE)

    /** The slots with the requests they make now, in reading order. */
    val current: List<PromoSlotOf> get() = slots.map { PromoSlotOf(it.key, requests.getValue(it.key)) }

    /** The slot [key] now shows what [request] describes. A key that is not a slot of this screen is ignored. */
    fun report(key: String, request: PromoRequest) {
        if (key in requests && requests[key] != request) requests[key] = request
    }

    /** What the slot [key] shows, and the request it was drawn for (null before the first draw). */
    fun shown(key: String): Pair<PromoRequest?, List<PromoShown>> = drawn.drawnFor[key] to drawn.shown[key].orEmpty()

    fun item(id: String): PromoItem? = drawn.items[id]

    fun publish(d: PromoDrawn) {
        drawn = d
    }
}

/**
 * [content] with the promos of a screen's [slots]: drawn when the screen appears with the
 * showing's seed ([LocalPromoSeed]), drawn again with the same seed when a slot reports other rows
 * or the content changes, at the next instant a promo starts or stops while the screen stays
 * (offline too: the feed is in the store), and when the app comes back to the foreground. Nothing
 * is drawn for a screen without a slot, or for a screen in another
 * edition than the snapshot's (an item of that edition): the promos are this edition's.
 */
@Composable
fun PromoScope(slots: List<PromoSlotOf>, content: @Composable () -> Unit) {
    val env = LocalBlockEnv.current
    if (slots.isEmpty() || env.shown != null) {
        CompositionLocalProvider(LocalScreenPromos provides null, content = content)
        return
    }
    val seed = LocalPromoSeed.current
    val promos = remember(slots) { ScreenPromos(slots) }
    val source = env.content
    val now by rememberUpdatedState(env.now)
    val live by rememberUpdatedState(env.live)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(promos, source, seed, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            snapshotFlow { promos.current }.collectLatest { current ->
                while (true) {
                    val at = now().toEpochMilli()
                    val drawn = if (source.immediate) {
                        PromoDrawn.read(source, current, at, seed)
                    } else {
                        withContext(Dispatchers.IO) { PromoDrawn.read(source, current, at, seed) }
                    }
                    promos.publish(drawn)
                    if (!live) break
                    delay(PromoDrawn.waitMs(drawn.nextChangeMs, now().toEpochMilli()) ?: break)
                }
            }
        }
    }
    CompositionLocalProvider(LocalScreenPromos provides promos, content = content)
}

/** The promo the slot [key] shows (a block or a detail), ready to draw; null for none. */
@Composable
fun shownPromo(key: String): PromoItem? {
    val promos = LocalScreenPromos.current ?: return null
    val (_, shown) = promos.shown(key)
    return shown.firstOrNull()?.let { promos.item(it.promoId) }
}

/** A promo a list shows before one of its rows, with the slot it counts under. */
data class ListPromo(val item: PromoItem, val slot: PromoSlot)

/** The promos of a list by where they go: before row [ListLayout.Anchor.row] of part [ListLayout.Anchor.part]. */
class PlacedPromos(private val at: Map<ListLayout.Anchor, ListPromo>) {
    fun at(part: Int, row: Int): ListPromo? = at[ListLayout.Anchor(part, row)]

    val isEmpty: Boolean get() = at.isEmpty()

    companion object {
        val NONE = PlacedPromos(emptyMap())
    }
}

/**
 * The promos of the list slot [key] ([slot]) where the core puts them, reporting the rows the
 * list shows as [layout] describes them: after the filters, so a list filtered to nothing shows no
 * promo. A draw made for rows the list no longer has is left out until the next one.
 */
@Composable
fun listPromos(key: String, slot: PromoListSlot, layout: ListLayout): PlacedPromos {
    val promos = LocalScreenPromos.current ?: return PlacedPromos.NONE
    val request = remember(layout, slot) { layout.request(slot) }
    SideEffect { promos.report(key, request) }
    val (drawnFor, shown) = promos.shown(key)
    // A draw for a list of the other kind (rows, groups) names other positions.
    if (drawnFor == null || drawnFor::class != request::class) return PlacedPromos.NONE
    val counted = PromoSlots.slotOf(slot)
    val at = shown.mapNotNull { s ->
        val anchor = layout.anchor(s.before.toInt()) ?: return@mapNotNull null
        promos.item(s.promoId)?.let { anchor to ListPromo(it, counted) }
    }.toMap()
    return PlacedPromos(at)
}

/**
 * The promos of the slot [key] of one of the app's own screens (search, favorites, More) by the
 * index the core puts them before: the message or the first section for 0, else a section's
 * index. [request] is what the screen shows now ([PromoSlots.messageOrGroups], or the More
 * screen's), reported so the screen draws again with its seed. Until the draw for the other kind
 * of list (message, sections) arrives, only the promo at the top stays: the top is the same place
 * in both, so the list does not jump while the person types.
 */
@Composable
fun screenPromos(key: String, request: PromoRequest): Map<Int, ListPromo> {
    val promos = LocalScreenPromos.current ?: return emptyMap()
    SideEffect { promos.report(key, request) }
    val (drawnFor, shown) = promos.shown(key)
    if (drawnFor == null) return emptyMap()
    val sameKind = drawnFor::class == request::class
    val counted = PromoSlots.slotOf(request)
    return shown.filter { sameKind || it.before == 0u }.mapNotNull { s -> promos.item(s.promoId)?.let { s.before.toInt() to ListPromo(it, counted) } }.toMap()
}
