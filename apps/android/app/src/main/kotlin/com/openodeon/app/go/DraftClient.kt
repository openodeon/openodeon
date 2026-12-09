package com.openodeon.app.go

import kotlinx.serialization.SerializationException
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import com.openodeon.app.sync.SnapshotCheck
import com.openodeon.app.sync.SnapshotSource
import com.openodeon.app.sync.SyncClient
import com.openodeon.app.sync.SyncException
import com.openodeon.app.sync.await
import com.openodeon.app.sync.sha256
import com.openodeon.core.StoreException

/** Why a link does not open, or stopped showing its draft; each has its own screen. */
enum class GoError {
    /** `410 preview_token_expired`. The link is forgotten. */
    Expired,

    /** `401 preview_token_invalid`, `404 event_not_found`, or text that is not a link. Forgotten too. */
    Invalid,

    /** No answer, a server error, or a body that does not hash to its ETag: worth trying again. */
    Offline,

    /** The server sent a draft this build cannot read. */
    Unsupported,
    ;

    /** The link is of no further use: it is not reopened at the next launch. */
    val forgetsLink: Boolean get() = this == Expired || this == Invalid

    companion object {
        fun of(e: Throwable): GoError = when (e) {
            is SyncException.Http -> when (e.status) {
                410 -> Expired
                401, 404 -> Invalid
                else -> Offline
            }
            is SerializationException, is IllegalArgumentException -> Unsupported
            // A store that cannot be opened now (a lock, a full disk; nothing deleted), no answer, a
            // refused body, a local store error: all worth another try.
            is StoreException.Unavailable -> Offline
            else -> Offline
        }

        /** A status that ends a preview: what [of] does not call [Offline]. */
        fun ofStatus(status: Int): GoError? = of(SyncException.Http(status)).takeIf { it != Offline }
    }
}

/** An answer of `GET /v1/app/draft`. */
sealed interface Draft {
    /** The draft's canonical JSON, checked against its `ETag`, which is its name in the store. */
    class Fresh(val name: String, val data: ByteArray) : Draft

    /** `304`: the snapshot named in `If-None-Match` is still the draft. */
    data object NotModified : Draft
}

/**
 * The draft of the link's event (CONTRACT.md, The draft app's channel): the app snapshot,
 * compiled for this build's block types and announced as the pointer announces them (the caps
 * hash, the list after `400 caps_unknown`), and the address of its live stream.
 */
class DraftClient(
    private val sync: SyncClient,
    private val token: String,
    private val http: OkHttpClient,
) {
    /**
     * The draft of [locale] (null: the event's default). With [stored], the name of the snapshot
     * the store holds, an unchanged draft is [Draft.NotModified] and costs nothing on the phone.
     */
    suspend fun draft(locale: String?, stored: String? = null): Draft {
        val query = buildMap {
            put("token", token)
            if (locale != null) put("locale", locale)
        }
        return try {
            fetch(query, stored)
        } catch (e: SyncException.Http) {
            if (e.status != 400 || e.code != "caps_unknown") throw e
            fetch(query + ("caps" to sync.client.caps), stored)
        }
    }

    /** `GET /v1/app/draft/live?token=`: the live channel of the event, and `draft`. */
    fun liveUrl(): HttpUrl = sync.url("app/draft/live", mapOf("token" to token))

    private suspend fun fetch(query: Map<String, String>, stored: String?): Draft {
        val request = sync.request(sync.url("app/draft", query))
            .header("Accept", "application/json")
            .apply { if (stored != null) header("If-None-Match", "\"$stored\"") }
            .build()
        return http.newCall(request).await { response ->
            val bytes = response.body.bytes()
            when (response.code) {
                304 -> Draft.NotModified
                200 -> {
                    // The ETag is the body's sha256, the name the store keeps it under.
                    val name = response.header("ETag")?.let(::snapshotName)
                    if (name == null || sha256(bytes) != name) throw SyncException.SnapshotMismatch(name ?: "(no ETag)")
                    Draft.Fresh(name, bytes)
                }
                else -> throw SyncException.Http(response.code, sync.errorCode(bytes))
            }
        }
    }
}

/**
 * The snapshot name an `ETag` carries: `"abc"` and `W/"abc"` to `abc`. A proxy that compresses the
 * answer marks the tag with the coding (Caddy's `encode` sends `"<sha256>-gzip"`), and the client
 * hashes the decoded body, so a coding after a sha256 is dropped.
 */
internal fun snapshotName(etag: String): String {
    val tag = etag.trim().removePrefix("W/").trim('"').lowercase()
    return CODED_NAME.matchEntire(tag)?.groupValues?.get(1) ?: tag
}

private val CODED_NAME = Regex("([0-9a-f]{64})-[a-z0-9]+")

/**
 * The draft as a sync round's snapshot ([SnapshotSource]): the store, the feed loop and the
 * screens do not know it is one. A status that ends the preview reaches [onEnded] before the round
 * fails with it.
 */
class DraftSource(
    private val client: DraftClient,
    private val onEnded: (GoError) -> Unit,
) : SnapshotSource {
    override suspend fun check(locale: String, stored: String?): SnapshotCheck {
        val draft = try {
            client.draft(locale, stored)
        } catch (e: SyncException.Http) {
            GoError.ofStatus(e.status)?.let(onEnded)
            throw e
        }
        return when (draft) {
            is Draft.Fresh -> SnapshotCheck(null, draft.name) { draft.data }
            // Only asked with a stored name, so there is one.
            Draft.NotModified -> SnapshotCheck(null, stored ?: "") { error("no draft to download") }
        }
    }
}
