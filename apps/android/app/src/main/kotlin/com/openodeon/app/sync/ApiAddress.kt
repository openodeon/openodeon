package com.openodeon.app.sync

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import com.openodeon.core.apiAddress
import java.util.concurrent.ConcurrentHashMap

/**
 * The API address the app talks to, shared by every client of the server (sync, the
 * live channel, devices, maps, media), so a move applies to the next request each makes.
 *
 * The address moves only through [offer], with the `apiUrl` of a snapshot pointer: the core
 * (`apiAddress`) must accept it from the current address (https, nothing but host, port and
 * path; plain http only from a development install's http), and the offered address must have
 * answered the event's pointer itself. The new address is kept ([keep]) and read at the next
 * launch before the bundle's ([launch]). Nothing else (an app link, a push, the install
 * referrer) moves it.
 *
 * When the pointer gets no answer at all from the current address, twice, a round may fall back
 * to the address the app was built with ([built], the bundle's), as the core's `fallbackAddress`
 * says: [fallBack] makes it the address of every request until the next round starts
 * ([roundStarts]). It is never kept, and never what an offer is compared with.
 *
 * Every request of the app's clients names the app's [event] in `X-Odeon-Event`
 * ([EVENT_HEADER]): an install the event has left recognizes its requests by it, those of
 * devices included, whose paths name no event.
 */
class ApiAddress(
    initial: HttpUrl,
    /** The app's event id; null for an address that no event's requests go to (openodeon Go). */
    val event: String? = null,
    private val keep: (HttpUrl) -> Unit = {},
    /** The address the app was built with, which a round may fall back to; null: none. */
    val built: HttpUrl? = null,
    private val now: () -> Long = System::currentTimeMillis,
) {
    /** The address the app keeps: the bundle's, or where a pointer moved it. */
    @Volatile
    var kept: HttpUrl = initial
        private set

    /** The built address while a round has fallen back to it, else null. */
    @Volatile
    var fallback: HttpUrl? = null
        private set

    /** Where requests go now. */
    val url: HttpUrl get() = fallback ?: kept

    /** A round starts: requests go to the kept address again. */
    fun roundStarts() {
        fallback = null
    }

    /** The rest of this round goes to [to], the built address, which answered the pointer. */
    fun fallBack(to: HttpUrl) {
        fallback = to
    }

    private val moving = Mutex()

    /** Offered addresses whose check failed, with when: not checked again for [RETRY_MS]. */
    private val refused = ConcurrentHashMap<String, Long>()

    /**
     * Moves to [offered] when the core accepts it from the kept address and [probe] answers
     * true for it (the event's pointer came back from there). True when the address moved. While
     * a round has fallen back, an offer of the built address itself is not taken.
     */
    suspend fun offer(offered: String, probe: suspend (HttpUrl) -> Boolean, log: (String) -> Unit = {}): Boolean =
        moving.withLock {
            val next = apiAddress(text(kept), offered) ?: return@withLock false
            val nextUrl = next.toHttpUrlOrNull() ?: return@withLock false
            if (fallback != null && built?.let(::text) == next) return@withLock false
            refused[next]?.let { if (now() - it < RETRY_MS) return@withLock false }
            val answered = try {
                probe(nextUrl)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                false
            }
            if (!answered) {
                refused[next] = now()
                log("API address $next offered, did not answer the pointer; staying on ${text(kept)}")
                return@withLock false
            }
            kept = nextUrl
            keep(nextUrl)
            log("API address moved to $next")
            true
        }

    /** [builder] with the event's header, when there is an event. */
    fun named(builder: Request.Builder): Request.Builder =
        event?.let { builder.header(EVENT_HEADER, it) } ?: builder

    companion object {
        /** The header naming the app's event on every request. */
        const val EVENT_HEADER = "X-Odeon-Event"

        /** How long an offered address that failed its check is left alone. */
        const val RETRY_MS = 60 * 60 * 1000L

        /** The address as the core compares it: no trailing slash. */
        fun text(url: HttpUrl): String = url.toString().trimEnd('/')

        /**
         * The address a launch starts on: [dev] (`BuildConfig.API_URL`) when set, else the address
         * [kept] from an earlier move when the core accepts it from the bundle's, else [bundled].
         */
        fun launch(dev: String, kept: String?, bundled: String): HttpUrl? {
            if (dev.isNotEmpty()) return dev.toHttpUrlOrNull()
            val moved = kept?.let { apiAddress(bundled.trimEnd('/'), it) }
            return (moved ?: bundled).toHttpUrlOrNull()
        }
    }
}
