package com.openodeon.app.tickets

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import com.openodeon.app.ClientInfo
import com.openodeon.app.device.DeviceClient
import com.openodeon.app.device.DeviceIdentity
import com.openodeon.app.navigation.ClaimKind
import com.openodeon.app.sync.ApiAddress
import com.openodeon.app.sync.await

/**
 * The calls of My tickets (CONTRACT.md, My tickets), under the install's identity, and the public
 * availability. Each answers the server's JSON as it came, which the store keeps whole. A
 * refusal is a [com.openodeon.app.device.DeviceException]. A seam so the flow is tested without HTTP.
 */
interface TicketApi {
    /** `POST /v1/devices/{id}/orders|tickets` `{ token }`: answers `DeviceClaimResult`. */
    suspend fun claim(identity: DeviceIdentity, kind: ClaimKind, token: String, locale: String): String

    /** `GET /v1/devices/{id}/tickets`: answers `DeviceTickets`. */
    suspend fun tickets(identity: DeviceIdentity, locale: String): String

    /** `POST /v1/devices/{id}/claims` `{ code }`: answers `DeviceCodeClaimResult`. */
    suspend fun claimCode(identity: DeviceIdentity, code: String, locale: String): String

    /** `DELETE /v1/devices/{id}/tickets/{ticketId}`: 204. */
    suspend fun remove(identity: DeviceIdentity, ticketId: String)

    /** `GET …/tickets/{ticketId}/sessions`: answers `PassSessions`. */
    suspend fun passSessions(identity: DeviceIdentity, passId: String, locale: String): String

    /** `POST …/tickets/{ticketId}/bookings` `{ sessionId }`: answers `DeviceTickets`. */
    suspend fun book(identity: DeviceIdentity, passId: String, sessionId: String, locale: String): String

    /** `DELETE …/tickets/{ticketId}/bookings/{bookingId}`: answers `DeviceTickets`. */
    suspend fun cancelBooking(identity: DeviceIdentity, passId: String, bookingId: String, locale: String): String

    /** `GET /v1/events/{id}/availability`, public. */
    suspend fun availability(eventId: String): String

    /** `GET /v1/events/{id}/checkout?locale=[&testKey=]`, public: the sessions' prices. */
    suspend fun checkout(eventId: String, locale: String, testKey: String?): String

    /** `GET /v1/devices/{id}/email`: answers `DeviceEmail`. */
    suspend fun email(identity: DeviceIdentity): String

    /** `POST /v1/devices/{id}/email` `{ email, locale }`: 202, a code mailed to the address. */
    suspend fun sendEmailCode(identity: DeviceIdentity, email: String, locale: String)

    /** `POST /v1/devices/{id}/email/verify` `{ email, code }`: answers `DeviceTickets`. */
    suspend fun verifyEmail(identity: DeviceIdentity, email: String, code: String, locale: String): String

    /** `DELETE /v1/devices/{id}/email`: 204. */
    suspend fun removeEmail(identity: DeviceIdentity)
}

/**
 * [TicketApi] over HTTP on the app's API address, as [DeviceClient]: `X-Odeon-Client`, the
 * address's event header, no redirect followed (OkHttp would drop `Authorization` on another host).
 * A token or a claim code travels in a request's body only, never in an address, and nothing here
 * logs.
 */
class TicketClient(private val address: ApiAddress, private val client: ClientInfo, http: OkHttpClient) : TicketApi {
    private val http: OkHttpClient = http.newBuilder().followRedirects(false).followSslRedirects(false).build()

    override suspend fun claim(identity: DeviceIdentity, kind: ClaimKind, token: String, locale: String): String {
        val path = if (kind == ClaimKind.Order) "orders" else "tickets"
        val body = JsonObject(mapOf("token" to JsonPrimitive(token))).toString()
        return call(authed(identity, device(identity, path, locale)).post(body.toRequestBody(JSON)), 200, 201)
    }

