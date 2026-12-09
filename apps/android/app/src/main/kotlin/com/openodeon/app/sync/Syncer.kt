package com.openodeon.app.sync

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import com.openodeon.core.CallFailure
import com.openodeon.core.FeedOutcome
import com.openodeon.core.FeedProgress
import com.openodeon.core.FeedReport
import com.openodeon.core.PageApplied
import com.openodeon.core.PageStep
import com.openodeon.core.PointerReport
import com.openodeon.core.RoundResult
import com.openodeon.core.StoreException
import com.openodeon.core.SyncRequest
import com.openodeon.core.fallbackAddress
import com.openodeon.core.feedStep
import com.openodeon.core.foldRound
import com.openodeon.core.EditionFeed
import com.openodeon.core.neededFeeds
import com.openodeon.core.planEditionFeeds
import com.openodeon.core.planFeeds
import com.openodeon.core.syncLimits
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue

/**
 * What a round learnt about a locale's snapshot: the pointer when there is one, and the name of the
 * current snapshot with how to get its bytes, which the round calls only when the store holds
 * another one.
 */
class SnapshotCheck(
    val pointer: SnapshotPointer?,
    val name: String,
    val download: suspend () -> ByteArray,
)

/** Where a round asks for a locale's snapshot: the pointer (an event's app) or the draft (openodeon Go). */
fun interface SnapshotSource {
    /** [stored] is the name of the snapshot the store holds for [locale], null when it holds none. */
    suspend fun check(locale: String, stored: String?): SnapshotCheck
}

/**
 * The published app: the pointer, then the snapshot by name when the name is new. A
 * pointer that names another API address (`apiUrl`) moves the client's address there
 * once that address answers the same pointer; the snapshot is read from the address that
 * answered this one.
 *
 * Each check starts on the kept address. When the pointer gets no answer from it (no status:
 * DNS, TLS, connection, timeout), it is asked once more; when that gets none either, or a call
 * gets a `4xx` without an error code (another web host answers at the address), the core's
 * `fallbackAddress` may name the install's address the app was built with, and when the pointer
 * answers there the rest of the round reads it ([ApiAddress.fallBack]). Any other HTTP answer is
 * final.
 */
class PointerSource(
    private val client: SyncClient,
    private val event: String,
    private val log: (String) -> Unit = {},
) : SnapshotSource {
    override suspend fun check(locale: String, stored: String?): SnapshotCheck {
        val address = client.address
        address.roundStarts()
        var from = client.at(address.kept)
        val p = try {
            pointerRetried(from, locale)
        } catch (e: IOException) {
            // The server's own answers are final; a 4xx without an error code is not one of them.
            val failure = when {
                e is SyncException.Http && e.code == null && e.status in 400..499 -> CallFailure(e.status, null)
                e is SyncException -> throw e
                else -> CallFailure(null, null)
            }
            val built = address.built ?: throw e
            val to = fallbackAddress(ApiAddress.text(address.kept), ApiAddress.text(built), failure)
                ?.toHttpUrlOrNull() ?: throw e
            from = client.at(to)
            val answered = try {
                from.pointer(event, locale)
            } catch (_: IOException) {
                throw e
            }
            address.fallBack(to)
            log("${ApiAddress.text(address.kept)} unreachable; this round reads ${ApiAddress.text(to)}")
            answered
        }
        p.apiUrl?.let { offered ->
            address.offer(offered, { base -> client.at(base).pointer(event, locale); true }, log)
        }
        return SnapshotCheck(p, p.name) { from.snapshot(p.name) }
    }

    /** The pointer, asked once more when the first call got no answer at all. */
    private suspend fun pointerRetried(from: SyncClient, locale: String): SnapshotPointer = try {
        from.pointer(event, locale)
    } catch (e: IOException) {
        if (e is SyncException) throw e
        log("pointer: no answer ($e), asking again")
        from.pointer(event, locale)
    }
}

/** What a failed call reports to the core: its status and error code, none for no answer. */
fun failureOf(e: Exception): CallFailure = when (e) {
    is SyncException.Http -> CallFailure(e.status, e.code)
    else -> CallFailure(null, null)
}

