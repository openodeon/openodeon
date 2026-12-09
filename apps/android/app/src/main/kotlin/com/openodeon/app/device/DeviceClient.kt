package com.openodeon.app.device

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.serializer
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import com.openodeon.app.ClientInfo
import com.openodeon.app.sync.ApiAddress
import com.openodeon.app.sync.await
import com.openodeon.generated.OpenodeonJson
import java.io.IOException

/** `GET /v1/devices/challenge`. */
@Serializable
data class DeviceChallenge(val challenge: String, val bits: Int)

/** The install's credentials, as `POST /v1/devices` answered them once. */
@Serializable
data class DeviceIdentity(val id: String, val secret: String)

/** A favorite as `openodeon-sync` serialises it and the server takes it. */
@Serializable
data class FavoriteEntry(val itemId: String, val favorite: Boolean, val updatedAt: Long, val deviceId: String)

@Serializable
data class FavoriteList(val favorites: List<FavoriteEntry>)

/**
 * What the server keeps about this install besides its favorites: sent on registration, then by
 * `PATCH` when something changed. A null [pushToken] removes the server's token.
 */
@Serializable
data class DeviceProfile(
    val appVersion: String,
    val build: Int,
    val locale: String,
    val timeZone: String?,
    val pushToken: String?,
    val notificationsEnabled: Boolean,
    val topics: List<String> = emptyList(),
) {
    fun toJson(): JsonObject = buildJsonObject {
        put("appVersion", appVersion)
        put("build", build)
        put("locale", locale)
        put("timeZone", timeZone?.let(::JsonPrimitive) ?: JsonNull)
        put("pushToken", pushToken?.let(::JsonPrimitive) ?: JsonNull)
        put("notificationsEnabled", notificationsEnabled)
        put("topics", JsonArray(topics.map(::JsonPrimitive)))
    }
}

/** A device call the server refused, with its `{ error: { code, index } }` and `Retry-After`. */
class DeviceException(val status: Int, val code: String?, val index: Int? = null, val retryAfterSeconds: Long? = null) :
    IOException("HTTP $status${code?.let { " $it" } ?: ""}") {
    val unauthorized: Boolean get() = status == 401
}

/** The device API calls an install makes. A seam so the device logic is tested without HTTP. */
interface DeviceApi {
    suspend fun challenge(eventId: String): DeviceChallenge

    /** `POST /v1/devices` with the solved [pow]; answers the identity, shown once. */
    suspend fun register(eventId: String, pow: String, platform: String, profile: DeviceProfile): DeviceIdentity

    suspend fun update(identity: DeviceIdentity, profile: DeviceProfile)

    suspend fun delete(identity: DeviceIdentity)

    /** `POST /v1/devices/{id}/favorites`: at most 500 entries; answers the merged set. */
    suspend fun mergeFavorites(identity: DeviceIdentity, entries: List<FavoriteEntry>): List<FavoriteEntry>

    /** `POST /v1/devices/{id}/stats` with a body the store drained; answers 204. */
    suspend fun sendStats(identity: DeviceIdentity, body: String)
}

/**
 * [DeviceApi] over HTTP on the app's API address, with this binary's `X-Odeon-Client` and the
 * event's `X-Odeon-Event` on every request. Redirects are not followed: OkHttp drops
 * `Authorization` on a redirect to another host, so a moved event's `308` is a failed
 * call, retried once the pointer has moved the address.
 */
class DeviceClient(
    private val address: ApiAddress,
    private val client: ClientInfo,
    http: OkHttpClient,
) : DeviceApi {
    constructor(baseUrl: HttpUrl, client: ClientInfo, http: OkHttpClient) : this(ApiAddress(baseUrl), client, http)

    private val http: OkHttpClient = http.newBuilder().followRedirects(false).followSslRedirects(false).build()

    override suspend fun challenge(eventId: String): DeviceChallenge {
        val url = url("devices/challenge").newBuilder().addQueryParameter("event", eventId).build()
        return decode(serializer<DeviceChallenge>(), call(request(url).get(), 200))
    }

    override suspend fun register(eventId: String, pow: String, platform: String, profile: DeviceProfile): DeviceIdentity {
        val body = JsonObject(
            buildMap {
                put("pow", JsonPrimitive(pow))
                put("platform", JsonPrimitive(platform))
                // Registration leaves out what is absent; PATCH sends null to remove it.
                profile.toJson().forEach { (k, v) -> if (v !is JsonNull) put(k, v) }
            },
        )
        val url = url("devices").newBuilder().addQueryParameter("event", eventId).build()
        val bytes = call(request(url).post(json(body)), 201)
        val o = OpenodeonJson.parseToJsonElement(bytes.decodeToString()).jsonObject
        return DeviceIdentity((o["id"] as JsonPrimitive).content, (o["secret"] as JsonPrimitive).content)
    }

    override suspend fun update(identity: DeviceIdentity, profile: DeviceProfile) {
        call(authed(identity, url("devices/${identity.id}")).patch(json(profile.toJson())), 200)
    }

    override suspend fun delete(identity: DeviceIdentity) {
        call(authed(identity, url("devices/${identity.id}")).delete(), 204)
    }

    override suspend fun mergeFavorites(identity: DeviceIdentity, entries: List<FavoriteEntry>): List<FavoriteEntry> {
        val body = OpenodeonJson.encodeToString(serializer<FavoriteList>(), FavoriteList(entries))
        val bytes = call(authed(identity, url("devices/${identity.id}/favorites")).post(body.toRequestBody(JSON)), 200)
        return decode(serializer<FavoriteList>(), bytes).favorites
    }

    override suspend fun sendStats(identity: DeviceIdentity, body: String) {
        call(authed(identity, url("devices/${identity.id}/stats")).post(body.toRequestBody(JSON)), 204)
    }

    private fun url(path: String): HttpUrl = address.url.newBuilder().addPathSegment("v1").addPathSegments(path).build()

    private fun request(url: HttpUrl): Request.Builder =
        address.named(Request.Builder().url(url).header(ClientInfo.HEADER_NAME, client.header).header("Accept", "application/json"))

    private fun authed(identity: DeviceIdentity, url: HttpUrl) = request(url).header("Authorization", "Bearer ${identity.secret}")

    private fun json(o: JsonElement): RequestBody = o.toString().toRequestBody(JSON)

    private suspend fun call(builder: Request.Builder, expect: Int): ByteArray = http.newCall(builder.build()).await { response ->
        val bytes = response.body.bytes()
        if (response.code != expect) throw error(response.code, bytes, response.header("Retry-After"))
        bytes
    }

    private fun <T> decode(serializer: kotlinx.serialization.KSerializer<T>, bytes: ByteArray): T =
        OpenodeonJson.decodeFromString(serializer, bytes.decodeToString())

    companion object {
        private val JSON = "application/json".toMediaType()

        fun error(status: Int, body: ByteArray, retryAfter: String?): DeviceException {
            val error = runCatching { OpenodeonJson.parseToJsonElement(body.decodeToString()).jsonObject["error"]?.jsonObject }.getOrNull()
            return DeviceException(
                status = status,
                code = (error?.get("code") as? JsonPrimitive)?.content,
                // `index` on 422 device_mismatch; `field: "favorites.<n>.…"` on 400 invalid_body.
                index = (error?.get("index") as? JsonPrimitive)?.intOrNull
                    ?: (error?.get("field") as? JsonPrimitive)?.content?.let { Regex("""^favorites\.(\d+)""").find(it)?.groupValues?.get(1)?.toIntOrNull() },
                retryAfterSeconds = retryAfter?.trim()?.toLongOrNull(),
            )
        }
    }
}