    override suspend fun claimCode(identity: DeviceIdentity, code: String, locale: String): String {
        val body = JsonObject(mapOf("code" to JsonPrimitive(code))).toString()
        return call(authed(identity, device(identity, "claims", locale)).post(body.toRequestBody(JSON)), 200)
    }

    override suspend fun tickets(identity: DeviceIdentity, locale: String) =
        call(authed(identity, device(identity, "tickets", locale)).get(), 200)

    override suspend fun remove(identity: DeviceIdentity, ticketId: String) {
        call(authed(identity, device(identity, "tickets/$ticketId", null)).delete(), 204)
    }

    override suspend fun passSessions(identity: DeviceIdentity, passId: String, locale: String) =
        call(authed(identity, device(identity, "tickets/$passId/sessions", locale)).get(), 200)

    override suspend fun book(identity: DeviceIdentity, passId: String, sessionId: String, locale: String): String {
        val body = JsonObject(mapOf("sessionId" to JsonPrimitive(sessionId))).toString()
        return call(authed(identity, device(identity, "tickets/$passId/bookings", locale)).post(body.toRequestBody(JSON)), 201, 200)
    }

    override suspend fun cancelBooking(identity: DeviceIdentity, passId: String, bookingId: String, locale: String) =
        call(authed(identity, device(identity, "tickets/$passId/bookings/$bookingId", locale)).delete(), 200)

    override suspend fun availability(eventId: String): String {
        val url = address.url.newBuilder().addPathSegment("v1").addPathSegment("events").addPathSegment(eventId).addPathSegment("availability").build()
        return call(request(url).get(), 200)
    }

    override suspend fun checkout(eventId: String, locale: String, testKey: String?): String {
        val url = address.url.newBuilder().addPathSegment("v1").addPathSegment("events").addPathSegment(eventId).addPathSegment("checkout")
            .addQueryParameter("locale", locale).apply { testKey?.let { addQueryParameter("testKey", it) } }.build()
        return call(request(url).get(), 200)
    }

    override suspend fun email(identity: DeviceIdentity) = call(authed(identity, device(identity, "email", null)).get(), 200)

    override suspend fun sendEmailCode(identity: DeviceIdentity, email: String, locale: String) {
        val body = JsonObject(mapOf("email" to JsonPrimitive(email), "locale" to JsonPrimitive(locale))).toString()
        call(authed(identity, device(identity, "email", null)).post(body.toRequestBody(JSON)), 202)
    }

    override suspend fun verifyEmail(identity: DeviceIdentity, email: String, code: String, locale: String): String {
        val body = JsonObject(mapOf("email" to JsonPrimitive(email), "code" to JsonPrimitive(code))).toString()
        return call(authed(identity, device(identity, "email/verify", locale)).post(body.toRequestBody(JSON)), 200)
    }

    override suspend fun removeEmail(identity: DeviceIdentity) {
        call(authed(identity, device(identity, "email", null)).delete(), 204)
    }

    private fun device(identity: DeviceIdentity, path: String, locale: String?): HttpUrl =
        address.url.newBuilder().addPathSegment("v1").addPathSegment("devices").addPathSegment(identity.id).addPathSegments(path)
            .apply { locale?.let { addQueryParameter("locale", it) } }.build()

    private fun request(url: HttpUrl): Request.Builder =
        address.named(Request.Builder().url(url).header(ClientInfo.HEADER_NAME, client.header).header("Accept", "application/json"))

    private fun authed(identity: DeviceIdentity, url: HttpUrl) = request(url).header("Authorization", "Bearer ${identity.secret}")

    private suspend fun call(builder: Request.Builder, vararg expect: Int): String = http.newCall(builder.build()).await { response ->
        val bytes = response.body.bytes()
        if (response.code !in expect) throw DeviceClient.error(response.code, bytes, response.header("Retry-After"))
        bytes.decodeToString()
    }

    private companion object {
        val JSON = "application/json".toMediaType()
    }
}