/**
 * One sync round's I/O for one locale. Which feeds it reads, how far each is paged and what the
 * round amounts to are the core's (`neededFeeds`, `planFeeds`, `feedStep`, `foldRound`). The snapshot first
 * ([SnapshotSource]): a new one is kept by the store only if it hashes to its name. Then the feeds
 * `planFeeds` names, from their cursors, up to `concurrentFeeds` at once; one that fails is
 * reported and the others go on. Every page is written as it arrives, so a failure later keeps what
 * came before.
 *
 * Last come the feeds of the other editions the snapshot lists (`event.editions`: a block's query
 * names one), which `planEditionFeeds` names: each asked of its own edition, by the cursor of the
 * name the store holds it under (`sessions@<edition>`), and reported under that name. The pointer's
 * heads are the snapshot's edition's and say nothing of them, the bundle holds none of them, and
 * the live channel does not follow them.
 */
class Syncer(
    private val client: SyncClient,
    private val store: OfflineStore,
    private val snapshots: SnapshotSource,
    private val log: (String) -> Unit = {},
) {
    /** An event's app, which reads the pointer of the event [event] (its slug). */
    constructor(client: SyncClient, store: OfflineStore, event: String, log: (String) -> Unit = {}) :
        this(client, store, PointerSource(client, event, log), log)

    /** The round's reports, which the scheduler folds (`SyncScheduler.finish`). */
    class Outcome(
        val request: SyncRequest,
        val pointer: SnapshotPointer?,
        /** The stored snapshot changed in this round. */
        val snapshotChanged: Boolean,
        val pointerReport: PointerReport,
        val feeds: List<FeedReport>,
        /** What failed, for the log and the settings' status. */
        val errors: List<Exception>,
    ) {
        /** The reports folded on their own, without a scheduler. */
        val result: RoundResult by lazy { foldRound(request, pointerReport, feeds) }
    }

    private class FeedRun(
        val reports: ConcurrentLinkedQueue<FeedReport> = ConcurrentLinkedQueue(),
        val errors: ConcurrentLinkedQueue<Exception> = ConcurrentLinkedQueue(),
        val targets: MutableSet<String> = ConcurrentHashMap.newKeySet(),
        @Volatile var editionMoved: Boolean = false,
    )

    suspend fun sync(locale: String, request: SyncRequest): Outcome {
        // Every round, a feed-only one too, starts on the kept address: a fallback to
        // the built address lasts for the round that made it.
        client.address.roundStarts()
        var pointer: SnapshotPointer? = null
        var snapshotChanged = false
        val run = FeedRun()
        fun outcome(report: PointerReport) =
            Outcome(request, pointer, snapshotChanged, report, run.reports.toList(), run.errors.toList())
        try {
            if (request.pointer) {
                val stored = store.run { snapshotName(locale) }
                val check = snapshots.check(locale, stored)
                pointer = check.pointer
                // The server answers this build in another protocol: nothing it serves is read,
                // and the gate goes by the pointer's `proto`, which the outcome carries.
                check.pointer?.let { if (it.proto != client.client.proto) throw SyncException.OtherProtocol(it.proto) }
                if (stored != check.name) {
                    val data = check.download()
                    val editionChanged = store.run { putSnapshot(locale, check.name, data) }
                    snapshotChanged = true
                    log("snapshot ${check.name.take(12)} stored for $locale${if (editionChanged) ", new edition" else ""}")
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log("sync of $locale stopped: $e")
            run.errors += e
            return outcome(PointerReport.Failed(failureOf(e)))
        }
        val report = if (request.pointer) PointerReport.Checked(snapshotChanged) else PointerReport.NotAsked
        val (stored, edition) = store.run { snapshot(locale) to edition(locale) }
        if (stored == null || edition == null) return outcome(report)
        val known = mapTargets(locale)
        // A linked collection is the request's, which `planFeeds` adds to the round.
        val needed = neededFeeds(stored.data, known, emptyList())
        // The store's cursors, read after the round's snapshot was stored: a feed at its head
        // in the pointer is not read.
        val heads = pointer?.heads.orEmpty()
        val since = if (heads.isEmpty()) emptyMap() else store.run {
            needed.mapNotNull { feed -> since(locale, feed)?.let { feed to it } }.toMap()
        }
        pullFeeds(locale, edition, planFeeds(needed, request, snapshotChanged, heads, since), run)
        // Collections the map's features newly stand for: kept, and read in this round.
        val fresh = run.targets - known.toSet()
        if (fresh.isNotEmpty() && !run.editionMoved) {
            store.run { setSetting(KEY_MAP_TARGETS, (known + fresh).sorted().joinToString(",")) }
            pullFeeds(locale, edition, neededFeeds(stored.data, known + fresh, emptyList()) - needed.toSet(), run)
        }
        if (!run.editionMoved) {
            val listed = store.run { editions(locale) }.map { it.id }
            pullEditionFeeds(locale, planEditionFeeds(needed, listed, request, snapshotChanged), run)
        }
        return outcome(report)
    }

    /** Reads [feeds] of the snapshot's edition, each held under its own name. */
    private suspend fun pullFeeds(locale: String, edition: String, feeds: List<String>, run: FeedRun) =
        pull(locale, feeds.map { EditionFeed(edition, it, it) }, run) { store.run { this.edition(locale) } == edition }

    /** Reads the feeds of the editions the snapshot lists, each while its edition is still listed. */
    private suspend fun pullEditionFeeds(locale: String, feeds: List<EditionFeed>, run: FeedRun) =
        pull(locale, feeds, run) { feed -> store.run { editions(locale) }.any { it.id == feed.edition } }

    /**
     * Reads [feeds], `concurrentFeeds` at a time in their order; each one's failure is its own.
     * [current] says whether a feed's edition is still one the stored snapshot reads.
     */
    private suspend fun pull(locale: String, feeds: List<EditionFeed>, run: FeedRun, current: suspend (EditionFeed) -> Boolean) {
        if (feeds.isEmpty()) return
        val queue = ConcurrentLinkedQueue(feeds)
        coroutineScope {
            repeat(minOf(LIMITS.concurrentFeeds, feeds.size)) {
                launch {
                    while (!run.editionMoved) {
                        val feed = queue.poll() ?: break
                        val outcome = try {
                            pullFeed(locale, feed, run) { current(feed) }
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: StoreException.Protocol) {
                            // The scheduler checks the pointer next, whose `proto` the gate reads.
                            log("${feed.name} stopped: $e")
                            run.errors += e
                            FeedOutcome.OtherProtocol
                        } catch (e: Exception) {
                            log("${feed.name} stopped: $e")
                            run.errors += e
                            FeedOutcome.Failed(failureOf(e))
                        }
                        run.reports += FeedReport(feed.name, outcome)
                    }
                }
            }
        }
    }

    /**
     * The custom collections map features stand for, as earlier pages named them (settings, per
     * locale's store: one list, since a feature's target is the same in every locale).
     */
    private suspend fun mapTargets(locale: String): List<String> =
        store.run { setting(KEY_MAP_TARGETS) }?.split(',')?.filter { it.startsWith("collection:") }.orEmpty()

    /**
     * One feed from its cursor, page by page while `feedStep` says so: asked as [EditionFeed.feed]
     * of [EditionFeed.edition], its cursor kept under [EditionFeed.name]. A `map-features` page of
     * the snapshot's edition adds the collections its features stand for to the run's targets (the
     * maps of another edition are not drawn).
     */
    private suspend fun pullFeed(locale: String, of: EditionFeed, run: FeedRun, current: suspend () -> Boolean): FeedOutcome {
        val feed = of.name
        val edition = of.edition
        var changed = false
        var progress = FeedProgress(0, 0)
        var last: PageApplied? = null
        while (true) {
            val next = feedStep(progress, last, current())
            progress = next.progress
            when (next.step) {
                PageStep.FETCH -> {}
                PageStep.DONE, PageStep.PAUSE -> return if (changed) FeedOutcome.Changed else FeedOutcome.Unchanged
                PageStep.EDITION_MOVED -> {
                    log("$feed: the edition changed during the round")
                    run.editionMoved = true
                    return FeedOutcome.EditionMoved
                }
            }
            val since = store.run { since(locale, feed) }
            val page = client.feedPage(of.feed, edition, locale, since, LIMITS.pageLimit)
            val applied = store.applyFeed(locale, edition, since, page)
            changed = changed || applied.changed
            if (feed == Feeds.MAP_FEATURES && !applied.ignored) run.targets += Feeds.mapTargets(page)
            last = PageApplied(applied.done, applied.ignored)
        }
    }

    companion object {
        /** The core's bounds of a round: feeds at once, page size, pages per feed. */
        val LIMITS = syncLimits()

        /** The setting [mapTargets] keeps; seeding from the bundle writes it too (OfflineStore.seed). */
        const val KEY_MAP_TARGETS = "sync.mapTargets"
    }
}
