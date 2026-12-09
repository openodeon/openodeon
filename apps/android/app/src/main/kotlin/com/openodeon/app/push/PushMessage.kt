package com.openodeon.app.push

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.AppLinks
import com.openodeon.generated.OpenodeonJson

/**
 * A notification as FCM hands it over: `notification { title, body }` and `data.odeon`,
 * the JSON string `{ v, notificationId, eventId, link?, test? }`. Keys this build does not know are
 * ignored, and so is a link it cannot read; a newer `v` is read the same way.
 */
data class PushMessage(
    val title: String?,
    val body: String?,
    val v: Int?,
    val notificationId: String?,
    val eventId: String?,
    val link: AppLink?,
    val test: Boolean,
    /** `data.odeon` as received, carried to the tap so it opens the same link. */
    val odeon: String?,
) {
    companion object {
        /** The data key of the odeon object, which is also the intent extra a tapped FCM notification carries. */
        const val KEY = "odeon"

        /** [data] is FCM's data map, with `title` and `body` added from its notification block by the bridge. */
        fun parse(data: Map<String, String>): PushMessage {
            val raw = data[KEY]
            val odeon = parseOdeon(raw)
            fun str(key: String) = (odeon?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
            return PushMessage(
                title = data["title"]?.takeIf { it.isNotBlank() },
                body = data["body"]?.takeIf { it.isNotBlank() },
                v = (odeon?.get("v") as? JsonPrimitive)?.intOrNull,
                notificationId = str("notificationId"),
                eventId = str("eventId"),
                link = AppLinks.fromPush(odeon?.get("link") as? JsonObject),
                test = (odeon?.get("test") as? JsonPrimitive)?.booleanOrNull ?: false,
                odeon = raw,
            )
        }

        /**
         * The notification id an opened push counts under: none for a test send from the
         * admin or for a reminder, which the app posts itself.
         */
        fun openedId(raw: String?): String? {
            if (raw == null) return null
            val m = parse(mapOf(KEY to raw))
            return m.notificationId?.takeIf { !m.test && it.isNotBlank() }
        }

        /** The link of an odeon JSON string, or null when there is none or it cannot be read. */
        fun linkOf(raw: String?): AppLink? = AppLinks.fromPush(parseOdeon(raw)?.get("link") as? JsonObject)

        private fun parseOdeon(raw: String?): JsonObject? =
            raw?.let { runCatching { OpenodeonJson.parseToJsonElement(it) as? JsonObject }.getOrNull() }
    }
}
