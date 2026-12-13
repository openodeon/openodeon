package com.openodeon.app.tickets

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.serializer
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import com.openodeon.app.device.KeystoreSeal
import com.openodeon.generated.OpenodeonJson
import java.io.File
import java.security.SecureRandom
import java.util.Base64

/**
 * A checkout the app opened with a claim code (CONTRACT.md, In the apps): the app opens
 * `{ticketsUrl}?source=app#claim={code}`, the checkout sends the code with the order, and the app
 * claims the paid order with it by itself (`POST /v1/devices/{id}/claims`). [code] is a secret:
 * [toString] leaves it out.
 */
@Serializable
class CheckoutCode(val code: String, val openedAt: Long) {
    override fun equals(other: Any?) = other is CheckoutCode && other.code == code

    override fun hashCode() = code.hashCode()

    override fun toString() = "CheckoutCode($openedAt)"
}

/**
 * The claim code of the checkout the app opened, kept until its order is claimed or ended, or it
 * is too old ([CheckoutClaims.CODE_TTL_MS]): one at a time, the same for every opening until then,
 * so asking costs one call however often the checkout is opened. Sealed beside the pending links
 * ([SealedCheckoutCodes]), never in the store, preferences or a log.
 */
interface CheckoutCodes {
    fun load(): List<CheckoutCode>

    fun save(codes: List<CheckoutCode>)
}

class MemoryCheckoutCodes(private var codes: List<CheckoutCode> = emptyList()) : CheckoutCodes {
    override fun load() = codes

    override fun save(codes: List<CheckoutCode>) {
        this.codes = codes
    }
}

/** The codes in [file] under `noBackupFilesDir`, sealed as the pending links are ([SealedPendingClaims]). */
class SealedCheckoutCodes(private val file: File, private val seal: KeystoreSeal = KeystoreSeal(KeystoreSeal.DEVICE_ALIAS)) : CheckoutCodes {
    private val list = ListSerializer(serializer<CheckoutCode>())

    override fun load(): List<CheckoutCode> =
        seal.open(file)?.let { runCatching { OpenodeonJson.decodeFromString(list, it.decodeToString()) }.getOrNull() }.orEmpty()

    override fun save(codes: List<CheckoutCode>) {
        if (codes.isEmpty()) file.delete() else seal.seal(file, OpenodeonJson.encodeToString(list, codes).encodeToByteArray())
    }
}

/** What `POST /v1/devices/{id}/claims` answered. */
sealed interface CodeAnswer {
    /** No paid order holds the code yet: ask again. */
    data object Waiting : CodeAnswer

    /** The order is claimed: [answer] is the install's tickets (`{ tickets, claimed }`), [claimed] the order's. */
    class Claimed(val answer: String, val claimed: List<String>) : CodeAnswer

    /** The order expired or was cancelled, or another install took it: stop asking. */
    data object Ended : CodeAnswer
}

/**
 * The checkout's address with a claim code, when to ask about it, and its answer. Pure, so the
 * schedule is tested on its own.
 *
 * When the app asks:
 * - while the checkout's Custom Tab is open (from its launch until the app is back in front):
 *   every [OPEN_EARLY_MS] for the first [OPEN_EARLY_FOR_MS] after it opened, then every
 *   [OPEN_LATE_MS], until [OPEN_FOR_MS] after it opened;
 * - after that, back in the foreground and at launch while a code waits: at each of [BURST] seconds
 *   from then, about two minutes, then not until the next of those;
 * - `429`: not before its `Retry-After`, at least [MIN_BACKOFF_MS].
 */
object CheckoutClaims {
    const val OPEN_EARLY_MS = 4_000L
    const val OPEN_EARLY_FOR_MS = 10 * 60_000L
    const val OPEN_LATE_MS = 15_000L
    const val OPEN_FOR_MS = 45 * 60_000L
    val BURST: List<Long> = listOf(0L, 2, 4, 7, 11, 16, 22, 30, 40, 50, 60, 75, 90, 105, 120)
    const val MIN_BACKOFF_MS = 4_000L

