package com.openodeon.app.sync

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import com.openodeon.core.AnswerUpdate
import com.openodeon.core.CallFailure
import com.openodeon.core.LiveAction
import com.openodeon.core.LiveInput
import com.openodeon.core.LivePolicy
import com.openodeon.core.SyncRequest
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.random.Random

/**
 * The live channel's I/O: `GET /v1/live?edition=` as Server-Sent Events from an OkHttp call. What
 * to do with the stream is the core's ([LivePolicy]): this class hands it every line, the
 * stream's opening and end, and performs what it answers. [LiveAction.Connect] opens the stream
 * after its wait with `Last-Event-ID`, [LiveAction.Sync] reaches [onSync] after its wait, and
 * [LiveAction.Stop] ends the channel and reaches [onStop] (`503 organization_suspended`).
 *
 * While [start]ed it holds one stream. [stop] closes it (background, a suspension);
 * [retryNow] tells the policy the network came back. A new edition is a new policy.
 *
 * openodeon Go holds its draft stream with the same class: another [url] and a preview's
 * policy ([preview]).
 */
class LiveChannel(
    private val client: SyncClient,
    http: OkHttpClient,
    private val scope: CoroutineScope,
    private val onSync: (SyncRequest) -> Unit,
    private val onStop: (AnswerUpdate) -> Unit = {},
    /** The last sync round did not succeed (`SyncScheduler.isBehind`). */
    private val behind: () -> Boolean = { false },
    private val log: (String) -> Unit = {},
    private val url: (edition: String) -> HttpUrl = { client.url("live", mapOf("edition" to it)) },
    private val preview: Boolean = false,
    /** A draw in [0, 1) for the policy's waits. */
    private val random: () -> Double = { Random.nextDouble() },
) {
    // The server writes a comment at least every 25 seconds. A stream silent for 90 has lost its
    // connection without being told (a network change, a NAT that forgot it): the read fails and
    // the policy opens another. The call as a whole has no limit.
    private val streaming = http.newBuilder().readTimeout(90, TimeUnit.SECONDS).callTimeout(0, TimeUnit.MILLISECONDS).build()

    private var edition: String? = null
    private var policy: LivePolicy? = null
    private var policyEdition: String? = null
    private var job: Job? = null
    private var call: Call? = null

    /** Raised by [start] and [stop]: what an older connection reports is dropped. */
    private var generation = 0

    val isOpen: Boolean @Synchronized get() = job?.isActive == true

    @Synchronized
    fun start(edition: String) {
        if (this.edition == edition && job?.isActive == true) return
        stop()
        if (policyEdition != edition) {
            policy = LivePolicy(preview)
            policyEdition = edition
        }
        this.edition = edition
        handle(generation, LiveInput.Start)
    }

    @Synchronized
    fun stop() {
        generation++
        job?.cancel()
        job = null
        call?.cancel()
        call = null
        edition = null
    }

    /** The network came back: a reconnect that waits is brought forward. */
    @Synchronized
    fun retryNow() {
        if (edition != null) handle(generation, LiveInput.NetworkAvailable)
    }

    /** Hands [input] to the policy and performs its actions, unless [gen] is no longer current. */
    @Synchronized
    private fun handle(gen: Int, input: LiveInput) {
        val p = policy ?: return
        if (gen != generation) return
        for (action in p.handle(input, random())) {
            when (action) {
                is LiveAction.Connect -> {
                    val e = edition ?: return
                    job?.cancel()
                    job = scope.launch {
                        delay(action.afterMs)
                        connect(gen, e, p)
                    }
                }
                is LiveAction.Sync -> scope.launch {
                    delay(action.afterMs)
                    if (gen == generation) onSync(action.request)
                }
                is LiveAction.Stop -> {
                    job?.cancel()
                    job = null
                    onStop(action.answers)
                }
            }
        }
    }

    /** One stream until it ends or fails. */
    private suspend fun connect(gen: Int, edition: String, p: LivePolicy) = coroutineScope {
        val request = client.request(url(edition))
            .header("Accept", "text/event-stream")
            .apply { p.lastEventId()?.let { header("Last-Event-ID", it) } }
            .build()
        val c = streaming.newCall(request)
        synchronized(this@LiveChannel) { call = c }
        // Socket reads ignore interruption: cancelling the coroutine cancels the call.
        val watcher = launch {
            try {
                awaitCancellation()
            } finally {
                c.cancel()
            }
        }
        try {
            withContext(Dispatchers.IO) { read(gen, c) }
        } finally {
            watcher.cancel()
        }
    }

    private fun read(gen: Int, c: Call) {
        val response = try {
            c.execute()
        } catch (e: IOException) {
            log("live channel lost: $e")
            return handle(gen, LiveInput.Failed(CallFailure(null, null), null))
        }
        response.use {
            if (it.code != 200) {
                val code = runCatching { client.errorCode(it.body.bytes()) }.getOrNull()
                log("live channel lost: ${it.code}${code?.let { c -> " $c" } ?: ""}")
                val retryAfter = it.header("Retry-After")?.trim()?.toLongOrNull()
                return handle(gen, LiveInput.Failed(CallFailure(it.code, code), retryAfter))
            }
            log("live channel open")
            handle(gen, LiveInput.Opened(behind()))
            try {
                val source = it.body.source()
                while (true) handle(gen, LiveInput.Line(source.readUtf8Line() ?: break))
                log("live channel closed")
            } catch (e: IOException) {
                log("live channel lost: $e")
            }
            handle(gen, LiveInput.Ended)
        }
    }
}
