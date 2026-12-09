package com.openodeon.app.sync

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.serializer
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import com.openodeon.app.ClientInfo
import com.openodeon.generated.OpenodeonJson
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** `GET /v1/snapshots/current`: always re-checked, never cached. */
@Serializable
data class SnapshotPointer(
    val name: String,
    val proto: Int,
    val minSupportedBuild: Int = 0,
    val recommendedBuild: Int = 0,
    /** The event's API address as the server sees it now; [ApiAddress.offer] takes it. */
    val apiUrl: String? = null,
    /**
     * By feed name, the cursor that feed of the snapshot's edition ends at now: a feed whose
     * stored cursor has reached it is not read (the core's `planFeeds`).
     */
    val heads: Map<String, String> = emptyMap(),
)

sealed class SyncException(message: String) : IOException(message) {
    class Http(val status: Int, val code: String? = null) : SyncException("HTTP $status${code?.let { " $it" } ?: ""}")

    class SnapshotMismatch(name: String) : SyncException("snapshot does not hash to $name")

    /** The pointer is in protocol [proto], not this build's: the snapshot it names is not read. */
    class OtherProtocol(val proto: Int) : SyncException("the server answers in protocol $proto")
}

/**
 * The public sync reads, with this binary's `X-Odeon-Client` on every request, on the current
 * [address]. Calls are cancellable: cancelling the coroutine cancels the HTTP call, so a round
 * stopped while the network hangs releases what it holds at once.
 */
class SyncClient(
    val address: ApiAddress,
    val client: ClientInfo,
    private val http: OkHttpClient,
) {
    /** A client of a fixed address, which never moves. */
    constructor(baseUrl: HttpUrl, client: ClientInfo, http: OkHttpClient) : this(ApiAddress(baseUrl), client, http)

    /** The address requests go to now. */
    val baseUrl: HttpUrl get() = address.url

    /** The same client on [base], for checking an offered address before moving to it. */
    fun at(base: HttpUrl): SyncClient = SyncClient(ApiAddress(base, address.event), client, http)

    /**
     * The pointer, announcing the block types by the header's caps hash only; when the server does
     * not know the hash (`400 caps_unknown`) it asks again with the list.
     */
    suspend fun pointer(event: String, locale: String): SnapshotPointer {
        val query = mapOf("event" to event, "locale" to locale, "surface" to "app")
        val body = try {
            get("snapshots/current", query)
        } catch (e: SyncException.Http) {
            if (e.status != 400 || e.code != "caps_unknown") throw e
            get("snapshots/current", query + ("caps" to client.caps))
        }
        return OpenodeonJson.decodeFromString(serializer<SnapshotPointer>(), body.decodeToString())
    }

    /** The snapshot's canonical JSON, checked against its name. */
    suspend fun snapshot(name: String): ByteArray {
        val data = get("snapshots/$name", emptyMap())
        if (sha256(data) != name) throw SyncException.SnapshotMismatch(name)
        return data
    }

    /** One page of a feed after [since] (null: from the start), at most [limit] records. */
    suspend fun feedPage(feed: String, edition: String, locale: String, since: String?, limit: Int): ByteArray {
        val query = buildMap {
            put("edition", edition)
            put("locale", locale)
            put("limit", limit.toString())
            if (since != null) put("since", since)
        }
        return get(Feeds.path(feed), query)
    }

    fun url(path: String, query: Map<String, String>): HttpUrl =
        baseUrl.newBuilder().addPathSegment("v1").addPathSegments(path).apply {
            for ((k, v) in query.toSortedMap()) addQueryParameter(k, v)
        }.build()

    fun request(url: HttpUrl): Request.Builder = address.named(Request.Builder().url(url).header(ClientInfo.HEADER_NAME, client.header))

    private suspend fun get(path: String, query: Map<String, String>): ByteArray {
        val request = request(url(path, query)).header("Accept", "application/json").build()
        return http.newCall(request).await { response ->
            val bytes = response.body.bytes()
            if (response.code != 200) throw SyncException.Http(response.code, errorCode(bytes))
            bytes
        }
    }

    /** `error.code` of an error answer (`{ "error": { "code" } }`), or null. */
    fun errorCode(body: ByteArray): String? = runCatching {
        val error = (OpenodeonJson.parseToJsonElement(body.decodeToString()) as JsonObject)["error"] as JsonObject
        (error["code"] as JsonPrimitive).content
    }.getOrNull()
}

/** Runs the call on OkHttp's dispatcher; cancelling the coroutine cancels the call. */
suspend fun <T> Call.await(read: (Response) -> T): T = suspendCancellableCoroutine { cont ->
    cont.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) {
            cont.resumeWithException(e)
        }

        override fun onResponse(call: Call, response: Response) {
            val result = runCatching { response.use(read) }
            result.fold({ cont.resume(it) }, { cont.resumeWithException(it) })
        }
    })
}