    /**
     * How long the order page's confirmation stays up once the app holds the order's tickets: it
     * says the app is coming, and a page gone at once reads as a fault.
     */
    const val RETURN_DWELL_MS = 1_500L

    /** A code is asked about this long after the checkout last opened with it, then forgotten. */
    const val CODE_TTL_MS = 60 * 60_000L

    private val random = SecureRandom()

    /** A new claim code: 32 random bytes, base64url without padding (43 characters). */
    fun newCode(): String = ByteArray(32).also(random::nextBytes).let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }

    /**
     * Whether [url] is the checkout this app opens: the scheme, host, port and path of [ticketsUrl],
     * and `source=app` or `source=go` in its query.
     */
    fun isCheckout(url: String, ticketsUrl: String?): Boolean {
        val u = url.toHttpUrlOrNull() ?: return false
        val t = ticketsUrl?.toHttpUrlOrNull() ?: return false
        return u.scheme == t.scheme && u.host == t.host && u.port == t.port && u.encodedPath == t.encodedPath &&
            u.queryParameter("source") in setOf("app", "go")
    }

    /**
     * The checkout's address carrying [code] in its fragment, which never reaches a server; with the
     * install's verified [email] and its buyer's [name] beside it, which the checkout fills its form
     * with, each percent-encoded so `+`, `&`, `=` and spaces read back as themselves.
     */
    fun withCode(url: String, code: String, email: String? = null, name: String? = null): String =
        url.substringBefore('#') + "#" + listOfNotNull(
            "claim=$code",
            email?.takeIf { it.isNotEmpty() }?.let { "email=" + fragmentValue(it) },
            name?.takeIf { it.isNotEmpty() }?.let { "name=" + fragmentValue(it) },
        ).joinToString("&")

    /** Everything but letters, digits and `-._~` percent-encoded (UTF-8). */
    fun fragmentValue(text: String): String = buildString {
        for (b in text.encodeToByteArray()) {
            val c = (b.toInt() and 0xff).toChar()
            if (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c in "-._~") append(c) else append("%%%02X".format(b.toInt() and 0xff))
        }
    }

    /** The codes worth keeping at [now]: young enough, the newest first. */
    fun live(codes: List<CheckoutCode>, now: Long): List<CheckoutCode> =
        codes.filter { now - it.openedAt in 0 until CODE_TTL_MS }.sortedByDescending { it.openedAt }

    /**
     * How long from now until the next ask, or null for none until the next event.
     * [tabOpenedAt]: the Custom Tab opened then and is still open. Otherwise [burstStartedAt] and
     * [burstAsked], the asks made since: the burst's next one.
     */
    fun nextDelay(now: Long, tabOpenedAt: Long?, burstStartedAt: Long?, burstAsked: Int): Long? {
        if (tabOpenedAt != null) {
            val open = now - tabOpenedAt
            return when {
                open < OPEN_EARLY_FOR_MS -> OPEN_EARLY_MS
                open < OPEN_FOR_MS -> OPEN_LATE_MS
                else -> null
            }
        }
        val start = burstStartedAt ?: return null
        val at = BURST.getOrNull(burstAsked) ?: return null
        return (at * 1000 - (now - start)).coerceAtLeast(0)
    }

    /** The answer's state, or null for one that is none. */
    fun parse(answer: String): CodeAnswer? {
        val root = runCatching { OpenodeonJson.parseToJsonElement(answer) as? JsonObject }.getOrNull() ?: return null
        return when ((root["state"] as? JsonPrimitive)?.content) {
            "waiting" -> CodeAnswer.Waiting
            "ended" -> CodeAnswer.Ended
            "claimed" -> CodeAnswer.Claimed(answer, (root["claimed"] as? JsonArray)?.mapNotNull { runCatching { it.jsonPrimitive.content }.getOrNull() }.orEmpty())
            else -> null
        }
    }
}
